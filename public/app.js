const $ = (s) => document.querySelector(s);
const modal = $("dialog"),
  day = 86400000;
const esc = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (name) => `<i data-lucide="${name}"></i>`;
const icons = () => lucide.createIcons();
const button = (act, label, symbol, cls = "", title = "") =>
  `<button data-do="${act}" class="${cls}" title="${title}" aria-label="${title || label}">${symbol ? icon(symbol) : ""}${label}</button>`;
const root = document.documentElement;
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const dark = localStorage.theme
    ? localStorage.theme === "dark"
    : systemTheme.matches;
  root.classList.toggle("dark", dark);
  const toggle = $('[data-do="theme"]');
  if (!toggle) return;
  toggle.title = dark ? "Switch to light mode" : "Switch to dark mode";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.innerHTML = icon(dark ? "sun" : "moon");
  icons();
}
applyTheme();
systemTheme.addEventListener("change", applyTheme);
window.addEventListener("storage", (e) => {
  if (e.key === "theme") applyTheme();
});
const pages = {
  Home: "house",
  Tracing: "workflow",
  Sessions: "messages-square",
  Models: "coins",
};
const types = [
  ["chat-completion", "message-square", "gpt-4o"],
  ["document-retrieval", "book-open", "text-embedding-3-small"],
  ["support-agent", "bot", "claude-3.5-sonnet"],
  ["summarize-text", "align-left", "gpt-4o-mini"],
  ["rag-pipeline", "workflow", "gpt-4o"],
];
const sample = { name: "AI Assistant", org: "Acme", role: "Viewer" };
let user,
  projects = [],
  p = sample,
  rows = [],
  limited = false,
  rangeVal = 7,
  rangeUnit = day,
  page = location.hash.slice(1),
  search = "",
  status = "",
  offset = 0,
  metric = 0,
  selectedSession = "",
  selectedSessions = new Set(),
  modelsState = { autoPricing: true, updatedAt: null, models: [] },
  serial = 0;
const windowMs = () => Math.max(1, rangeVal) * rangeUnit;
const rangeUnits = [
  [1000, "seconds"],
  [60000, "minutes"],
  [3600000, "hours"],
  [day, "days"],
];
const rangePicker = () =>
  `<div class="range">${icon("calendar-days")}<span>Last</span><input id="rangeVal" type="number" min="1" max="999" value="${rangeVal}" aria-label="Time value"><select id="rangeUnit" aria-label="Time unit">${rangeUnits.map(([ms, label]) => `<option value="${ms}" ${ms === rangeUnit ? "selected" : ""}>${label}</option>`).join("")}</select></div>`;
let invite = location.hash.match(/^#invite=(\w+)$/)?.[1];
if (!Object.hasOwn(pages, page)) page = "Home";
const admin = () => ["Owner", "Admin"].includes(p.role);
async function api(name, data = {}) {
  const response = await fetch("/api/" + name, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project: p.id, ...data }),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}
