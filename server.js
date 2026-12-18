import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { randomBytes, createHash, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { query, one, summarySQL, batchUpsertTraces, isSQLite } from "./db.js";
import {
  estimateCost,
  ensureModelPricing,
  getPricingState,
  setAutoPricing,
  refreshPricing,
  upsertModelPrice,
} from "./pricing.js";

const files = {
  "/trace.js": ["public/trace.js", "text/javascript"],
  "/trace.css": ["public/trace.css", "text/css"],
  "/": ["public/index.html", "text/html"],
  "/style.css": ["public/style.css", "text/css"],
  "/app.js": ["public/app.js", "text/javascript"],
  "/icons.js": [
    "node_modules/lucide/dist/umd/lucide.min.js",
    "text/javascript",
  ],
  "/inter.woff2": [
    "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
    "font/woff2",
  ],
};
for (const entry of Object.values(files)) entry[0] = readFileSync(entry[0]);
const id = () => randomBytes(24).toString("hex");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const day = 86400000;
function check(ok, message = "Access denied", status = 403) {
  if (!ok) throw Object.assign(Error(message), { status });
}
function field(value, max = 100) {
  check(
    typeof value === "string" && value.trim() && value.length <= max,
    "Invalid or missing field",
    400,
  );
  return value.trim();
}
function email(value) {
  const address = field(value, 254).toLowerCase();
  check(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address), "Invalid email", 400);
  return address;
}
async function createTeam(uid, name, project) {
  const team = id();
  await query("INSERT INTO teams VALUES(?,?,?)", team, name, uid);
  await query("INSERT INTO members VALUES(?,?,'Owner')", team, uid);
  return (
    await one(
      "INSERT INTO projects VALUES(?,?,?) RETURNING id",
      id(),
      team,
      project,
    )
  ).id;
}
async function ingest(req, b) {
  const key = await one(
    "SELECT project FROM keys WHERE token=?",
    hash(req.headers.authorization?.match(/^Bearer (.+)$/)?.[1] || ""),
  );
  check(key, "Invalid API key", 401);
  return saveTrace(key.project, b);
}
// ponytail: in-process micro-batch queue coalesces concurrent writes into one DB transaction; swap for a durable external queue if multi-node async ingestion is needed.
let pendingWrites = [],
  flushTimer = null;
