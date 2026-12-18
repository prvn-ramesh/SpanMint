const explorer = (() => {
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
    serverMeta = null,
    querySeq = 0,
    filterName = "",
    filterType = "",
    filterTraceName = "",
    expandedRows = new Set(),
    selectedTraces = new Set(),
    query = "",
    size = 50,
    descending = true,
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
    querySeq++;
    serverMeta = null;
    filterName = filterType = filterTraceName = "";
    expandedRows = new Set();
    selectedTraces = new Set();
    query = quick = "";
    items = [];
    matched = [];
    active = [];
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
 ${rangePicker()}
 <div class="auto">${btn("refresh", "", "refresh-cw", false, "Refresh now")}<select id="auto" aria-label="Auto-refresh" title="Auto-refresh">${options(intervals, interval, (x) => (!x ? "Off" : x < 60 ? x + "s" : x / 60 + "m"))}</select></div></div>
 <div id="traceStats" class="traceStats"></div>
 <div class="searchRow">
  <label class="query">${icon("search")}<input id="traceQuery" value="${esc(query)}" placeholder="Search observations — e.g. level:ERROR, -env:staging, latency:>2" /></label>
  <div class="filterSelects">
   <select id="filterName" aria-label="Filter by Name"></select>
   <select id="filterType" aria-label="Filter by Type"></select>
   <select id="filterTraceName" aria-label="Filter by Trace Name"></select>
  </div>
 </div>
 <div id="tools"></div><div id="workbench"><div id="observations"></div></div>`;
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
    if (p.id) return draw();
    items = rows.map((r) => ({
      ...normalize(r, r, -1),
      spans: (r.spans || [])
        .filter((s) => s && typeof s === "object")
        .map((s, i) => normalize(r, s, i)),
    }));
    items.sort((a, b) => b.ts - a.ts);
    draw();
  }
  function tools() {
    const hasFilters = Boolean(
      query ||
      quick ||
      filterName ||
      filterType ||
      filterTraceName ||
      selectedSession,
    );
    const canDelete = !p.id || admin();
    $("#tools").innerHTML =
      `${btn("errors", "Errors", "circle-alert", quick === "errors")}${btn("slow", "Slow", "timer", quick === "slow", "Latency over 2 seconds")}${btn("cost", "Cost", "dollar-sign", quick === "cost", "Cost over $0.01")}
 ${selectedSession ? button("clear", "Clear session filter", "x") : ""}
 ${hasFilters ? btn("reset", "Clear filters", "rotate-ccw") : ""}
 ${canDelete && selectedTraces.size ? btn("deleteSelected", "Delete selected (" + selectedTraces.size + ")", "trash-2") : ""}
 ${canDelete ? btn("resetProject", "Reset project", "trash-2") : ""}
 <div class="fill"></div>${p.id && p.role !== "Viewer" ? button("add", "Add trace", "plus", "outline") : ""}
 ${btn("columns", "Columns " + (Object.keys(columns).length - hidden.size) + "/" + Object.keys(columns).length, "columns-3")}${btn("download", "", "download", false, "Download filtered JSON")}`;
  }
  function uniqueValues(key) {
    const set = new Set();
    for (const o of items) {
      if (o[key]) set.add(o[key]);
      for (const s of o.spans) if (s[key]) set.add(s[key]);
    }
    return [...set].sort();
  }
  function renderFilters() {
    const defs = [
      ["filterName", "All names", filterName, "name", "names"],
      ["filterType", "All types", filterType, "type", "types"],
      ["filterTraceName", "All trace names", filterTraceName, "traceName", "traceNames"],
    ];
    for (const [id, label, val, key, optKey] of defs) {
      const el = document.getElementById(id);
      if (!el) continue;
      const vals = p.id ? serverMeta?.[optKey] || [] : uniqueValues(key);
      el.innerHTML =
        `<option value="">${label}</option>` +
        vals
          .map(
            (v) =>
              `<option value="${esc(v)}" ${v === val ? "selected" : ""}>${esc(v)}</option>`,
          )
          .join("");
    }
  }
  function predicate() {
    const terms = query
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
    const matchesNode = (o) =>
      (!filterName || o.name === filterName) &&
      (!filterType || o.type === filterType) &&
      (!filterTraceName || o.traceName === filterTraceName) &&
      (!quick ||
        (quick === "slow"
          ? o.latencyMs > 2000
          : quick === "cost"
            ? o.cost > 0.01
            : o.status === "error")) &&
      terms.every((fn) => fn(o));
    return (o) =>
      (!selectedSession || o.sessionId === selectedSession) &&
      (matchesNode(o) || o.spans.some(matchesNode));
  }
  function cell(o, k) {
    const v = o[k];
    if (k === "type") return glyph(v);
    if (k === "ts") return stamp(v);
    if (k === "status") return badge(v);
    if (k === "cost") return "$" + v.toFixed(4);
    if (k === "latencyMs") return time(v);
    if (k === "model" && v) {
      const addCost =
        o.cost === 0 && p.id && admin()
          ? `<button class="addPriceBtn" data-tr="priceModel:${esc(v)}" title="Add cost for this model">+ cost</button>`
          : "";
      return `<span class="modelCell"><span>${esc(v)}</span>${addCost}</span>`;
    }
    return esc(Array.isArray(v) ? v.join(", ") : v) || "—";
  }
  function rowHtml(o, cols, idx, isChild = false, canDelete = false) {
    const action = isChild ? `openSpan:${idx}:${o.i}` : `open:${idx}`;
    const selCell = canDelete
      ? `<td>${isChild ? "" : `<input type="checkbox" data-sel-trace="${esc(o.id)}" ${selectedTraces.has(o.id) ? "checked" : ""} aria-label="Select trace">`}</td>`
      : "";
    return `<tr tabindex="0" class="${isChild ? "childRow" : ""}" data-tr="${action}">${selCell}${cols
      .map((k) => {
        if (k === "name") {
          const toggle =
            !isChild && o.spans.length
              ? `<button class="expandBtn" data-tr="toggle:${esc(o.id)}" title="${expandedRows.has(o.id) ? "Hide" : "Show"} ${o.spans.length} child observations" aria-label="Toggle child observations">${icon(expandedRows.has(o.id) ? "chevron-down" : "chevron-right")}<span class="spanCount">${o.spans.length}</span></button>`
              : `<span class="${isChild ? "childIndent" : "leafIndent"}"></span>`;
          return `<td class="c-name"><div class="nameCell">${toggle}<span>${esc(o.name)}</span></div></td>`;
        }
        return `<td class="c-${k}">${cell(o, k)}</td>`;
      })
      .join("")}</tr>`;
  }
  function renderStats() {
    const total = p.id ? serverMeta?.matchedTotal || 0 : matched.length;
    const ok = p.id
      ? serverMeta?.successCount || 0
      : matched.filter((o) => o.status !== "error").length;
    const rate = total ? ((100 * ok) / total).toFixed(1) + "%" : "—";
    const p95 = total
      ? time(
          p.id
            ? serverMeta.p95LatencyMs
            : matched.map((o) => o.latencyMs).sort((a, b) => a - b)[
                Math.floor(0.95 * (total - 1))
              ],
        )
      : "—";
    const totalCost = p.id ? serverMeta?.totalCost || 0 : sum(matched, "cost");
    $("#traceStats").innerHTML = [
      ["Total traces", num(total)],
      ["Success rate", rate],
      ["P95 latency", p95],
      ["Total cost", money(totalCost)],
    ]
      .map(
        ([label, val]) =>
          `<div class="statCard"><small>${label}</small><b>${val}</b></div>`,
      )
      .join("");
  }
  function renderGrid() {
    const total = p.id ? serverMeta?.matchedTotal || 0 : matched.length;
    if (offset >= total && total > 0) offset = 0;
    const slice = p.id ? matched : matched.slice(offset, offset + size);
    const cols = Object.keys(columns).filter((k) => !hidden.has(k)),
      view = $("#observations"),
      scroller = $("#observations .scroll");
    const x = scroller?.scrollLeft || 0,
      y = scroller?.scrollTop || 0;
    const canDelete = !p.id || admin();
    const body = slice
      .map((o, i) => {
        const idx = p.id ? i : offset + i;
        let html = rowHtml(o, cols, idx, false, canDelete);
        if (expandedRows.has(o.id) && o.spans.length)
          html += o.spans.map((s) => rowHtml(s, cols, idx, true, canDelete)).join("");
        return html;
      })
      .join("");
    const selHead = canDelete
      ? `<th><input type="checkbox" id="selectAllTraces" ${slice.length && slice.every((o) => selectedTraces.has(o.id)) ? "checked" : ""} aria-label="Select all traces"></th>`
      : "";
    view.innerHTML = `<div class="scroll"><table><thead><tr>${selHead}${cols.map((k) => `<th>${k === "ts" ? btn("sort", "Start Time", descending ? "arrow-down" : "arrow-up") : columns[k]}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>${!total ? '<div class="empty">No matching observations</div>' : ""}</div>
 <div class="pager">Total ${num(total)}<div class="fill"></div>Rows per page <select id="perPage">${options([25, 50, 100], size)}</select> Page ${1 + Math.floor(offset / size)} ${btn("prev", "", "chevron-left", false, "Previous page")}${btn("next", "", "chevron-right", false, "Next page")}</div>`;
    $("#observations .scroll").scrollTo(x, y);
    $('[data-tr="prev"]').disabled = !offset;
    $('[data-tr="next"]').disabled = offset + size >= total;
    icons();
  }
  async function grid() {
    if (!p.id) {
      matched = items.filter(predicate());
      if (!descending) matched.reverse();
      renderStats();
      return renderGrid();
    }
    const seq = ++querySeq;
    const res = await api("query", {
      windowMs: windowMs(),
      query,
      name: filterName,
      type: filterType,
      traceName: filterTraceName,
      quick,
      sessionId: selectedSession,
      offset,
      limit: size,
      descending,
    });
    if (seq !== querySeq || page !== "Tracing") return;
    serverMeta = res;
    matched = res.traces.map((r) => ({
      ...normalize(r, r, -1),
      spans: (r.spans || [])
        .filter((s) => s && typeof s === "object")
        .map((s, i) => normalize(r, s, i)),
    }));
    renderFilters();
    renderStats();
    renderGrid();
  }
  function draw() {
    const el = document.activeElement,
      id = el?.id,
      pos = el?.selectionStart;
    tools();
    renderFilters();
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
    if (e.target.closest('input[type="checkbox"]')) return;
    const el = e.target.closest("[data-tr]");
    if (!el) return;
    const [a, k] = el.dataset.tr.split(":");
    switch (a) {
      case "refresh":
        await load(true);
        return toast("Updated just now");
      case "deleteSelected":
        if (!selectedTraces.size) return;
        return confirmAction(
          "Delete selected traces?",
          `This will permanently delete ${selectedTraces.size} selected trace(s) and their child observations. This cannot be undone.`,
          "Delete traces",
          async () => {
            if (p.id) await api("traces/delete", { ids: [...selectedTraces] });
            else {
              rows = rows.filter((r) => !selectedTraces.has(r.id));
              items = items.filter((o) => !selectedTraces.has(o.id));
            }
            selectedTraces.clear();
            toast("Deleted selected traces");
            draw();
          },
        );
      case "resetProject":
        return confirmAction(
          "Reset project?",
          "Warning: this will permanently delete ALL traces, spans, and sessions in this project. This action cannot be undone.",
          "Delete all data",
          async () => {
            if (p.id) await api("traces/delete", { all: true });
            else {
              rows = [];
              items = [];
            }
            selectedTraces.clear();
            toast("Project reset");
            draw();
          },
        );
      case "errors":
      case "slow":
      case "cost":
        quick = quick === a ? "" : a;
        offset = 0;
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
        filterName = filterType = filterTraceName = "";
        quick = query = selectedSession = "";
        $("#traceQuery").value = "";
        offset = 0;
        break;
      case "toggle": {
        const traceId = el.dataset.tr.slice(7);
        if (expandedRows.has(traceId)) expandedRows.delete(traceId);
        else expandedRows.add(traceId);
        return renderGrid();
      }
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
      case "priceModel": {
        const modelName = el.dataset.tr.slice(11);
        modelsState = await api("models");
        return openModelModal(modelName);
      }
      case "openSpan": {
        const [, idx, spanIdx] = el.dataset.tr.split(":");
        active = matched;
        return open(active[idx].r, +spanIdx, +idx);
      }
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
    if (id === "selectAllTraces") {
      document
        .querySelectorAll("[data-sel-trace]")
        .forEach((cb) =>
          checked
            ? selectedTraces.add(cb.dataset.selTrace)
            : selectedTraces.delete(cb.dataset.selTrace),
        );
      tools();
      renderGrid();
    }
    if (dataset.selTrace) {
      if (checked) selectedTraces.add(dataset.selTrace);
      else selectedTraces.delete(dataset.selTrace);
      tools();
      renderGrid();
    }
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
    if (id === "filterName") {
      filterName = value;
      offset = 0;
      draw();
    }
    if (id === "filterType") {
      filterType = value;
      offset = 0;
      draw();
    }
    if (id === "filterTraceName") {
      filterTraceName = value;
      offset = 0;
      draw();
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
  });
  document.addEventListener("input", (e) => {
    const { id, value } = e.target;
    if (id === "nodeSearch") {
      treeQuery = value;
      tree();
      return;
    }
    if (id === "traceQuery") query = value;
    else return;
    offset = 0;
    tools();
    grid();
  });
  return { mount, reset, open, refresh };
})();
