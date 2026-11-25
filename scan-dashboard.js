/*
 * Platinumlist Scan Dashboard – content script
 * Runs on …/event-tickets/<id>/<slug>/edit_usage-status
 * Re-downloads the page every 10 s (with your logged-in session),
 * reads the two "usage-status-table" grids and renders a live dashboard.
 */
(() => {
  if (!/\/edit_usage-status/.test(location.pathname)) {
    alert("Open your event's Scanning page on Platinumlist first, then tap this bookmark again.");
    return;
  }
  if (window.__plScanDash) { window.__plScanDash(true); return; }

  const REFRESH_MS = 10000;
  const HISTORY_MAX = 720; // 2 hours of 10-second samples
  const eventKey = (location.pathname.match(/event-tickets\/(\d+)/) || [])[1] || "x";
  const LS_OPEN = "plScanDash:open";
  const SS_HIST = "plScanDash:hist:" + eventKey;

  // ---------------------------------------------------------------- parsing
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
  const num = (s) => {
    const m = String(s).replace(/,/g, "").match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : null;
  };

  function parse(doc) {
    const tables = [...doc.querySelectorAll("table")];
    const out = { categories: [], totals: null, users: [], userTotals: null };

    // --- Ticket categories table (header has "Sold")
    const catTable = tables.find((t) =>
      [...t.querySelectorAll("th")].some((th) => /^sold$/i.test(txt(th)))
    );
    if (catTable) {
      let idx = null;
      let group = null;
      for (const row of catTable.rows) {
        const cells = [...row.cells];
        const ths = cells.filter((c) => c.tagName === "TH");
        if (ths.length > 2) {
          const h = cells.map((c) => txt(c).toLowerCase());
          idx = {
            sold: h.findIndex((x) => x === "sold"),
            scanIn: h.findIndex((x) => x === "scan in"),
            scanOut: h.findIndex((x) => x === "scan out"),
            used: h.findIndex((x) => x === "used"),
          };
          continue;
        }
        if (!idx) continue; // rows above the header ("TICKETS", "VALUED")
        if (cells.length === 1 || (cells[0] && cells[0].colSpan > 3)) {
          group = txt(cells[0]);
          continue;
        }
        const get = (k) => (idx[k] >= 0 && cells[idx[k]] ? num(txt(cells[idx[k]])) : null);
        const name = txt(cells[0]);
        const rec = {
          name: name || group || "",
          group,
          sold: get("sold") ?? 0,
          scanIn: get("scanIn") ?? 0,
          scanOut: get("scanOut") ?? 0,
          used: get("used") ?? 0,
        };
        if (row.classList.contains("total") || !name) {
          out.totals = rec;
        } else {
          out.categories.push(rec);
        }
      }
    }

    // --- Scanner users table (header has "Validated")
    const userTable = tables.find((t) =>
      [...t.querySelectorAll("th")].some((th) => /validated/i.test(txt(th)))
    );
    if (userTable) {
      let vi = -1, ri = -1;
      for (const row of userTable.rows) {
        const cells = [...row.cells];
        if (cells.some((c) => c.tagName === "TH")) {
          const h = cells.map((c) => txt(c).toLowerCase());
          vi = h.findIndex((x) => x.includes("validated"));
          ri = h.findIndex((x) => x.includes("reactivated"));
          continue;
        }
        if (vi < 0) continue;
        const nums = cells.map((c) => num(txt(c)));
        const validated = cells[vi] ? num(txt(cells[vi])) : null;
        const reactivated = ri >= 0 && cells[ri] ? num(txt(cells[ri])) : 0;
        const first = txt(cells[0]);
        const name = first.split(" / ")[0].trim();
        const rec = { name, validated: validated ?? 0, reactivated: reactivated ?? 0 };
        if (row.classList.contains("total") || !first) out.userTotals = rec;
        else if (nums.some((n) => n !== null)) out.users.push(rec);
      }
    }

    // Fallback totals if the page has no total rows
    if (!out.totals && out.categories.length) {
      out.totals = out.categories.reduce(
        (a, c) => ({ sold: a.sold + c.sold, scanIn: a.scanIn + c.scanIn, scanOut: a.scanOut + c.scanOut, used: a.used + c.used }),
        { sold: 0, scanIn: 0, scanOut: 0, used: 0 }
      );
    }
    if (!out.userTotals && out.users.length) {
      out.userTotals = out.users.reduce(
        (a, u) => ({ validated: a.validated + u.validated, reactivated: a.reactivated + u.reactivated }),
        { validated: 0, reactivated: 0 }
      );
    }
    out.ok = out.categories.length > 0 || out.users.length > 0;
    return out;
  }

  function eventName() {
    const slug = (location.pathname.match(/event-tickets\/\d+\/([^/]+)/) || [])[1] || "";
    const fromSlug = slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    const cand = [...document.querySelectorAll("h1, h2, [class*='event-name'], [class*='event-title'], [class*='EventName']")]
      .map(txt)
      .find((t) => t && t.length < 120 && !/scanning|platinumlist/i.test(t));
    return cand || fromSlug || "Event";
  }

  async function load() {
    const ctrl = new AbortController();
    const kill = setTimeout(() => ctrl.abort(), 8000); // never let one slow request block refreshing
    let res;
    try {
      res = await fetch(location.pathname + location.search + (location.search ? "&" : "?") + "_=" + Date.now(), {
        credentials: "include",
        cache: "no-store",
        signal: ctrl.signal,
      });
    } catch (e) {
      throw new Error(e.name === "AbortError" ? "the server took too long to answer" : "network error");
    } finally {
      clearTimeout(kill);
    }
    if (!res.ok) throw new Error("HTTP " + res.status);
    if (/\/(auth|login)/i.test(res.url)) throw new Error("Session expired – please log in again");
    const html = await res.text();
    const data = parse(new DOMParser().parseFromString(html, "text/html"));
    if (!data.ok) throw new Error("Could not find the scanning tables on the page");
    return data;
  }

  // ---------------------------------------------------------------- history
  let history = [];
  try { history = JSON.parse(sessionStorage.getItem(SS_HIST) || "[]"); } catch (e) { history = []; }
  function pushHistory(d) {
    const v = d.userTotals ? d.userTotals.validated : d.totals ? d.totals.used : 0;
    history.push({ t: Date.now(), v });
    if (history.length > HISTORY_MAX) history = history.slice(-HISTORY_MAX);
    try { sessionStorage.setItem(SS_HIST, JSON.stringify(history)); } catch (e) {}
  }
  function ratePerMin(windowMin) {
    if (history.length < 2) return null;
    const now = history[history.length - 1];
    const cutoff = now.t - windowMin * 60000;
    let base = history[0];
    for (const h of history) { if (h.t >= cutoff) { base = h; break; } }
    const mins = (now.t - base.t) / 60000;
    if (mins < 0.15) return null;
    return Math.max(0, (now.v - base.v) / mins);
  }

  // ---------------------------------------------------------------- scan times
  // Platinumlist shows totals only, so a scan's time is when a refresh sees the total go up.
  const SS_LOG = "plScanDash:log:" + eventKey;
  const LOG_MAX = 300;
  let scanLog = [];
  try { scanLog = JSON.parse(sessionStorage.getItem(SS_LOG) || "[]"); } catch (e) { scanLog = []; }
  const hms = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  function agoTxt(t) {
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return s + "s ago";
    const m = Math.floor(s / 60);
    if (m < 60) return m + " min ago";
    return Math.floor(m / 60) + " h " + (m % 60) + " min ago";
  }
  function logScans(d, prev, prevOk) {
    if (!prev) return;
    const vOf = (x) => (x.userTotals ? x.userTotals.validated : x.totals ? x.totals.used : 0);
    const cats = d.categories.map((c) => {
      const p = prev.categories.find((x) => x.name === c.name);
      return { name: c.name, n: c.used - (p ? p.used : 0) };
    }).filter((x) => x.n > 0);
    const users = d.users.map((u) => {
      const p = prev.users.find((x) => x.name === u.name);
      return { name: u.name, n: u.validated - (p ? p.validated : 0) };
    }).filter((x) => x.n > 0);
    const n = Math.max(vOf(d) - vOf(prev), cats.reduce((a, c) => a + c.n, 0));
    if (n <= 0) return;
    const now = Date.now();
    scanLog.push({
      t: now,
      from: prevOk && now - prevOk > 30000 ? prevOk : 0, // dashboard was closed or offline: show a time range
      n,
      cats: cats.map((c) => c.name + (cats.length > 1 ? " +" + c.n : "")).join(" \u00b7 "),
      users: users.map((u) => u.name + (users.length > 1 ? " +" + u.n : "")).join(" \u00b7 "),
    });
    if (scanLog.length > LOG_MAX) scanLog = scanLog.slice(-LOG_MAX);
    try { sessionStorage.setItem(SS_LOG, JSON.stringify(scanLog)); } catch (e) {}
  }
  function updScanAgo() {
    const el = $("slAgo");
    if (!el) return;
    const l = scanLog[scanLog.length - 1];
    el.textContent = l ? agoTxt(l.t) : "No new scans since the dashboard opened";
  }
  function renderScanLog() {
    const first = scanLog[0], lastE = scanLog[scanLog.length - 1];
    $("slLast").textContent = lastE ? hms(lastE.t) : "-";
    $("slFirst").textContent = first ? hms(first.t) : "-";
    $("slFirstF").textContent = first ? fmt(scanLog.reduce((a, e) => a + e.n, 0)) + " scans logged since" : "";
    updScanAgo();
    const wrap = $("slList");
    wrap.textContent = "";
    if (!scanLog.length) {
      wrap.innerHTML = '<div class="empty">Waiting for the next scan. Each one appears here with its time.</div>';
      return;
    }
    const tbl = document.createElement("table");
    tbl.innerHTML = '<thead><tr><th>Time</th><th class="n">Scans</th><th>Category</th><th>Scanner</th></tr></thead><tbody></tbody>';
    const tb = tbl.querySelector("tbody");
    for (const e of [...scanLog].reverse()) {
      const tr = document.createElement("tr");
      tr.innerHTML = '<td class="tm"></td><td class="n plus"></td><td class="c"></td><td class="who"></td>';
      tr.querySelector(".tm").textContent = e.from ? hms(e.from) + " to " + hms(e.t) : hms(e.t);
      tr.querySelector(".plus").textContent = "+" + e.n;
      tr.querySelector(".c").textContent = e.cats || "-";
      tr.querySelector(".who").textContent = e.users || "-";
      tb.appendChild(tr);
    }
    wrap.appendChild(tbl);
  }

  // ---------------------------------------------------------------- UI
  const host = document.createElement("div");
  host.id = "pl-scan-dashboard-host";
  host.style.cssText = "all:initial;position:fixed;z-index:2147483647;inset:auto 0 0 auto;";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
<style>
:host { all: initial; }
.viz-root {
  color-scheme: dark;
  --surface-0: #111111;
  --surface-1: #1b1b1b;
  --surface-2: #262626;
  --border: #333333;
  --text-primary: #efefef;
  --text-secondary: #9c9c9c;
  --accent: #338ced;
  --track: #383838;
  --good: #0aac23;
  --warn: #d28e05;
  --bad: #eb6263;
  font: 15px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: var(--text-primary);
}
  .viz-root.light {
    color-scheme: light;
    --surface-0: #f4f4f4;
    --surface-1: #ffffff;
    --surface-2: #f7f7f7;
    --border: #e2e2e2;
    --text-primary: #191919;
    --text-secondary: #666666;
    --accent: #257de0;
    --track: #e8e8e8;
    --good: #008a17;
    --warn: #b77900;
    --bad: #d33435;
  }
* { box-sizing: border-box; }
.fab {
  position: fixed; right: 18px; bottom: 18px;
  display: flex; align-items: center; gap: 8px;
  padding: 12px 18px; border-radius: 999px; border: 0;
  background: var(--accent); color: #fff; font: 600 15px system-ui, sans-serif;
  box-shadow: 0 6px 20px rgba(0,0,0,.3); cursor: pointer;
}
.fab svg { width: 18px; height: 18px; }
.overlay {
  position: fixed; inset: 0; overflow: auto;
  background: var(--surface-0); padding: 20px clamp(12px, 3vw, 32px) 40px;
  -webkit-overflow-scrolling: touch;
}
.overlay[hidden], .fab[hidden] { display: none; }
header {
  display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px;
  margin-bottom: 18px;
}
.title { flex: 1 1 260px; min-width: 0; }
.title h1 { margin: 0; font-size: clamp(20px, 2.6vw, 28px); font-weight: 650; line-height: 1.2; }
.title .sub { color: var(--text-secondary); font-size: 13px; margin-top: 4px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.live { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: var(--good); }
.live i { width: 8px; height: 8px; border-radius: 50%; background: currentColor; animation: pulse 2s infinite; }
.live.paused { color: var(--text-secondary); } .live.paused i { animation: none; }
.live.err { color: var(--bad); } .live.err i { animation: none; }
@keyframes pulse { 0%,100% { opacity: 1 } 50% { opacity: .3 } }
.controls { display: flex; gap: 8px; align-items: center; }
.btn {
  border: 1px solid var(--border); background: var(--surface-1); color: var(--text-primary);
  border-radius: 10px; padding: 9px 14px; font: 600 14px system-ui, sans-serif; cursor: pointer;
  display: inline-flex; align-items: center; gap: 6px; min-height: 40px;
}
.btn:active { transform: translateY(1px); }
.ring { width: 40px; height: 40px; position: relative; }
.ring svg { transform: rotate(-90deg); }
.ring span { position: absolute; inset: 0; display: grid; place-items: center; font-size: 12px; font-weight: 650; color: var(--text-secondary); font-variant-numeric: tabular-nums; }

.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 18px; }
.card { background: var(--surface-1); border: 1px solid var(--border); border-radius: 14px; padding: 16px 18px; }
.kpi .label { color: var(--text-secondary); font-size: 13px; font-weight: 600; letter-spacing: .02em; }
.kpi .value { font-size: clamp(30px, 4vw, 42px); font-weight: 700; line-height: 1.1; margin-top: 6px; font-variant-numeric: tabular-nums; }
.kpi .value small { font-size: 16px; color: var(--text-secondary); font-weight: 600; }
.kpi .foot { color: var(--text-secondary); font-size: 13px; margin-top: 6px; min-height: 18px; }
.delta { display: inline-block; margin-left: 8px; font-size: 14px; font-weight: 700; color: var(--good); opacity: 0; transition: opacity .3s; vertical-align: middle; }
.delta.show { opacity: 1; }
.kpi.hero { border-color: var(--accent); }

h2 { font-size: 16px; font-weight: 650; margin: 0 0 12px; }
h2 .muted { color: var(--text-secondary); font-weight: 500; font-size: 13px; margin-left: 6px; }
.grid2 { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 12px; margin-bottom: 12px; }
@media (max-width: 860px) { .grid2 { grid-template-columns: 1fr; } }

.cats { display: grid; gap: 14px; }
.cat .row1 { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
.cat .name { font-weight: 650; font-size: 16px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cat .group { color: var(--text-secondary); font-size: 12px; }
.cat .nums { font-variant-numeric: tabular-nums; font-size: 18px; font-weight: 700; white-space: nowrap; }
.cat .nums small { color: var(--text-secondary); font-weight: 600; font-size: 14px; }
.bar { height: 12px; background: var(--track); border-radius: 6px; margin: 8px 0 6px; overflow: hidden; }
.bar > div { height: 100%; background: var(--accent); border-radius: 6px; transition: width .6s ease; min-width: 0; }
.cat .meta { display: flex; flex-wrap: wrap; gap: 4px 16px; color: var(--text-secondary); font-size: 13px; font-variant-numeric: tabular-nums; }
.cat .meta b { color: var(--text-primary); font-weight: 650; }

table { width: 100%; border-collapse: collapse; font: inherit; color: var(--text-primary); font-variant-numeric: tabular-nums; }
th { text-align: left; color: var(--text-secondary); font-size: 12px; font-weight: 600; padding: 0 8px 8px 0; border-bottom: 1px solid var(--border); }
td { padding: 10px 8px 10px 0; border-bottom: 1px solid var(--border); vertical-align: middle; }
tr:last-child td { border-bottom: 0; }
td.n, th.n { text-align: right; }
td.n { font-weight: 650; }
.share { height: 6px; background: var(--track); border-radius: 3px; margin-top: 6px; overflow: hidden; }
.share > div { height: 100%; background: var(--accent); border-radius: 3px; transition: width .6s; }
tfoot td { font-weight: 700; border-top: 1px solid var(--border); border-bottom: 0; }

.chart { position: relative; }
.chart svg { display: block; width: 100%; height: 200px; overflow: visible; }
.chart .axis { fill: var(--text-secondary); font-size: 11px; }
.chart .grid { stroke: var(--border); stroke-width: 1; }
.chart .line { fill: none; stroke: var(--accent); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.chart .area { fill: var(--accent); opacity: .12; }
.chart .cross { stroke: var(--text-secondary); stroke-width: 1; stroke-dasharray: 3 3; }
.chart .dot { fill: var(--accent); stroke: var(--surface-1); stroke-width: 2; }
.tip { position: absolute; pointer-events: none; background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px; font-size: 12px; white-space: nowrap; box-shadow: 0 4px 12px rgba(0,0,0,.2); }
.tip b { font-size: 14px; }
.empty { color: var(--text-secondary); font-size: 14px; padding: 30px 0; text-align: center; }
.error { background: color-mix(in srgb, var(--bad) 15%, transparent); color: var(--text-primary); border: 1px solid var(--bad); border-radius: 10px; padding: 10px 14px; margin-bottom: 14px; font-size: 14px; }
.error[hidden] { display: none; }
.footer { color: var(--text-secondary); font-size: 12px; margin-top: 16px; text-align: center; }
.scanlog { margin-bottom: 12px; }
.scanlog .top { display: flex; flex-wrap: wrap; gap: 8px 32px; margin-bottom: 14px; }
.scanlog .lbl { color: var(--text-secondary); font-size: 12px; font-weight: 600; letter-spacing: .02em; }
.scanlog .big { font-size: clamp(24px, 3vw, 32px); font-weight: 700; line-height: 1.15; font-variant-numeric: tabular-nums; }
.scanlog .ago { color: var(--text-secondary); font-size: 13px; }
.scanlog .list { max-height: 280px; overflow: auto; }
.scanlog td.tm { white-space: nowrap; font-weight: 650; font-variant-numeric: tabular-nums; }
.scanlog td.plus { color: var(--good); font-weight: 700; white-space: nowrap; }
.scanlog td.who { color: var(--text-secondary); }
</style>
<div class="viz-root" id="vr">
  <button class="fab" id="fab" hidden>
    <svg viewBox="0 0 24 24" fill="currentColor"><rect x="3" y="12" width="4" height="9" rx="1.5"/><rect x="10" y="7" width="4" height="14" rx="1.5"/><rect x="17" y="3" width="4" height="18" rx="1.5"/></svg>
    Scan dashboard
  </button>
  <div class="overlay" id="ov" hidden>
    <header>
      <div class="title">
        <h1 id="ev"></h1>
        <div class="sub">
          <span class="live" id="live"><i></i><span id="liveTxt">Live</span></span>
          <span>·</span><span id="upd">Loading…</span>
        </div>
      </div>
      <div class="controls">
        <div class="ring" title="Next refresh">
          <svg width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" fill="none" stroke="var(--track)" stroke-width="4"/><circle id="ringArc" cx="20" cy="20" r="16" fill="none" stroke="var(--accent)" stroke-width="4" stroke-linecap="round" stroke-dasharray="100.5" stroke-dashoffset="0"/></svg>
          <span id="cd">10</span>
        </div>
        <button class="btn" id="pause">Pause</button>
        <button class="btn" id="now">Refresh</button>
        <button class="btn" id="theme" title="Light / dark">Theme</button>
        <button class="btn" id="close" title="Close dashboard">✕</button>
      </div>
    </header>

    <div class="error" id="err" hidden></div>

    <section class="kpis">
      <div class="card kpi hero"><div class="label">Validated scans</div><div class="value"><span id="kVal">–</span><span class="delta" id="dVal"></span></div><div class="foot" id="kValF"></div></div>
      <div class="card kpi"><div class="label">Tickets sold</div><div class="value" id="kSold">–</div><div class="foot" id="kSoldF"></div></div>
      <div class="card kpi"><div class="label">Attendance</div><div class="value" id="kPct">–</div><div class="foot" id="kPctF"></div></div>
      <div class="card kpi"><div class="label">Yet to arrive</div><div class="value" id="kLeft">–</div><div class="foot" id="kLeftF"></div></div>
      <div class="card kpi"><div class="label">Scan rate</div><div class="value"><span id="kRate">–</span> <small>/ min</small></div><div class="foot" id="kRateF">avg over last 5 min</div></div>
    </section>

    <div class="grid2">
      <section class="card">
        <h2>By ticket category <span class="muted">checked in / sold</span></h2>
        <div class="cats" id="cats"></div>
      </section>
      <section class="card">
        <h2>By scanner <span class="muted">Validated column</span></h2>
        <div id="users"></div>
      </section>
    </div>

    <section class="card scanlog">
      <h2>Scan times <span class="muted">each new scan, detected within 10 s</span></h2>
      <div class="top">
        <div><div class="lbl">Last scan</div><div class="big" id="slLast">-</div><div class="ago" id="slAgo"></div></div>
        <div><div class="lbl">First scan logged</div><div class="big" id="slFirst">-</div><div class="ago" id="slFirstF"></div></div>
      </div>
      <div class="list" id="slList"></div>
    </section>

    <section class="card">
      <h2>Validated scans over time <span class="muted">since this dashboard opened</span></h2>
      <div class="chart" id="chart"></div>
    </section>

    <div class="footer">Reads this Scanning page every 10 seconds using your logged-in session. Data stays in your browser. Reloading the page closes the dashboard – tap the bookmark again.</div>
  </div>
</div>`;
  document.documentElement.appendChild(host);

  const $ = (id) => root.getElementById(id);
  const fmt = (n) => (n == null ? "–" : Number(n).toLocaleString());
  const pct = (a, b) => (b ? (a / b) * 100 : 0);

  // ---- theme
  const vr = $("vr");
  const savedTheme = localStorage.getItem("plScanDash:theme");
  if (savedTheme === "light") vr.classList.add("light");
  $("theme").onclick = () => {
    vr.classList.toggle("light");
    localStorage.setItem("plScanDash:theme", vr.classList.contains("light") ? "light" : "dark");
  };

  // ---- state
  let last = null;
  let paused = false;
  let nextAt = 0;
  let lastOk = 0;
  let heart = null;
  let open = false;
  let wake = null;

  function setOpen(v) {
    open = v;
    $("ov").hidden = !v;
    $("fab").hidden = v;
    host.style.inset = v ? "0" : "auto 0 0 auto";
    document.documentElement.style.overflow = v ? "hidden" : "";
    try { localStorage.setItem(LS_OPEN, v ? "1" : "0"); } catch (e) {}
    if (v) { startHeart(); refresh(); keepAwake(); } else { stopTimers(); releaseWake(); }
  }
  $("fab").onclick = () => setOpen(true);
  $("close").onclick = () => setOpen(false);
  $("now").onclick = () => refresh();
  $("pause").onclick = () => {
    paused = !paused;
    $("pause").textContent = paused ? "Resume" : "Pause";
    $("live").classList.toggle("paused", paused);
    $("liveTxt").textContent = paused ? "Paused" : "Live";
    if (!paused) refresh();
  };
  window.__plScanDash = setOpen;

  function stopTimers() { clearInterval(heart); heart = null; }
  // One heartbeat drives everything: if the browser pauses the page (screen dim,
  // background tab) it simply catches up on the next beat instead of stalling.
  function startHeart() {
    stopTimers();
    const arc = $("ringArc");
    const C = 100.5;
    heart = setInterval(() => {
      if (!open) return;
      const now = Date.now();
      if (!paused && !busy && now >= nextAt) refresh();
      const left = paused ? REFRESH_MS : Math.max(0, nextAt - now);
      $("cd").textContent = paused ? "II" : Math.ceil(left / 1000);
      arc.setAttribute("stroke-dashoffset", String(C * (1 - left / REFRESH_MS)));
      updScanAgo();
      if (lastOk) {
        const ago = Math.round((now - lastOk) / 1000);
        $("upd").textContent = "Updated " + new Date(lastOk).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) + " (" + ago + "s ago)";
      }
    }, 500);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && open) { nextAt = 0; keepAwake(); }
  });
  window.addEventListener("online", () => { nextAt = 0; });
  async function keepAwake() {
    try { if (navigator.wakeLock && !wake) { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", () => { wake = null; }); } } catch (e) {}
  }
  function releaseWake() { try { wake && wake.release(); } catch (e) {} wake = null; }

  let busy = false;
  async function refresh() {
    if (busy) return;
    busy = true;
    nextAt = Date.now() + REFRESH_MS;
    try {
      const d = await load();
      pushHistory(d);
      render(d);
      $("err").hidden = true;
      $("live").classList.remove("err");
      $("liveTxt").textContent = paused ? "Paused" : "Live";
      lastOk = Date.now();
      $("upd").textContent = "Updated " + new Date(lastOk).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) + " (0s ago)";
    } catch (e) {
      $("err").hidden = false;
      $("err").textContent = "Couldn't refresh: " + e.message + ". Showing the last data received; retrying automatically.";
      $("live").classList.add("err");
      $("liveTxt").textContent = "Connection issue";
    } finally {
      busy = false;
      nextAt = Date.now() + REFRESH_MS;
    }
  }

  function flashDelta(el, diff) {
    if (!diff || diff <= 0) return;
    el.textContent = "+" + diff;
    el.classList.add("show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("show"), 6000);
  }

  function render(d) {
    $("ev").textContent = eventName();
    const t = d.totals || { sold: 0, used: 0, scanIn: 0, scanOut: 0 };
    const validated = d.userTotals ? d.userTotals.validated : t.used;
    const reactivated = d.userTotals ? d.userTotals.reactivated : 0;

    // KPIs
    $("kVal").textContent = fmt(validated);
    $("kValF").textContent = reactivated ? fmt(reactivated) + " reactivated" : "Total across all scanners";
    if (last) flashDelta($("dVal"), validated - (last.userTotals ? last.userTotals.validated : last.totals.used));
    $("kSold").textContent = fmt(t.sold);
    $("kSoldF").textContent = d.categories.length + (d.categories.length === 1 ? " category" : " categories");
    const p = pct(t.used, t.sold);
    $("kPct").textContent = p.toFixed(p < 10 && p > 0 ? 1 : 0) + "%";
    $("kPctF").textContent = fmt(t.used) + " of " + fmt(t.sold) + " used";
    $("kLeft").textContent = fmt(Math.max(0, t.sold - t.used));
    $("kLeftF").textContent = t.scanOut ? fmt(t.scanOut) + " scanned out" : "Sold but not yet scanned";
    const r5 = ratePerMin(5);
    const r1 = ratePerMin(1);
    $("kRate").textContent = r5 == null ? "–" : r5 < 10 ? r5.toFixed(1) : Math.round(r5);
    $("kRateF").textContent = r5 == null ? "Measuring… (needs a few refreshes)" : "Last 5 min avg · last 1 min: " + (r1 == null ? "–" : r1.toFixed(1));

    // Categories – sorted by sold, colour is a single hue (same measure on every bar)
    const cats = $("cats");
    cats.textContent = "";
    if (!d.categories.length) {
      cats.innerHTML = '<div class="empty">No ticket categories found.</div>';
    }
    for (const c of [...d.categories].sort((a, b) => b.sold - a.sold)) {
      const cp = pct(c.used, c.sold);
      const el = document.createElement("div");
      el.className = "cat";
      el.innerHTML = `
        <div class="row1">
          <div style="min-width:0"><div class="name"></div><div class="group"></div></div>
          <div class="nums"><span class="u"></span> <small>/ <span class="s"></span></small></div>
        </div>
        <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div></div></div>
        <div class="meta">
          <span><b class="p"></b> checked in</span>
          <span><b class="l"></b> to arrive</span>
          <span>Scan in <b class="si"></b></span>
          <span>Scan out <b class="so"></b></span>
        </div>`;
      el.querySelector(".name").textContent = c.name;
      el.querySelector(".group").textContent = c.group && c.group !== c.name ? c.group : "";
      el.querySelector(".u").textContent = fmt(c.used);
      el.querySelector(".s").textContent = fmt(c.sold);
      el.querySelector(".bar").setAttribute("aria-valuenow", cp.toFixed(0));
      el.querySelector(".bar > div").style.width = Math.min(100, cp) + "%";
      el.querySelector(".p").textContent = cp.toFixed(0) + "%";
      el.querySelector(".l").textContent = fmt(Math.max(0, c.sold - c.used));
      el.querySelector(".si").textContent = fmt(c.scanIn);
      el.querySelector(".so").textContent = fmt(c.scanOut);
      const prev = last && last.categories.find((x) => x.name === c.name);
      if (prev && c.used > prev.used) {
        const dl = document.createElement("span");
        dl.className = "delta show";
        dl.textContent = "+" + (c.used - prev.used);
        el.querySelector(".nums").appendChild(dl);
      }
      cats.appendChild(el);
    }

    // Users (Validated column)
    const uWrap = $("users");
    uWrap.textContent = "";
    if (!d.users.length) {
      uWrap.innerHTML = '<div class="empty">No scanner activity yet.</div>';
    } else {
      const max = Math.max(1, ...d.users.map((u) => u.validated));
      const tbl = document.createElement("table");
      tbl.innerHTML = '<thead><tr><th>Scanner</th><th class="n">Validated</th><th class="n">Reactivated</th></tr></thead><tbody></tbody><tfoot><tr><td>Total</td><td class="n"></td><td class="n"></td></tr></tfoot>';
      const tb = tbl.querySelector("tbody");
      for (const u of [...d.users].sort((a, b) => b.validated - a.validated)) {
        const tr = document.createElement("tr");
        tr.innerHTML = '<td><div class="nm"></div><div class="share"><div></div></div></td><td class="n v"></td><td class="n r"></td>';
        tr.querySelector(".nm").textContent = u.name;
        tr.querySelector(".share > div").style.width = (u.validated / max) * 100 + "%";
        tr.querySelector(".v").textContent = fmt(u.validated);
        tr.querySelector(".r").textContent = fmt(u.reactivated);
        tb.appendChild(tr);
      }
      const ft = tbl.querySelectorAll("tfoot td");
      ft[1].textContent = fmt(validated);
      ft[2].textContent = fmt(reactivated);
      uWrap.appendChild(tbl);
    }

    logScans(d, last, lastOk);
    renderScanLog();
    renderChart();
    last = d;
  }

  // ---- line chart of validated over time, with crosshair tooltip
  function renderChart() {
    const wrap = $("chart");
    if (history.length < 2) {
      wrap.innerHTML = '<div class="empty">The trend line appears after the next refresh.</div>';
      return;
    }
    const W = Math.max(300, wrap.clientWidth || 800);
    const H = 200, padL = 40, padR = 12, padT = 10, padB = 24;
    const t0 = history[0].t, t1 = history[history.length - 1].t;
    let vMin = Math.min(...history.map((h) => h.v));
    let vMax = Math.max(...history.map((h) => h.v));
    if (vMax === vMin) { vMax += 1; vMin = Math.max(0, vMin - 1); }
    const nice = (x) => { const e = Math.pow(10, Math.floor(Math.log10(x))); const f = x / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e; };
    const stepY = nice((vMax - vMin) / 4);
    const yLo = Math.floor(vMin / stepY) * stepY, yHi = Math.ceil(vMax / stepY) * stepY;
    const x = (t) => padL + ((t - t0) / Math.max(1, t1 - t0)) * (W - padL - padR);
    const y = (v) => padT + (1 - (v - yLo) / Math.max(1, yHi - yLo)) * (H - padT - padB);
    const tf = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    let g = "";
    for (let v = yLo; v <= yHi + 1e-9; v += stepY) {
      g += `<line class="grid" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v)}</text>`;
    }
    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const t = t0 + ((t1 - t0) * i) / ticks;
      g += `<text class="axis" x="${x(t)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === ticks ? "end" : "middle"}">${tf(t)}</text>`;
    }
    const pts = history.map((h) => `${x(h.t).toFixed(1)},${y(h.v).toFixed(1)}`);
    const line = "M" + pts.join("L");
    const area = line + `L${x(t1)},${y(yLo)}L${x(t0)},${y(yLo)}Z`;
    wrap.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Validated scans over time">
      ${g}<path class="area" d="${area}"/><path class="line" d="${line}"/>
      <line class="cross" id="cx" y1="${padT}" y2="${H - padB}" visibility="hidden"/>
      <circle class="dot" id="cdot" r="5" visibility="hidden"/>
      <rect x="${padL}" y="0" width="${W - padL - padR}" height="${H}" fill="transparent" id="hit"/>
    </svg><div class="tip" id="tip" hidden></div>`;
    const svg = wrap.querySelector("svg");
    const cx = wrap.querySelector("#cx"), dot = wrap.querySelector("#cdot"), tip = wrap.querySelector("#tip");
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * W;
      const tt = t0 + ((px - padL) / (W - padL - padR)) * (t1 - t0);
      let best = history[0];
      for (const h of history) if (Math.abs(h.t - tt) < Math.abs(best.t - tt)) best = h;
      const bx = x(best.t), by = y(best.v);
      cx.setAttribute("x1", bx); cx.setAttribute("x2", bx); cx.setAttribute("visibility", "visible");
      dot.setAttribute("cx", bx); dot.setAttribute("cy", by); dot.setAttribute("visibility", "visible");
      tip.hidden = false;
      tip.innerHTML = `<b>${fmt(best.v)}</b> validated<br>${new Date(best.t).toLocaleTimeString()}`;
      const left = (bx / W) * r.width;
      tip.style.left = Math.min(r.width - tip.offsetWidth, Math.max(0, left + 10)) + "px";
      tip.style.top = Math.max(0, (by / H) * r.height - 50) + "px";
    };
    const leave = () => { cx.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip.hidden = true; };
    const hit = wrap.querySelector("#hit");
    hit.addEventListener("pointermove", move);
    hit.addEventListener("pointerdown", move);
    hit.addEventListener("pointerleave", leave);
  }
  window.addEventListener("resize", () => { if (open && history.length > 1) renderChart(); });

  setOpen(true);
})();