async function flushWrites() {
  flushTimer = null;
  if (!pendingWrites.length) return;
  const batch = pendingWrites;
  pendingWrites = [];
  try {
    await batchUpsertTraces(batch);
    for (const item of batch) item.resolve({ id: item.id });
  } catch (e) {
    for (const item of batch) item.reject(e);
  }
}
function enqueueTrace(project, traceId, ts, body) {
  return new Promise((resolve, reject) => {
    pendingWrites.push({ project, id: traceId, ts, body, resolve, reject });
    if (pendingWrites.length >= 64) {
      clearTimeout(flushTimer);
      flushWrites();
    } else if (!flushTimer) {
      flushTimer = setTimeout(flushWrites, 15);
    }
  });
}
async function saveTrace(project, b) {
  check(b && typeof b === "object", "Invalid trace", 400);
  const ts = b.timestamp === undefined ? Date.now() : Date.parse(b.timestamp);
  const duration = b.latencyMs ?? 0,
    inTok = b.inputTokens,
    outTok = b.outputTokens,
    tokens = b.tokens ?? (inTok != null || outTok != null ? (inTok ?? 0) + (outTok ?? 0) : 0),
    status = b.status ?? "success";
  for (const t of [inTok, outTok])
    check(
      t === undefined || (Number.isSafeInteger(t) && t >= 0),
      "Invalid token count",
      400,
    );
  const spans = b.spans;
  check(!spans || Array.isArray(spans), "Expected spans array", 400);
  if (b.cost === undefined && b.model) await ensureModelPricing(b.model);
  if (spans) {
    for (const s of spans) {
      if (s && typeof s === "object" && s.cost === undefined && s.model) {
        await ensureModelPricing(s.model);
      }
    }
  }
  let spanCostSum = 0;
  const normalizedSpans = spans?.map((s) => {
    if (!s || typeof s !== "object" || s.cost !== undefined) {
      if (s && typeof s === "object" && Number.isFinite(s.cost)) spanCostSum += s.cost;
      return s;
    }
    const sIn = s.inputTokens,
      sOut = s.outputTokens,
      sTok = s.tokens ?? (sIn != null || sOut != null ? (sIn ?? 0) + (sOut ?? 0) : 0);
    const sCost = estimateCost(s.model, {
      inputTokens: sIn,
      outputTokens: sOut,
      tokens: sTok,
    });
    spanCostSum += sCost;
    return sCost > 0 || (s.tokens === undefined && sTok > 0)
      ? { ...s, ...(s.tokens === undefined && sTok > 0 ? { tokens: sTok } : {}), ...(sCost > 0 ? { cost: sCost } : {}) }
      : s;
  });
  const cost =
    b.cost ??
    (estimateCost(b.model, { inputTokens: inTok, outputTokens: outTok, tokens }) ||
      spanCostSum);
  check(
    Number.isFinite(ts) &&
      [duration, tokens, cost].every((v) => Number.isFinite(v) && v >= 0) &&
      Number.isSafeInteger(tokens) &&
      ["success", "error"].includes(status),
    "Invalid trace metrics",
    400,
  );
  const trace = {
    id: field(b.id ?? id(), 128),
    name: field(b.name),
    ts,
    latencyMs: duration,
    tokens,
    cost,
    status,
  };
  if (inTok !== undefined) trace.inputTokens = inTok;
  if (outTok !== undefined) trace.outputTokens = outTok;
  for (const k of ["userId", "sessionId", "model"])
    trace[k] = b[k] ? field(b[k], 256) : "";
  for (const key of ["type", "environment", "traceName"])
    if (b[key]) trace[key] = field(b[key], 256);
  if (b.tags) {
    check(
      Array.isArray(b.tags) && b.tags.length <= 50,
      "Expected up to 50 tags",
      400,
    );
    trace.tags = b.tags.map((tag) => field(tag));
  }
  for (const k of ["input", "output", "metadata"]) trace[k] = b[k];
  if (normalizedSpans) trace.spans = normalizedSpans;
  return enqueueTrace(project, trace.id, ts, JSON.stringify(trace));
}
function compact(record) {
  const item = {};
  for (const k of [
    "id",
    "parentId",
    "name",
    "type",
    "model",
    "timestamp",
    "latencyMs",
    "tokens",
    "cost",
    "status",
    "environment",
    "startMs",
  ])
    if (["number", "string"].includes(typeof record[k])) item[k] = record[k];
  for (const k of ["input", "output", "metadata"]) {
    const v = record[k];
    if (v != null)
      item[k] = (typeof v === "string" ? v : JSON.stringify(v)).slice(
        0,
        k === "metadata" ? 1024 : 180,
      );
  }
  return item;
}
const strVal = (v) =>
  v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
