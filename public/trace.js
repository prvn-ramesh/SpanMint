const explorer = (() => {
  const fields = {
    root: "Is Root Observation",
    name: "Name",
    type: "Type",
    environment: "Environment",
    traceName: "Trace Name",
    metadata: "Metadata",
    tags: "Trace Tags",
    sessionId: "Session ID",
    userId: "User ID",
    id: "Trace ID",
    status: "Status",
    model: "Model",
  };
  const columns = {
    ts: "Start Time",
    type: "Type",
    name: "Name",
    traceName: "Trace Name",
    input: "Input",
    output: "Output",
    metadata: "Metadata",
    status: "Status",
    latencyMs: "Latency",
    cost: "Cost",
    tokens: "Tokens",
    model: "Model",
    environment: "Environment",
    sessionId: "Session ID",
    userId: "User ID",
    id: "Trace ID",
    tags: "Trace Tags",
  };
  const intervals = [0, 5, 10, 30, 60, 300];
  let interval = Number(localStorage.traceRefresh) || 0,
    poll,
    busy = false,
    items = [],
    matched = [],
    picked = {},
    texts = {},
    modes = {},
    expanded,
    query = "",
    find = "",
    size = 50,
    descending = true,
    chart = false,
    collapsed = matchMedia("(max-width:650px)").matches,
    quick = "",
    hidden = new Set(),
    active = [],
    current,
    focus = 0,
    layout = "Tree",
    tab = "Preview",
    raw = false,
    treeQuery = "",
    generation = 0;
  const options = (a, selected, label = String) =>
    a
      .map(
        (v) =>
          `<option value="${v}" ${v === selected ? "selected" : ""}>${label(v)}</option>`,
      )
      .join("");
  const str = (v) =>
    v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  const btn = (act, label, symbol, selected = false, title = "") =>
    `<button data-tr="${act}" class="${selected ? "on" : ""}" title="${title || label}" aria-label="${title || label}">${symbol ? icon(symbol) : ""}${label}</button>`;
  const glyph = (type) =>
    `<span class="kind" title="${esc(type)}">${icon({ AGENT: "bot", GENERATION: "sparkles", TOOL: "wrench", RETRIEVER: "book-open", CHAIN: "workflow" }[type] || "move-horizontal")}</span>`;
  function reset() {
    clearInterval(poll);
    generation++;
    picked = {};
    texts = {};
    modes = {};
    expanded = new Set(["name", "type", "environment"]);
    find = query = quick = "";
    items = [];
    matched = [];
    active = [];
    chart = false;
    descending = true;
  }
  function schedule() {
    clearInterval(poll);
    if (!intervals.includes(interval)) interval = 0;
    if (interval)
      poll = setInterval(async () => {
        if (document.hidden || busy || modal.open || page !== "Tracing") return;
        busy = true;
        try {
          await load(true);
        } finally {
          busy = false;
        }
      }, interval * 1000);
  }
  function mount() {
    $("section").innerHTML =
      `<div class="heading"><h1>Tracing</h1><div class="fill"></div>
 <label class="range">${icon("calendar-days")}<select id="days">${options([1, 7, 30, 90], days, (x) => "Last " + (x === 1 ? "24 hours" : x + " days"))}</select>${icon("chevron-down")}</label>
 <div class="auto">${btn("refresh", "", "refresh-cw", false, "Refresh now")}<select id="auto" aria-label="Auto-refresh" title="Auto-refresh">${options(intervals, interval, (x) => (!x ? "Off" : x < 60 ? x + "s" : x / 60 + "m"))}</select></div></div>
 <label class="query">${icon("search")}<input id="traceQuery" value="${esc(query)}" placeholder="Search observations — e.g. level:ERROR, -env:staging, latency:>2" /></label>
 <div id="tools"></div><div id="workbench"><div id="facets"></div><div id="observations"></div></div>`;
    refresh();
    schedule();
  }
  function normalize(r, s, i) {
    const child = i >= 0;
    return {
      r,
      i,
      root: child ? "False" : "True",
      id: r.id,
      name: str(s.name) || "span",
      type: (str(s.type) || "SPAN").toUpperCase(),
      environment: str(s.environment || r.environment) || "default",
      traceName: r.traceName || r.name,
      tags: r.tags || [],
      sessionId: r.sessionId,
      userId: r.userId,
      model: str(s.model),
      status: s.status === "error" ? "error" : "success",
      ts: Date.parse(s.timestamp) || r.ts + (Number(s.startMs) || 0),
      input: str(s.input),
      output: str(s.output),
      metadata: str(s.metadata),
      latencyMs: Number(s.latencyMs) || 0,
      cost: Number(s.cost) || 0,
      tokens: Number(s.tokens) || 0,
    };
  }
  function refresh() {
    items = [];
    for (const r of rows) {
      items.push(normalize(r, r, -1));
      r.spans?.forEach((s, i) => items.push(normalize(r, s, i)));
    }
    items.sort((a, b) => b.ts - a.ts);
    draw();
  }
  function tools() {
    $("#tools").innerHTML =
      `${btn("filter", "Filters", "list-filter", !collapsed)}
 ${btn("errors", "Errors", "circle-alert", quick === "errors")}${btn("slow", "Slow", "timer", quick === "slow", "Latency over 2 seconds")}${btn("cost", "Cost", "dollar-sign", quick === "cost", "Cost over $0.01")}
 <div class="segment">${btn("table", "Table", "table", !chart)}${btn("chart", "Chart", "chart-column", chart)}</div>
 ${selectedSession ? button("clear", "Clear session filter", "x") : ""}
 <div class="fill"></div>${p.id && p.role !== "Viewer" ? button("add", "Add trace", "plus", "outline") : ""}
 ${btn("columns", "Columns " + (Object.keys(columns).length - hidden.size) + "/" + Object.keys(columns).length, "columns-3")}${btn("download", "", "download", false, "Download filtered JSON")}`;
    $("#workbench").classList.toggle("fold", collapsed);
  }
  function values(o, k) {
    return k === "tags" ? o.tags : [o[k]];
  }
  function facetPanel() {
    const panel = $("#facets"),
      scroll = panel.scrollTop;
    const count =
      Object.keys(picked).length + Object.values(texts).filter(Boolean).length;
    panel.innerHTML =
      `<div class="line"><strong>Filters ${count || ""}</strong><div class="fill"></div>${btn("reset", "Clear all")}</div>
 <input id="findFilter" placeholder="Search filters" value="${esc(find)}">` +
      Object.entries(fields)
        .map(([k, title]) => {
          const open = expanded.has(k),
            text = modes[k];
          let body = "";
          if (open) {
            const counts = new Map();
            const filter = predicate(k, true);
            if (!text)
              for (const o of items)
                if (filter(o))
                  for (const v of values(o, k))
                    if (v) counts.set(v, (counts.get(v) || 0) + 1);
            if (k === "root")
              for (const value of ["True", "False"])
                if (!counts.has(value)) counts.set(value, 0);
            const choices = [...counts].sort((a, b) =>
              k === "root" ? b[0].localeCompare(a[0]) : b[1] - a[1],
            );
            body =
              (k === "root"
                ? ""
                : `<div class="segment">${btn("select:" + k, "Select", null, !text)}${btn("text:" + k, "Text", null, text)}</div>`) +
              (text
                ? `<input id="text-${k}" data-text="${k}" placeholder="Contains…" value="${esc(texts[k])}">`
                : `<div class="choices">${
                    choices
                      .slice(0, 100)
                      .map(
                        ([v, n]) =>
                          `<label><input type="checkbox" data-pick="${k}" value="${esc(v)}" ${picked[k] ? (picked[k].has(v) ? "checked" : "") : k === "root" ? "" : "checked"}>${k === "type" ? glyph(v) : ""}<span title="${esc(v)}">${esc(v)}</span><small>${num(n)}</small></label>`,
                      )
                      .join("") || "<small>No values</small>"
                  }${choices.length > 100 ? "<small>Top 100 · Use Text to search all</small>" : ""}</div>`);
          }
          return `<div class="facet" data-name="${title.toLowerCase()}" ${title.toLowerCase().includes(find.toLowerCase()) ? "" : "hidden"}><div class="line">${btn("expand:" + k, title, open ? "chevron-down" : "chevron-right")}${picked[k] || texts[k] ? btn("clear:" + k, "Clear") : ""}</div>${body}</div>`;
        })
        .join("");
    panel.scrollTop = scroll;
  }
  function predicate(except, ignoreQuery = false) {
    const terms = (ignoreQuery ? "" : query)
      .toLowerCase()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map((term) => {
        const neg = term.startsWith("-"),
          word = term.replace(/^-/, ""),
          pos = word.indexOf(":");
        const field = word.slice(0, pos),
          v = word.slice(pos + 1);
        const k =
          {
            level: "status",
            env: "environment",
            latency: "latencyMs",
            isrootobservation: "root",
            traceid: "id",
            tag: "tags",
          }[field] ||
          Object.keys(columns).find((x) => x.toLowerCase() === field);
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
            const n = o[k] / (field === "latency" ? 1000 : 1),
              x = Number(op[2]);
            return (
              neg !==
              {
                ">": n > x,
                "<": n < x,
                ">=": n >= x,
                "<=": n <= x,
                "=": n === x,
              }[op[1]]
            );
          }
          return neg !== str(o[k]).toLowerCase().includes(v);
        };
      });
    const sets = Object.entries(picked).filter(([k]) => k !== except),
      parts = Object.entries(texts).filter(([k]) => k !== except);
    return (o) =>
      (!selectedSession || o.sessionId === selectedSession) &&
      (!quick ||
        (quick === "slow"
          ? o.latencyMs > 2000
          : quick === "cost"
            ? o.cost > 0.01
            : o.status === "error")) &&
      sets.every(([k, set]) => values(o, k).some((v) => set.has(v))) &&
      parts.every(([k, t]) =>
        str(o[k]).toLowerCase().includes(t.toLowerCase()),
      ) &&
      terms.every((fn) => fn(o));
  }
  function histogram() {
    const start = Date.now() - days * day,
      step = (days * day) / 72,
      a = Array(72).fill(0);
    for (const o of matched)
      a[Math.min(71, Math.max(0, Math.floor((o.ts - start) / step)))]++;
    const high = Math.max(1, ...a);
    return `<div class="hist"><small>Count · ${num(matched.length)} observations${limited ? " · Latest subset" : ""}</small><div class="bars">${a.map((n, i) => `<span title="${stamp(start + i * step)} · ${num(n)}" style="height:${(n * 100) / high}%"></span>`).join("")}</div><div class="axis2">${[0, 12, 24, 36, 48, 60].map((i) => `<small>${new Date(start + i * step).toLocaleString("en-US", days === 1 ? { hour: "numeric" } : { month: "short", day: "numeric" })}</small>`).join("")}</div></div>`;
  }
  function cell(o, k) {
    const v = o[k];
    if (k === "type") return glyph(v);
    if (k === "ts") return stamp(v);
    if (k === "status") return badge(v);
    if (k === "cost") return "$" + v.toFixed(4);
    if (k === "latencyMs") return time(v);
    return esc(Array.isArray(v) ? v.join(", ") : v) || "—";
  }
  function grid() {
    matched = items.filter(predicate());
    if (!descending) matched.reverse();
    if (offset >= matched.length) offset = 0;
    const cols = Object.keys(columns).filter((k) => !hidden.has(k)),
      view = $("#observations"),
      scroller = $("#observations .scroll");
    const x = scroller?.scrollLeft || 0,
      y = scroller?.scrollTop || 0;
    view.classList.toggle("chartOnly", chart);
    view.innerHTML =
      histogram() +
      (chart
        ? ""
        : `<div class="scroll"><table><thead><tr>${cols.map((k) => `<th>${k === "ts" ? btn("sort", "Start Time", descending ? "arrow-down" : "arrow-up") : columns[k]}</th>`).join("")}</tr></thead><tbody>${matched
            .slice(offset, offset + size)
            .map(
              (o, i) =>
                `<tr tabindex="0" data-tr="open:${offset + i}">${cols.map((k) => `<td class="c-${k}">${cell(o, k)}</td>`).join("")}</tr>`,
            )
            .join(
              "",
            )}</tbody></table>${!matched.length ? '<div class="empty">No matching observations</div>' : ""}</div>
 <div class="pager">Total ${num(matched.length)}<div class="fill"></div>Rows per page <select id="perPage">${options([25, 50, 100], size)}</select> Page ${1 + offset / size} ${btn("prev", "", "chevron-left", false, "Previous page")}${btn("next", "", "chevron-right", false, "Next page")}</div>`);
    if (!chart) {
      $("#observations .scroll").scrollTo(x, y);
      $('[data-tr="prev"]').disabled = !offset;
      $('[data-tr="next"]').disabled = offset + size >= matched.length;
    }
    icons();
  }
  function draw() {
    const el = document.activeElement,
      id = el?.id,
      pos = el?.selectionStart;
    tools();
    facetPanel();
    grid();
    if (id && document.getElementById(id) && pos != null) {
      const input = document.getElementById(id);
      input.focus();
      input.setSelectionRange(pos, pos);
    }
  }
  function formatted(v, depth = 0) {
    if (v == null) return "<small>—</small>";
    if (typeof v !== "object" || depth > 6 || raw)
      return `<pre>${esc(typeof v === "string" && !raw ? v : JSON.stringify(v, null, 2))}</pre>`;
    return `<div class="object">${
      Object.entries(v)
        .map(
          ([k, x]) =>
            `<div><small>${esc(k)}</small>${x && typeof x === "object" ? `<details><summary>${Object.keys(x).length} items</summary>${formatted(x, depth + 1)}</details>` : formatted(x, depth + 1)}</div>`,
        )
        .join("") || "<small>Empty</small>"
    }</div>`;
  }
  let messages = false;
  function conversation(s) {
    const entries = [];
    for (const [role, v] of [
      ["user", s.input],
      ["assistant", s.output],
    ]) {
      if (v == null) continue;
      const list = Array.isArray(v?.messages)
        ? v.messages
        : Array.isArray(v)
          ? v
          : [v];
      for (const item of list)
        entries.push(
          `<details open><summary>${esc(item?.role || role)}</summary>${formatted(item?.content ?? item)}</details>`,
        );
    }
    return (
      entries.join("") || "<small>No messages for this observation</small>"
    );
  }
  function tree() {
    const list = [current, ...current.spans],
      index = new Map(
        list.map((s, i) => [s.id, i]).filter(([key]) => key != null),
      );
    const total = Math.max(1, current.latencyMs);
    const children = list.map(() => []);
    for (let i = 1; i < list.length; i++) {
      const parent = index.get(list[i].parentId);
      children[parent ?? 0].push(i);
    }
    const order = [],
      visited = new Set();
    function visit(i, depth) {
      if (visited.has(i)) return;
      visited.add(i);
      order.push({ i, depth });
      if (depth < 40) for (const j of children[i]) visit(j, depth + 1);
    }
    list.forEach((_, i) => visit(i, 0));
    const graph = layout === "Graph";
    $("#nodes").classList.toggle("graph", graph);
    $("#nodes").innerHTML =
      order
        .map(({ i, depth }) => {
          const s = list[i];
          const o = normalize(current, s, i - 1);
          if (!o.name.toLowerCase().includes(treeQuery.toLowerCase()))
            return "";
          depth = Math.min(depth, 6);
          const edge =
            graph && i
              ? `<small class="edge">${esc(list[index.get(s.parentId) ?? 0].name)} →</small>`
              : "";
          return `${edge}<button data-tr="node:${i}" class="${i === focus ? "on" : ""}" style="margin-left:${depth * 12}px;width:calc(100% - ${depth * 12}px)">${glyph(o.type)}<span>${esc(o.name)}<small>${time(o.latencyMs)}</small>${layout === "Timeline" ? `<div class="duration"><div style="margin-left:${Math.max(0, (100 * (o.ts - current.ts)) / total)}%;width:${(100 * o.latencyMs) / total}%"></div></div>` : ""}</span></button>`;
        })
        .join("") || "<small>No matching spans</small>";
    icons();
  }
  function inspector() {
    const r = current,
      s = focus ? r.spans[focus - 1] : r,
      o = normalize(r, s, focus - 1);
    modal.innerHTML = `<div class="bar">${btn("session", "Session", "messages-square")}<strong>${esc(r.id)}</strong><div class="fill"></div>${btn("export", "", "download", false, "Download trace")}${btn("up", "", "arrow-up", false, "Previous observation")}${btn("down", "", "arrow-down", false, "Next observation")}${button("close", "", "x", "square", "Close")}</div>
 <div class="sub">${time(r.latencyMs)} · ${esc(r.userId || "Anonymous")} · ${esc(r.environment || "default")} ${(r.tags || []).map((x) => `<span>${esc(x)}</span>`).join("")}</div>
 <div class="switchView">${btn("Trace", "Trace", null, !messages)}${btn("Messages", "Messages", null, messages)}</div>
 <div class="split"><div class="tree"><div class="segment">${["Tree", "Timeline", "Graph"].map((v) => btn(v, v, null, layout === v)).join("")}</div><input id="nodeSearch" placeholder="Search spans" value="${esc(treeQuery)}"><div id="nodes"></div></div>
 <div class="inspect"><h2>${glyph(o.type)}${esc(o.name)}</h2><small>${stamp(o.ts)} · ${time(o.latencyMs)} · ${esc(o.model)} ${badge(o.status)}</small>
 <div class="tabs">${["Preview", "Metadata", "Log view"].map((v) => btn(v, v, null, tab === v)).join("")}<div class="fill"></div>${btn("raw", raw ? "Raw" : "Formatted", null, raw)}</div>
 ${tab === "Preview" ? (messages ? conversation(s) : ["Input", "Output"].map((k) => `<details open><summary>${k}</summary>${formatted(s[k.toLowerCase()])}</details>`).join("")) : formatted(tab === "Metadata" ? s.metadata : s)}
 <div class="stats">${num(o.tokens)} tokens · $${o.cost.toFixed(5)}<br>Session · ${esc(r.sessionId || "—")}</div></div></div>`;
    $('[data-tr="session"]').disabled = !r.sessionId;
    $('[data-tr="up"]').disabled = position <= 0;
    $('[data-tr="down"]').disabled =
      position < 0 || position >= active.length - 1;
    tree();
  }
  async function open(r, i = -1, pos = -1) {
    const rev = ++generation;
    const result = p.id ? await api("detail", { id: r.id }) : r;
    if (rev !== generation) return;
    current = {
      ...result,
      spans: (result.spans || []).filter((s) => s && typeof s === "object"),
    };
    messages = false;
    position = pos;
    focus = i < current.spans.length ? i + 1 : 0;
    treeQuery = "";
    tab = "Preview";
    raw = false;
    layout = "Tree";
    document.body.append($("#toast"));
    modal.className = "drawer";
    inspector();
    if (!modal.open) modal.showModal();
  }
  let position = -1;
  function save(data) {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "spanmint.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  document.addEventListener("click", async (e) => {
    const el = e.target.closest("[data-tr]");
    if (!el) return;
    const [a, k] = el.dataset.tr.split(":");
    switch (a) {
      case "refresh":
        await load(true);
        return toast("Updated just now");
      case "filter":
        collapsed = !collapsed;
        break;
      case "errors":
      case "slow":
      case "cost":
        quick = quick === a ? "" : a;
        offset = 0;
        break;
      case "chart":
      case "table":
        chart = a === "chart";
        break;
      case "columns":
        return show(
          "Columns",
          Object.entries(columns)
            .map(
              ([key, v]) =>
                `<label class="columnChoice"><input type="checkbox" data-col="${key}" ${hidden.has(key) ? "" : "checked"}>${v}</label>`,
            )
            .join(""),
        );
      case "download":
        return save(matched.map(({ r, ...summary }) => summary));
      case "reset":
        picked = {};
        texts = {};
        modes = {};
        quick = query = find = selectedSession = "";
        $("#traceQuery").value = "";
        offset = 0;
        break;
      case "expand":
        if (expanded.has(k)) expanded.delete(k);
        else expanded.add(k);
        break;
      case "clear":
      case "text":
      case "select":
        delete picked[k];
        delete texts[k];
        modes[k] = a === "text";
        offset = 0;
        break;
      case "sort":
        descending = !descending;
        offset = 0;
        break;
      case "prev":
      case "next":
        offset += a === "next" ? size : -size;
        $("#observations .scroll").scrollTop = 0;
        return grid();
      case "open":
        active = matched;
        return open(active[k].r, active[k].i, +k);
      case "up":
      case "down": {
        const next = position + (a === "down" ? 1 : -1);
        if (active[next]) return open(active[next].r, active[next].i, next);
        return;
      }
      case "export":
        return save(current);
      case "session":
        return navigate("Tracing", current.sessionId);
      case "node":
        focus = +k;
        return inspector();
      case "Messages":
      case "Trace":
        messages = a === "Messages";
        tab = "Preview";
        return inspector();
      case "Graph":
      case "Tree":
      case "Timeline":
        layout = a;
        return inspector();
      case "Preview":
      case "Metadata":
      case "Log view":
        tab = a;
        return inspector();
      case "raw":
        raw = !raw;
        return inspector();
    }
    draw();
  });
  document.addEventListener("change", (e) => {
    const { id, value, dataset, checked } = e.target;
    if (id === "auto") {
      interval = Number(value);
      localStorage.traceRefresh = interval;
      schedule();
    }
    if (id === "perPage") {
      size = Number(value);
      offset = 0;
      grid();
    }
    if (dataset.col) {
      if (!checked && hidden.size === Object.keys(columns).length - 1) {
        e.target.checked = true;
        return;
      }
      if (checked) hidden.delete(dataset.col);
      else hidden.add(dataset.col);
      tools();
      grid();
    }
    const k = dataset.pick;
    if (k) {
      if (!picked[k])
        picked[k] = new Set(
          k === "root"
            ? []
            : items.flatMap((o) => values(o, k)).filter(Boolean),
        );
      if (checked) picked[k].add(value);
      else picked[k].delete(value);
      if (
        k !== "root" &&
        checked &&
        items.every((o) => values(o, k).every((v) => !v || picked[k].has(v)))
      )
        delete picked[k];
      if (k === "root" && !picked[k].size) delete picked[k];
      offset = 0;
      draw();
    }
  });
  document.addEventListener("input", (e) => {
    const { id, value, dataset } = e.target;
    if (id === "nodeSearch") {
      treeQuery = value;
      tree();
      return;
    }
    if (id === "findFilter") {
      find = value;
      document
        .querySelectorAll(".facet")
        .forEach(
          (f) => (f.hidden = !f.dataset.name.includes(find.toLowerCase())),
        );
      return;
    }
    if (id === "traceQuery") query = value;
    else if (dataset.text) texts[dataset.text] = value;
    else return;
    offset = 0;
    grid();
  });
  return { mount, reset, open, refresh };
})();