let timer;
function toast(msg) {
  clearTimeout(timer);
  (modal.open ? modal : document.body).append($("#toast"));
  $("#toast").textContent = msg;
  timer = setTimeout(() => ($("#toast").textContent = ""), 3500);
}
window.addEventListener("unhandledrejection", (e) => toast(e.reason.message));
function demo() {
  let seed = 18;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const list = [],
    now = Date.now();
  const prompts = [
    "How do I reset my account password?",
    "Find the onboarding guide",
    "Can I change my plan?",
    "Summarize the latest release notes",
    "How can I invite my team?",
  ];
  const outputs = [
    "Open account settings and select Reset password.",
    "Found three matching documents.",
    "You can update your plan from Billing.",
    "This release improves search and adds team roles.",
    "Open Team and select Invite member.",
  ];
  const trend = [
    0.39, 0.57, 0.47, 0.64, 0.52, 0.44, 0.59, 0.78, 0.68, 0.55, 0.72, 0.83,
    0.66, 0.6, 0.48, 0.64, 0.85, 0.97, 0.75, 0.67, 0.78, 0.94, 1.06, 0.91, 0.76,
    0.62, 0.72, 0.94, 1.13,
  ];
  const w = windowMs(),
    days = Math.max(1, Math.round(w / day));
  const stepCount = w <= day ? 24 : Math.min(90, days * 4);
  for (let i = 0; i < stepCount; i++) {
    const width = w / stepCount;
    const count = Math.round(
      (w <= day ? 78 : 635) * trend[28 - (i % 29)] * (0.91 + 0.18 * random()),
    );
    for (let j = 0; j < count; j++) {
      const n = list.length,
        k = n < 5 ? n : Math.floor(random() * 5),
        [name, , model] = types[k],
        tokens = 150 + Math.floor(random() * 1950);
      const latencyMs = Math.round(120 + random() ** 2 * 3090),
        error = n === 4 || (n > 8 && random() < 0.018);
      const sessionId =
        "sess_" + (Math.floor(n / 5) * 173 + 4281851).toString(16);
      list.push({
        id: Math.floor(random() * 1e10).toString(16) + n,
        ts: now - width * (i + (j + 0.3) / count),
        name,
        model,
        latencyMs,
        tokens,
        cost: tokens * 0.000007,
        status: error ? "error" : "success",
        sessionId,
        userId: "user_" + (1024 + (Math.floor(n / 5) % 213)),
        type: ["GENERATION", "RETRIEVER", "AGENT", "GENERATION", "CHAIN"][k],
        environment: n % 9 ? "production" : "staging",
        tags: [k === 1 ? "search" : "chat", n % 3 ? "web" : "mobile"],
        metadata: { channel: n % 3 ? "web" : "mobile", version: "v2" },
        spans:
          w > 7 * day && n % 10
            ? []
            : [
                {
                  name: "retrieve-context",
                  type: "TOOL",
                  latencyMs: Math.floor(latencyMs * 0.15),
                  input: prompts[k],
                  output: { matches: 3 },
                },
                {
                  name: "generate-response",
                  type: "GENERATION",
                  startMs: Math.floor(latencyMs * 0.15),
                  latencyMs: Math.floor(latencyMs * 0.82),
                  model,
                  input: prompts[k],
                  output: error ? "Request timed out" : outputs[k],
                  status: error ? "error" : "success",
                },
              ],
        input: prompts[k],
        output: error ? "Model request timed out" : outputs[k],
      });
    }
  }
  return list;
}
async function init(id) {
  const state = await api("state");
  user = state.user;
  projects = state.projects || [];
  if (invite && user) {
    const code = invite;
    invite = null;
    history.replaceState(null, "", "/");
    try {
      return init((await api("accept", { invite: code })).id);
    } catch (e) {
      toast(e.message);
    }
  }
  p =
    projects.find((x) => x.id === (id || localStorage.project)) ||
    projects[0] ||
    (user ? { name: "No project", org: "Create a team" } : sample);
  if (p.id) localStorage.project = p.id;
  reset();
  await load();
  if (invite) auth("signup");
  else if (user && !p.id) create("team");
}
async function load(quiet = false) {
  const version = ++serial;
  const data =
    p.id && page === "Tracing"
      ? { traces: [] }
      : p.id && page === "Models"
        ? await api("models")
        : p.id
          ? await api("data", { windowMs: windowMs() })
          : { traces: user ? [] : demo() };
  if (version !== serial) return;
  if (page === "Models" && p.id) modelsState = data;
  else {
    rows = data.traces;
    limited = data.limited;
  }
  if (quiet && page === "Tracing" && $("#workbench")) return explorer.refresh();
  render();
}
function reset() {
  explorer.reset();
  search = status = selectedSession = "";
  selectedSessions = new Set();
  offset = metric = 0;
}
function navigate(next, session = "") {
  ++serial;
  page = next;
  reset();
  selectedSession = session;
  document.body.classList.remove("open");
  modal.close();
  history.pushState(null, "", "#" + page);
  if (p.id) return load();
  render();
}
window.onpopstate = () => {
  page = Object.hasOwn(pages, location.hash.slice(1))
    ? location.hash.slice(1)
    : "Home";
  reset();
  modal.close();
  if (p.id) return load();
  render();
};
function render() {
  document.body.classList.toggle("tracing", page === "Tracing");
  document.title = page + " · SpanMint";
  $("aside").innerHTML = `
  <div class="brand"><svg viewBox="0 0 32 32" width="30"><path fill="#0c785d" d="M2 20l14 7 14-7v5l-14 7-14-7z"/><path fill="#10b48c" d="M2 12l14 7 14-7v5l-14 7-14-7z"/><path fill="#2ac89d" d="M2 9l14-8 14 8-14 7z"/></svg>SpanMint</div>
  <button class="switch" data-do="switch"><b class="avatar">${esc(p.name[0].toUpperCase())}</b><span><strong>${esc(p.name)}</strong><small>${esc(p.org)}</small></span>${icon("chevrons-up-down")}</button>
  <div class="caption">Workspace</div>
  <nav>${Object.entries(pages)
    .map(([x, i]) => button(x, x, i, page === x ? "active" : ""))
    .join("")}</nav>
  <div class="bottom">${button("members", "Team", "users")}${admin() || !user ? button("keys", "API keys", "key-round") : ""}
  <button class="profile" data-do="account"><b class="avatar">${user ? esc(user.name[0].toUpperCase()) : icon("user-round")}</b><span><strong>${user ? esc(user.name) : "Sign in"}</strong><small>${user ? esc(user.email) : "or create an account"}</small></span>${icon("chevrons-up-down")}</button></div>`;
  $("header").innerHTML =
    `${button("sidebar", "", "panel-left", "square", "Toggle sidebar")}<em></em>${icon("box")}<span>${esc(p.name)}</span>${icon("chevron-right")}<strong>${page}</strong><div class="fill"></div>${!user ? '<span class="demo">Demo project</span>' + button("signup", "Get started", "arrow-up-right", "primary reverse") : ""}${button("theme", "", "", "square", "Toggle theme")}`;
  applyTheme();
  if (page === "Tracing") return explorer.mount();
  if (page === "Models") {
    const canEdit = admin() && p.id;
    $("section").innerHTML =
      `<div class="heading"><h1>Models</h1><div class="fill"></div>${
        p.id
          ? `<label class="toggle"><input type="checkbox" id="autoPricing" ${modelsState.autoPricing ? "checked" : ""} ${canEdit ? "" : "disabled"}>Auto-pull latest updates</label>${canEdit ? button("syncModels", "Sync now", "refresh-cw", "outline") + button("editModel", "Add model", "plus", "primary") : ""}`
          : ""
      }</div>
    <div class="filters"><label>${icon("search")}<input id="search" placeholder="Search models" value="${esc(search)}"></label>${modelsState.updatedAt ? `<small class="muted">Last synced ${stamp(modelsState.updatedAt)}</small>` : ""}</div>
    <div id="results"></div>`;
    return results();
  }
  $("section").innerHTML =
    `<div class="heading"><h1>${page === "Home" ? "Project overview" : page}</h1><div class="fill"></div>${rangePicker()}${button("refresh", "", "refresh-cw", "outline square", "Refresh")}</div>
  ${limited ? "<p>Showing the latest 5,000 traces in this range.</p>" : ""}
  ${page === "Home" ? overview() : filters()}
  <div id="results"></div>`;
  results();
}
const sum = (a, k) => a.reduce((s, r) => s + r[k], 0);
const num = (n) => n.toLocaleString("en-US");
const time = (n) =>
  n >= 1000 ? (n / 1000).toFixed(2) + " s" : Math.round(n) + " ms";