function normNode(r, s, i) {
  return {
    id: r.id,
    i,
    name: strVal(s.name) || "span",
    type: (strVal(s.type) || "SPAN").toUpperCase(),
    environment: strVal(s.environment || r.environment) || "default",
    traceName: r.traceName || r.name,
    tags: r.tags || [],
    sessionId: r.sessionId || "",
    userId: r.userId || "",
    model: strVal(s.model),
    status: s.status === "error" ? "error" : "success",
    ts: Date.parse(s.timestamp) || r.ts + (Number(s.startMs) || 0),
    input: strVal(s.input),
    output: strVal(s.output),
    metadata: strVal(s.metadata),
    latencyMs: Number(s.latencyMs) || 0,
    cost: Number(s.cost) || 0,
    tokens: Number(s.tokens) || 0,
  };
}
function buildPredicate(b) {
  const colKeys = [
    "ts",
    "type",
    "name",
    "traceName",
    "input",
    "output",
    "metadata",
    "status",
    "latencyMs",
    "cost",
    "tokens",
    "model",
    "environment",
    "sessionId",
    "userId",
    "id",
    "tags",
  ];
  const terms = String(b.query || "")
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((term) => {
      const neg = term.startsWith("-"),
        word = term.replace(/^-/, ""),
        pos = word.indexOf(":");
      const fieldName = word.slice(0, pos),
        v = word.slice(pos + 1);
      const k =
        {
          level: "status",
          env: "environment",
          latency: "latencyMs",
          traceid: "id",
          tag: "tags",
        }[fieldName] || colKeys.find((x) => x.toLowerCase() === fieldName);
      const op = v.match(/^(>=|<=|>|<|=)([\d.]+)$/);
      return (o) => {
        if (pos < 0 || !k)
          return (
            neg !==
            [
              o.id,
              o.name,
              o.type,
              o.model,
              o.sessionId,
              o.userId,
              o.input,
              o.output,
              o.metadata,
              o.traceName,
              o.tags,
            ]
              .join(" ")
              .toLowerCase()
              .includes(word)
          );
        if (op) {
          const n = o[k] / (fieldName === "latency" ? 1000 : 1),
            x = Number(op[2]);
          return (
            neg !==
            { ">": n > x, "<": n < x, ">=": n >= x, "<=": n <= x, "=": n === x }[
              op[1]
            ]
          );
        }
        return neg !== strVal(o[k]).toLowerCase().includes(v);
      };
    });
  const matchesNode = (o) =>
    (!b.name || o.name === b.name) &&
    (!b.type || o.type === b.type) &&
    (!b.traceName || o.traceName === b.traceName) &&
    (!b.quick ||
      (b.quick === "slow"
        ? o.latencyMs > 2000
        : b.quick === "cost"
          ? o.cost > 0.01
          : o.status === "error")) &&
    terms.every((fn) => fn(o));
  return (r) => {
    if (b.sessionId && r.sessionId !== b.sessionId) return false;
    const root = normNode(r, r, -1);
    if (matchesNode(root)) return true;
    return (r.spans || []).some(
      (s, i) => s && typeof s === "object" && matchesNode(normNode(r, s, i)),
    );
  };
}
const windowMs = (b) =>
  Math.max(
    1000,
    Math.min(
      365 * day,
      Number(b.windowMs) ||
        ([1, 7, 30, 90].includes(b.days) ? b.days : 7) * day,
    ),
  );