const money = (n) => "$" + n.toFixed(2);
const colors = ["#09a77d", "#487ff3", "#9061e9", "#e99b30"];
const labels = ["Total traces", "Sessions", "Avg. latency", "Total cost"];
function value(a, i) {
  return [
    () => a.length,
    () => new Set(a.map((t) => t.sessionId).filter(Boolean)).size,
    () => sum(a, "latencyMs") / (a.length || 1),
    () => sum(a, "cost"),
  ][i]();
}
function fmt(n, i) {
  return [num, num, time, money][i](n);
}
function buckets() {
  const w = windowMs(),
    days = Math.max(1, Math.round(w / day));
  const count = w <= day ? 24 : days === 7 ? 28 : Math.min(90, days);
  const end = Date.now(),
    step = w / count;
  const bins = Array.from({ length: count }, (_, i) => ({
    t: end - step * (count - i),
    data: [],
  }));
  for (const r of rows)
    bins[
      Math.min(count - 1, count - 1 - Math.floor((end - r.ts) / step))
    ]?.data.push(r);
  return bins;
}
function spark(values, i) {
  const a = values.slice(-24),
    min = Math.min(...a),
    max = Math.max(...a);
  const line = a
    .map(
      (v, j) =>
        (j * 100) / (a.length - 1) +
        "," +
        (30 - (26 * (v - min)) / (max - min || 1)),
    )
    .join(" ");
  return `<svg viewBox="0 0 100 38" preserveAspectRatio="none"><defs><linearGradient id="g${i}" x2="0" y2="1"><stop stop-color="${colors[i]}" stop-opacity=".23"/><stop offset="1" stop-color="${colors[i]}" stop-opacity="0"/></linearGradient></defs><polygon points="0,38 ${line} 100,38" fill="url(#g${i})"/><polyline points="${line}" fill="none" stroke="${colors[i]}" stroke-width="1.7" stroke-linejoin="round"/></svg>`;
}
function overview() {
  const bins = buckets();
  return `<div class="cards">${labels
    .map(
      (label, i) =>
        `<button data-do="metric" data-index="${i}"><div>${icon(["workflow", "messages-square", "timer", "coins"][i])}${label}</div><b>${fmt(value(rows, i), i)}</b>${spark(
          bins.map((b) => value(b.data, i)),
          i,
        )}</button>`,
    )
    .join("")}</div>
  <article class="chart"><div class="bar"><h2>${["Trace volume", "Session volume", "Average latency", "Total cost"][metric]}</h2><div class="fill"></div>${!metric ? '<span class="legend">Success</span><span class="legend error">Error</span>' : ""}<small>${windowMs() <= 3600000 ? "Per interval" : windowMs() <= day ? "Hourly" : windowMs() <= 7 * day ? "Every 6 hours" : "Daily"}</small></div>
  ${rows.length ? chart(bins) : empty()}</article>`;
}
function chart(bins) {
  const a = bins.map((b) => value(b.data, metric)),
    max = Math.max(...a) || 1;
  const scale = 10 ** Math.floor(Math.log10(max / 4)),
    tick = Math.ceil(max / 4 / scale) * scale;
  const date = (t) =>
    new Date(t).toLocaleString(
      "en-US",
      windowMs() <= 3600000
        ? { hour: "numeric", minute: "2-digit" }
        : windowMs() <= day
          ? { hour: "numeric" }
          : { day: "numeric", month: "short" },
    );
  const labels = windowMs() <= day ? 6 : 7;
  return `<div class="plot">${Array.from({ length: 5 }, (_, i) => `<div class="grid" style="bottom:${25 * i}%"><span>${fmt(Number((i * tick).toPrecision(5)), metric)}</span></div>`).join("")}
  ${bins
    .map(({ t, data }, i) => {
      const errors = metric
        ? 0
        : data.filter((x) => x.status === "error").length;
      return `<div class="column" title="${new Date(t).toLocaleString()} · ${fmt(a[i], metric)}${metric ? "" : " traces, " + errors + " errors"}"><div style="background:${metric ? colors[metric] : "#24b594"};height:${(a[i] * 25) / tick}%"><div style="height:${(100 * errors) / (a[i] || 1)}%"></div></div></div>`;
    })
    .join(
      "",
    )}<div class="axis">${Array.from({ length: labels }, (_, i) => "<span>" + date(bins[Math.floor((i * bins.length) / labels)].t) + "</span>").join("")}</div></div>`;
}
function empty() {
  return `<div class="empty">No traces in this range.${admin() ? button("keys", "Connect your app", "key-round", "outline") : ""}</div>`;
}
function filters() {
  const canDelete = !p.id || admin();
  return `<div class="filters"><label>${icon("search")}<input id="search" placeholder="Search by name, ID, user or model" value="${esc(search)}"></label><select id="status">${["", "success", "error"].map((s) => `<option value="${s}" ${s === status ? "selected" : ""}>${s || "All statuses"}</option>`).join("")}</select>${canDelete && selectedSessions.size ? button("deleteSessions", "Delete selected (" + selectedSessions.size + ")", "trash-2", "outline") : ""}${canDelete && page === "Sessions" ? button("resetProject", "Reset project", "trash-2", "outline") : ""}</div>${selectedSession ? button("clear", "Clear session filter", "x", "outline") : ""}`;
}
const stamp = (ts) =>
  new Date(ts).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
const badge = (s) => `<span class="badge ${s}">${s}</span>`;
function results() {
  if (page === "Models") {
    const list = (
      p.id
        ? modelsState.models
        : [
            ["gpt-4o", 2.5e-6, 1e-5],
            ["gpt-4o-mini", 1.5e-7, 6e-7],
            ["claude-3-5-sonnet", 3e-6, 1.5e-5],
            ["gemini-2.5-pro", 1.25e-6, 1e-5],
            ["gemini-2.5-flash", 1.5e-7, 6e-7],
          ].map(([model, inputCost, outputCost]) => ({
            model,
            inputCost,
            outputCost,
            locked: false,
            source: "builtin",
          }))
    ).filter(
      (m) => !search || m.model.toLowerCase().includes(search.toLowerCase()),
    );
    const limit = 50;
    if (offset >= list.length) offset = 0;
    const perM = (c) => "$" + (Number(c) * 1e6).toFixed(4).replace(/\.?0+$/, "");
    const canEdit = admin() && p.id;
    const body = list
      .slice(offset, offset + limit)
      .map(
        (m, i) =>
          `<tr><td><strong>${esc(m.model)}</strong></td><td>${perM(m.inputCost)}</td><td>${perM(m.outputCost)}</td><td><span class="badge ${m.source === "custom" ? "" : "muted"}">${esc(m.source)}</span></td><td>${
            canEdit
              ? button(
                  "lockModel",
                  m.locked ? "Locked" : "Auto-update",
                  m.locked ? "lock" : "unlock",
                  "outline",
                  m.locked
                    ? "Don't update on latest change (click to unlock)"
                    : "Updates on latest sync (click to lock)",
                ).replace("<button ", `<button data-model="${esc(m.model)}" `) +
                button("editModel", "Edit", "pencil", "outline").replace(
                  "<button ",
                  `<button data-model="${esc(m.model)}" `,
                )
              : m.locked
                ? "Locked"
                : "Auto"
          }</td></tr>`,
      )
      .join("");
    $("#results").innerHTML = table(
      num(list.length) + " models",
      ["Model", "Input / 1M", "Output / 1M", "Source", "Actions"],
      body,
      list.length > limit
        ? button("prev", "", "chevron-left", "square", "Previous") +
          (offset + 1) +
          " – " +
          Math.min(offset + limit, list.length) +
          (offset + limit < list.length
            ? button("next", "", "chevron-right", "square", "Next")
            : "")
        : "",
    );
    return icons();
  }
  const home = page === "Home",
    sessions = page === "Sessions";
  let list = rows.filter(
    (r) =>
      (!selectedSession || r.sessionId === selectedSession) &&
      (!status || r.status === status) &&
      (!search ||
        [r.name, r.id, r.userId, r.sessionId, r.model]
          .join(" ")
          .toLowerCase()
          .includes(search.toLowerCase())),
  );
  if (sessions)
    list = Array.from(
      Map.groupBy(
        list.filter((x) => x.sessionId),
        (r) => r.sessionId,
      ).values(),
    );
  const limit = home ? 6 : 25;
  if (offset >= list.length) offset = 0;
  const canDelete = sessions && (!p.id || admin());
  const slice = list.slice(offset, offset + limit);
  const body = slice
    .map((item) => {
      if (sessions) {
        const r = item[0];
        return `<tr tabindex="0" data-do="session" data-index="${rows.indexOf(r)}">${canDelete ? `<td><input type="checkbox" data-sel-session="${esc(r.sessionId)}" ${selectedSessions.has(r.sessionId) ? "checked" : ""}></td>` : ""}<td>${esc(r.sessionId)}</td><td>${stamp(r.ts)}</td><td>${esc(r.userId)}</td><td>${item.length}</td><td>${num(sum(item, "tokens"))}</td><td>$${sum(item, "cost").toFixed(4)}</td></tr>`;
      }
      const r = item,
        i = types.findIndex((x) => x[0] === r.name);
      return `<tr tabindex="0" data-do="detail" data-index="${rows.indexOf(r)}"><td><strong>${icon(types[i]?.[1] || "workflow")}${esc(r.name)}</strong></td><td>${stamp(r.ts)}</td><td>${badge(r.status)}</td><td>${esc(r.model || "—")}</td><td>${time(r.latencyMs)}</td><td>${num(r.tokens)}</td><td>$${r.cost.toFixed(4)}</td>${home ? "" : "<td>" + esc(r.sessionId) + "</td><td>" + esc(r.userId) + "</td>"}</tr>`;
    })
    .join("");
  $("#results").innerHTML = table(
    home
      ? "Recent traces"
      : num(list.length) +
          " " +
          page.toLowerCase().replace("tracing", "traces"),
    sessions
      ? [
          ...(canDelete
            ? [
                `<input type="checkbox" id="selectAllSessions" ${slice.length && slice.every((it) => selectedSessions.has(it[0].sessionId)) ? "checked" : ""} aria-label="Select all sessions">`,
              ]
            : []),
          "Session ID",
          "Last active",
          "User",
          "Traces",
          "Tokens",
          "Cost",
        ]
      : [
          "Name",
          "Timestamp",
          "Status",
          "Model",
          "Latency",
          "Tokens",
          "Cost",
          ...(home ? [] : ["Session", "User"]),
        ],
    body,
    home
      ? button("Tracing", "View all", "arrow-right", "reverse link")
      : list.length > limit
        ? button("prev", "", "chevron-left", "square", "Previous") +
          (offset + 1) +
          " – " +
          Math.min(offset + limit, list.length) +
          (offset + limit < list.length
            ? button("next", "", "chevron-right", "square", "Next")
            : "")
        : "",
  );
  icons();
}
function table(title, headers, body, actions = "") {
  return `<article><div class="bar"><h2>${title}</h2><div class="fill"></div>${actions}</div><div class="scroll"><table><thead><tr>${headers.map((x) => "<th>" + x + "</th>").join("")}</tr></thead><tbody>${body}</tbody></table></div>${body ? "" : rows.length ? '<div class="empty">No matching records</div>' : empty()}</article>`;
}
function show(title, body) {
  modal.className = "";
  document.body.append($("#toast"));
  modal.innerHTML = `<div class="bar"><h2>${esc(title)}</h2><div class="fill"></div>${button("close", "", "x", "square", "Close")}</div><div class="content">${body}</div>`;
  icons();
  modal.showModal();
}
let pendingConfirm = null;
function confirmAction(title, message, confirmLabel, onConfirm) {
  pendingConfirm = onConfirm;
  show(
    title,
    `<p>${esc(message)}</p><div class="confirmActions">${button("close", "Cancel", "", "outline")}${button("confirmAction", confirmLabel, "trash-2", "danger")}</div>`,
  );
}
const input = (name, label, type = "text") =>
  `<label>${label}<input required name="${name}" type="${type}" maxlength="${type === "text" ? 100 : 254}" ${type === "password" ? 'minlength="8"' : ""}></label>`;
const form = (name, body, label) =>
  `<form data-action="${name}">${body}<button class="primary">${label}</button></form>`;
function auth(act = "login") {
  const signup = act === "signup";
  show(
    signup ? "Create account" : "Sign in",
    `${invite ? "<p>Use the invited email to join the team.</p>" : ""}${form(act, (signup ? input("name", "Full name") : "") + input("email", "Email", "email") + input("password", "Password", "password"), signup ? "Create account" : "Sign in")}${signup ? button("account", "Already registered? Sign in") : button("signup", "Create an account")}`,
  );
}
function openModelModal(modelName = "") {
  const m = modelsState.models.find((x) => x.model === modelName);
  const inPerM = m ? (m.inputCost * 1e6).toFixed(4).replace(/\.?0+$/, "") : "";
  const outPerM = m ? (m.outputCost * 1e6).toFixed(4).replace(/\.?0+$/, "") : "";
  show(
    m ? "Edit model pricing" : "Add model pricing",
    form(
      "models/save",
      `<label>Model name<input required name="model" value="${esc(m?.model || modelName)}" ${m ? "readonly" : ""}></label>
       <label>Input cost ($ per 1M tokens)<input required name="inputPerM" type="number" step="any" min="0" value="${inPerM}"></label>
       <label>Output cost ($ per 1M tokens)<input required name="outputPerM" type="number" step="any" min="0" value="${outPerM}"></label>
       <label class="toggle"><input type="checkbox" name="locked" ${m?.locked || !m ? "checked" : ""}>Don't update on latest change (lock price)</label>`,
      "Save model",
    ),
  );
}
function create(act) {
  show(
    "New " + act,
    form(
      act,
      input("name", act === "team" ? "Team name" : "Project name") +
        (act === "team" ? input("project", "First project name") : ""),
      "Create " + act,
    ),
  );
}
const roles = (role, id) =>
  `<select name="role" aria-label="Member role" ${id ? 'data-member="' + id + '"' : ""}>${["Viewer", "Member", "Admin", ...(id ? ["Remove"] : [])].map((r) => `<option ${r === role ? "selected" : ""}>${r}</option>`).join("")}</select>`;
async function members() {
  const list = await api("members");
  show(
    p.org + " · Team",
    list
      .map(
        (m) =>
          `<div class="row"><span>${esc(m.name)}<small>${esc(m.email)}</small></span>${admin() && m.id !== user.id && m.role !== "Owner" ? roles(m.role, m.id) : m.role}</div>`,
      )
      .join("") +
      (admin()
        ? form(
            "invite",
            input("email", "Invite by email", "email") + roles("Member"),
            "Create invite link",
          )
        : ""),
  );
}
async function keys() {
  const list = await api("keys");
  show(
    "Project API keys",
    `<p>Send JSON with a Bearer token to</p><pre>POST ${esc(location.origin)}/api/traces</pre><pre>{"name":"chat","sessionId":"s1","latencyMs":280}</pre>` +
      list
        .map(
          (k) =>
            `<div class="row">${esc(k.label)}<button data-do="revoke" data-id="${k.id}">Revoke</button></div>`,
        )
        .join("") +
      form("key", input("name", "Key name"), "Generate API key"),
  );
}
document.addEventListener("click", async (e) => {
  if (e.target.closest('input[type="checkbox"]')) return;
  const el = e.target.closest("[data-do]");
  if (!el) return;
  const { do: act, index, id } = el.dataset;
  if (Object.hasOwn(pages, act)) return navigate(act);
  if (user && !p.id && ["members", "switch"].includes(act))
    return create("team");
  if (!user && ["keys", "members", "switch", "add"].includes(act))
    return auth("signup");
  switch (act) {
    case "theme":
      localStorage.theme = root.classList.contains("dark") ? "light" : "dark";
      return applyTheme();
    case "sidebar":
      return document.body.classList.toggle(
        matchMedia("(max-width: 800px)").matches ? "open" : "collapsed",
      );
    case "refresh":
      await load();
      return toast("Updated just now");
    case "metric":
      metric = +index;
      return render();
    case "detail":
      return explorer.open(rows[index]);
    case "session":
      return navigate("Tracing", rows[index].sessionId);
    case "clear":
      selectedSession = "";
      return explorer.refresh();
    case "prev":
      offset = Math.max(0, offset - (page === "Models" ? 50 : 25));
      return results();
    case "next":
      offset += page === "Models" ? 50 : 25;
      return results();
    case "syncModels":
      modelsState = await api("models/sync");
      render();
      return toast("Model prices synced");
    case "lockModel": {
      const m = modelsState.models.find((x) => x.model === el.dataset.model);
      if (!m) return;
      modelsState = await api("models/save", {
        model: m.model,
        inputCost: m.inputCost,
        outputCost: m.outputCost,
        locked: !m.locked,
      });
      render();
      return toast(
        !m.locked
          ? "Locked: won't overwrite on sync"
          : "Unlocked: will update on sync",
      );
    }
    case "editModel":
      return openModelModal(el.dataset.model || "");
    case "close":
      return modal.close();
    case "account":
      return user
        ? show(
            user.name,
            esc(user.email) +
              button("logout", "Sign out", "log-out", "outline"),
          )
        : auth();
    case "signup":
      return auth("signup");
    case "logout":
      await api("logout");
      modal.close();
      return init();
    case "members":
      return members();
    case "keys":
      return keys();
    case "revoke":
      if (confirm("Revoke this API key?")) {
        await api("revoke", { id });
        return keys();
      }
      break;
    case "switch":
      return show(
        "Switch project",
        projects
          .map(
            (x) =>
              `<button data-do="choose" data-id="${x.id}">${icon(x.id === p.id ? "check" : "box")}${esc(x.org)} / ${esc(x.name)}</button>`,
          )
          .join("") +
          (admin() ? button("project", "New project", "plus", "outline") : "") +
          button("team", "New team", "plus", "outline"),
      );
    case "choose":
      modal.close();
      return init(id);
    case "project":
    case "team":
      return create(act);
    case "copy":
      await navigator.clipboard.writeText($("#secret").textContent);
      return toast("Copied");
    case "confirmAction": {
      const fn = pendingConfirm;
      pendingConfirm = null;
      modal.close();
      if (fn) await fn();
      return;
    }
    case "deleteSessions":
      if (!selectedSessions.size) return;
      return confirmAction(
        "Delete selected sessions?",
        `This will permanently delete ${selectedSessions.size} selected session(s) and all traces inside them. This cannot be undone.`,
        "Delete sessions",
        async () => {
          if (p.id) await api("traces/delete", { sessionIds: [...selectedSessions] });
          else rows = rows.filter((r) => !selectedSessions.has(r.sessionId));
          selectedSessions.clear();
          if (p.id) await load();
          else render();
          toast("Deleted selected sessions");
        },
      );
    case "resetProject":
      return confirmAction(
        "Reset project?",
        "Warning: this will permanently delete ALL traces, spans, and sessions in this project. This action cannot be undone.",
        "Delete all data",
        async () => {
          if (p.id) await api("traces/delete", { all: true });
          else rows = [];
          selectedSessions.clear();
          if (p.id) await load();
          else render();
          toast("Project reset");
        },
      );
    case "add":
      return show(
        "Add trace",
        form(
          "add",
          '<label>Trace JSON<textarea name="trace" rows="9">{"name":"chat","sessionId":"s1","latencyMs":280}</textarea></label>',
          "Save trace",
        ),
      );
  }
});
modal.addEventListener("click", (e) => {
  if (e.target === modal) modal.close();
});
modal.addEventListener("close", () => document.body.append($("#toast")));
document.onkeydown = (e) => {
  if (e.key === "Enter" && e.target.matches("tr")) e.target.click();
};
document.oninput = (e) => {
  if (e.target.id === "search") {
    search = e.target.value;
    offset = 0;
    results();
  }
};
document.onchange = async (e) => {
  const { id, value, dataset, checked } = e.target;
  if (id === "rangeVal" || id === "rangeUnit") {
    rangeVal = Math.max(1, Number($("#rangeVal").value) || 1);
    rangeUnit = Number($("#rangeUnit").value) || day;
    offset = 0;
    await load();
  }
  if (id === "selectAllSessions") {
    document
      .querySelectorAll("[data-sel-session]")
      .forEach((cb) =>
        checked
          ? selectedSessions.add(cb.dataset.selSession)
          : selectedSessions.delete(cb.dataset.selSession),
      );
    render();
  }
  if (dataset.selSession) {
    if (checked) selectedSessions.add(dataset.selSession);
    else selectedSessions.delete(dataset.selSession);
    render();
  }
  if (id === "status") {
    status = value;
    offset = 0;
    results();
  }
  if (id === "autoPricing") {
    modelsState = await api("models/toggle", { autoPricing: e.target.checked });
    render();
    toast(
      e.target.checked
        ? "Auto-pull latest prices enabled"
        : "Auto-pull latest prices disabled",
    );
  }
  if (dataset.member) {
    if (value !== "Remove" || confirm("Remove this member?"))
      await api("role", { id: dataset.member, role: value });
    await members();
  }
};
document.onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target,
    act = f.dataset.action;
  const data = Object.fromEntries(new FormData(f));
  if (invite) data.invite = invite;
  if (act === "add") data.trace = JSON.parse(data.trace);
  if (act === "models/save") {
    data.inputCost = Number(data.inputPerM) / 1e6;
    data.outputCost = Number(data.outputPerM) / 1e6;
    data.locked = Boolean(f.locked?.checked);
    delete data.inputPerM;
    delete data.outputPerM;
  }
  e.submitter.disabled = true;
  try {
    const result = await api(act, data);
    if (act === "models/save") {
      modelsState = result;
      modal.close();
      return render();
    }
    if (act === "key" || act === "invite") {
      const secret =
        result.secret || location.origin + "/#invite=" + result.invite;
      return show(
        act === "key" ? "Copy your key now" : "Share this link",
        `<p>${act === "key" ? "This secret is shown only once." : "Only the invited email can join. Expires in 7 days."}</p><pre id="secret">${esc(secret)}</pre>${button("copy", "Copy", "copy", "primary")}`,
      );
    }
    modal.close();
    if (act === "add") return load();
    return init(result.id);
  } finally {
    e.submitter.disabled = false;
  }
};
init();