// ponytail: streaming keyset scan removes the 5k-trace ceiling in O(page) memory; replace with SQL JSONB/column indexes if single-project volume exceeds ~100k traces/window.
async function queryTraces(project, b) {
  const until = Date.now(),
    since = until - windowMs(b);
  const desc = b.descending !== false;
  const offset = Math.max(0, Number(b.offset) || 0);
  const limit = Math.min(200, Math.max(1, Number(b.limit) || 50));
  const match = buildPredicate(b);
  const names = new Set(),
    types = new Set(),
    traceNames = new Set(),
    latencies = [];
  const page = [];
  let matchedTotal = 0,
    successCount = 0,
    totalCost = 0;
  let ts = desc ? until + 1 : since - 1,
    cursor = "";
  const sql = desc
    ? "SELECT body FROM traces WHERE project=? AND ts BETWEEN ? AND ? AND (ts<? OR (ts=? AND id>?)) ORDER BY ts DESC,id LIMIT 256"
    : "SELECT body FROM traces WHERE project=? AND ts BETWEEN ? AND ? AND (ts>? OR (ts=? AND id>?)) ORDER BY ts ASC,id LIMIT 256";
  while (true) {
    const batch = await query(sql, project, since, until, ts, ts, cursor);
    for (const row of batch) {
      const r = JSON.parse(row.body);
      const rootName = strVal(r.name) || "span";
      const rootType = (strVal(r.type) || "SPAN").toUpperCase();
      const rootTraceName = r.traceName || r.name;
      if (rootName) names.add(rootName);
      if (rootType) types.add(rootType);
      if (rootTraceName) traceNames.add(rootTraceName);
      for (const s of r.spans || []) {
        if (!s || typeof s !== "object") continue;
        if (s.name) names.add(strVal(s.name));
        if (s.type) types.add(strVal(s.type).toUpperCase());
      }
      if (match(r)) {
        if (matchedTotal >= offset && page.length < limit) {
          const spans = (r.spans || [])
            .filter((x) => x && typeof x === "object")
            .map(compact);
          page.push({
            ...compact(r),
            ts: r.ts,
            userId: r.userId,
            sessionId: r.sessionId,
            tags: r.tags,
            traceName: r.traceName,
            spans,
          });
        }
        matchedTotal++;
        if (r.status !== "error") successCount++;
        totalCost += Number(r.cost) || 0;
        latencies.push(Number(r.latencyMs) || 0);
      }
      cursor = r.id;
      ts = r.ts;
    }
    if (batch.length < 256) break;
  }
  latencies.sort((a, b) => a - b);
  const p95LatencyMs = matchedTotal
    ? latencies[Math.floor(0.95 * (matchedTotal - 1))]
    : 0;
  return {
    traces: page,
    matchedTotal,
    successCount,
    p95LatencyMs,
    totalCost,
    names: [...names].sort(),
    types: [...types].sort(),
    traceNames: [...traceNames].sort(),
  };
}
async function tracePage(project, since) {
  // Read bounded batches so full trace bodies don't accumulate in memory.
  const traces = [],
    until = Date.now();
  let observations = 0,
    ts = until + 1,
    cursor = "";
  while (true) {
    const batch = await query(
      "SELECT body FROM traces WHERE project=? AND ts BETWEEN ? AND ? AND (ts<? OR (ts=? AND id>?)) ORDER BY ts DESC,id LIMIT 64",
      project,
      since,
      until,
      ts,
      ts,
      cursor,
    );
    for (const row of batch) {
      if (traces.length === 5000 || observations >= 20000)
        return { traces, limited: true };
      const r = JSON.parse(row.body);
      const spans = (r.spans || [])
        .filter((x) => x && typeof x === "object")
        .map(compact);
      traces.push({
        ...compact(r),
        ts: r.ts,
        userId: r.userId,
        sessionId: r.sessionId,
        tags: r.tags,
        traceName: r.traceName,
        spans,
      });
      observations += 1 + spans.length;
      cursor = r.id;
      ts = r.ts;
    }
    if (batch.length < 64) return { traces, limited: false };
  }
}
const attempts = new Map();
async function api(req, res, path, b) {
  if (path === "/api/traces") return ingest(req, b);
  const token = hash(
    req.headers.cookie?.match(/(?:^|; *)sm=([a-f0-9]+)/)?.[1] || "",
  );
  const cookie = (value, age) =>
    res.setHeader(
      "Set-Cookie",
      "sm=" +
        value +
        "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
        age +
        (process.env.SECURE_COOKIE === "true" ? "; Secure" : ""),
    );
  if (path === "/api/signup" || path === "/api/login") {
    const ip = req.socket.remoteAddress;
    const recent = (attempts.get(ip) || []).filter(
      (t) => t > Date.now() - 60000,
    );
    check(recent.length < 30, "Try again in a minute", 429);
    attempts.set(ip, [...recent, Date.now()]);
    const address = email(b.email);
    check(
      typeof b.password === "string" &&
        b.password.length >= 8 &&
        b.password.length <= 256,
      "Use 8–256 password characters",
      400,
    );
    let user = await one("SELECT * FROM users WHERE email=?", address);
    const uid = user?.id || id();
    const digest = await promisify(scrypt)(b.password, uid, 64);
    if (path === "/api/signup") {
      check(!user, "Account already exists", 409);
      const name = field(b.name);
      await query(
        "INSERT INTO users VALUES(?,?,?,?)",
        uid,
        address,
        name,
        digest.toString("hex"),
      );
      if (!b.invite) await createTeam(uid, name + "'s team", "Default project");
    } else
      check(
        user && timingSafeEqual(digest, Buffer.from(user.password, "hex")),
        "Incorrect email or password",
        401,
      );
    const session = id();
    await query("DELETE FROM logins WHERE expires<=?", Date.now());
    await query(
      "INSERT INTO logins VALUES(?,?,?)",
      hash(session),
      uid,
      Date.now() + 7 * day,
    );
    cookie(session, 604800);
    return {};
  }
  if (path === "/api/logout") {
    await query("DELETE FROM logins WHERE token=?", token);
    cookie("", 0);
    return {};
  }
  const user = await one(
    "SELECT id,email,name FROM users JOIN logins ON uid=id WHERE token=? AND expires>?",
    token,
    Date.now(),
  );
  if (path === "/api/state" && !user) return {};
  check(user, "Sign in to continue", 401);
  const uid = user.id;
  if (path === "/api/accept") {
    const inv = await one(
      "DELETE FROM invites WHERE token=? AND email=? AND expires>? RETURNING *",
      hash(field(b.invite)),
      user.email,
      Date.now(),
    );
    check(inv, "Invite expired, already used or issued to a different email");
    await query(
      "INSERT INTO members VALUES(?,?,?) ON CONFLICT DO NOTHING",
      inv.team,
      uid,
      inv.role,
    );
    return one("SELECT id FROM projects WHERE team=?", inv.team);
  }
  if (path === "/api/team")
    return { id: await createTeam(uid, field(b.name), field(b.project)) };
  const projects = await query(
    "SELECT p.id,p.name,p.team,t.name AS org,m.role FROM projects p JOIN teams t ON p.team=t.id JOIN members m ON m.team=p.team WHERE m.uid=? ORDER BY t.name,p.name,p.id",
    uid,
  );
  if (path === "/api/state") return { user, projects };
  const p = projects.find((x) => x.id === b.project);
  check(p);
  if (path === "/api/detail") {
    const row = await one(
      "SELECT body FROM traces WHERE project=? AND id=?",
      p.id,
      field(b.id, 128),
    );
    check(row, "Trace not found", 404);
    return JSON.parse(row.body);
  }
  if (path === "/api/models") return getPricingState();
  if (path === "/api/query") return queryTraces(p.id, b);
  if (path === "/api/data") {
    const since = Date.now() - windowMs(b);
    if (b.observations) return tracePage(p.id, since);
    const rows = await query(
      "SELECT " +
        summarySQL +
        " AS body FROM traces WHERE project=? AND ts BETWEEN ? AND ? ORDER BY ts DESC LIMIT 5001",
      p.id,
      since,
      Date.now(),
    );
    return {
      traces: rows.slice(0, 5000).map((r) => JSON.parse(r.body)),
      limited: rows.length > 5000,
    };
  }
  if (path === "/api/add") {
    check(p.role !== "Viewer");
    return saveTrace(p.id, b.trace);
  }
  const admin = ["Owner", "Admin"].includes(p.role);
  if (path === "/api/members")
    return query(
      "SELECT id,name,email,role FROM members JOIN users ON uid=id WHERE team=? ORDER BY name",
      p.team,
    );
  check(admin);
  switch (path) {
    case "/api/traces/delete": {
      if (b.all === true) {
        await query("DELETE FROM traces WHERE project=?", p.id);
        return {};
      }
      if (Array.isArray(b.ids)) {
        for (const traceId of b.ids)
          await query(
            "DELETE FROM traces WHERE project=? AND id=?",
            p.id,
            field(traceId, 128),
          );
        return {};
      }
      if (Array.isArray(b.sessionIds)) {
        const sql = isSQLite
          ? "DELETE FROM traces WHERE project=? AND json_extract(body,'$.sessionId')=?"
          : "DELETE FROM traces WHERE project=? AND (body::jsonb)->>'sessionId'=?";
        for (const sid of b.sessionIds)
          await query(sql, p.id, field(sid, 256));
        return {};
      }
      check(false, "Expected ids, sessionIds, or all:true", 400);
    }
    case "/api/models/toggle":
      await setAutoPricing(Boolean(b.autoPricing));
      return getPricingState();
    case "/api/models/sync":
      await refreshPricing(true);
      return getPricingState();
    case "/api/models/save": {
      const model = field(b.model, 200);
      const inputCost = Number(b.inputCost),
        outputCost = Number(b.outputCost);
      check(
        Number.isFinite(inputCost) &&
          inputCost >= 0 &&
          Number.isFinite(outputCost) &&
          outputCost >= 0,
        "Invalid model pricing",
        400,
      );
      await upsertModelPrice({
        model,
        inputCost,
        outputCost,
        locked: Boolean(b.locked),
      });
      return getPricingState();
    }
    case "/api/project":
      return one(
        "INSERT INTO projects VALUES(?,?,?) RETURNING id",
        id(),
        p.team,
        field(b.name),
      );
    case "/api/keys":
      return query("SELECT id,label FROM keys WHERE project=?", p.id);
    case "/api/key": {
      const secret = "sm_" + id();
      await query(
        "INSERT INTO keys VALUES(?,?,?,?)",
        id(),
        p.id,
        hash(secret),
        field(b.name),
      );
      return { secret };
    }
    case "/api/revoke":
      await query(
        "DELETE FROM keys WHERE project=? AND id=?",
        p.id,
        field(b.id),
      );
      return {};
    case "/api/invite": {
      const address = email(b.email),
        invite = id();
      check(["Viewer", "Member", "Admin"].includes(b.role));
      check(
        !(await one(
          "SELECT uid FROM members JOIN users ON uid=id WHERE team=? AND email=?",
          p.team,
          address,
        )),
        "Already a member",
        409,
      );
      await query(
        "INSERT INTO invites VALUES(?,?,?,?,?) ON CONFLICT(team,email) DO UPDATE SET token=excluded.token,role=excluded.role,expires=excluded.expires",
        hash(invite),
        p.team,
        address,
        b.role,
        Date.now() + 7 * day,
      );
      return { invite };
    }
    case "/api/role":
      check(
        ["Viewer", "Member", "Admin", "Remove"].includes(b.role) &&
          b.id !== uid,
      );
      if (b.role === "Remove")
        await query(
          "DELETE FROM members WHERE team=? AND uid=? AND role!='Owner'",
          p.team,
          field(b.id),
        );
      else
        await query(
          "UPDATE members SET role=? WHERE team=? AND uid=? AND role!='Owner'",
          b.role,
          p.team,
          field(b.id),
        );
      return {};
    default:
      check(false, "Unknown endpoint", 404);
  }
}
createServer(async (req, res) => {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  );
  res.setHeader("Cache-Control", "no-store");
  const path = req.url.split("?")[0];
  if (Object.hasOwn(files, path)) {
    const [data, type] = files[path];
    res.writeHead(200, { "Content-Type": type });
    return res.end(data);
  }
  res.setHeader("Content-Type", "application/json");
  try {
    check(
      req.method === "POST" &&
        req.headers["content-type"]?.split(";")[0] === "application/json",
      "Expected JSON POST",
      400,
    );
    let body = "";
    req.setEncoding("utf8");
    const maxBody = Number(process.env.MAX_BODY_BYTES || 1048576);
    for await (const chunk of req) {
      body += chunk;
      check(body.length <= maxBody, "Payload too large", 413);
    }
    const data = JSON.parse(body);
    check(data && typeof data === "object", "Invalid body", 400);
    res.end(JSON.stringify(await api(req, res, path, data)));
  } catch (e) {
    res.statusCode = e.status || (e instanceof SyntaxError ? 400 : 500);
    if (res.statusCode === 500) console.error(e);
    res.end(JSON.stringify({ error: e.status ? e.message : "Request failed" }));
  }
}).listen(
  Number(process.env.PORT || 3000),
  process.env.HOST || "127.0.0.1",
  function () {
    console.log("SpanMint listening on port", this.address().port);
  },
);
