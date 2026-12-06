/*
 * Platinumlist Scan Dashboard – bookmark script
 * Runs on …/event-tickets/<id>/<slug>/edit_usage-status
 * Re-downloads the Scanning page every 5 s (with your logged-in session),
 * reads the ticket and scanner tables and renders a live entry dashboard.
 *
 * How Platinumlist counts a ticket:
 *   Scan In  = tickets whose latest scan was an entry (inside now)
 *   Scan Out = tickets whose latest scan was an exit (outside now)
 *   Used     = tickets scanned at least once (Scan In + Scan Out)
 * So "arrived" is Used, "inside now" is Scan In, and "yet to arrive" is Sold - Used.
 */
(() => {
  if (!/\/edit_usage-status/.test(location.pathname)) {
    alert("Open your event's Scanning page on Platinumlist first, then tap this bookmark again.");
    return;
  }
  if (window.__plScanDash) { window.__plScanDash(true); return; }

  const REFRESH_MS = 5000;
  const GAP_MS = 120000;        // samples further apart than this were taken with the dashboard closed
  const HIST_MAX = 8000;
  const FEED_MAX = 300;
  const eventKey = (location.pathname.match(/event-tickets\/(\d+)/) || [])[1] || "x";
  const KEY = "plScanDash2:" + eventKey + ":";

  // ---------------------------------------------------------------- helpers
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
  const num = (s) => {
    const m = String(s).replace(/,/g, "").match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : null;
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => (n == null || isNaN(n) ? "–" : Math.round(n).toLocaleString("en-US"));
  const pct = (a, b) => (b ? (a / b) * 100 : 0);
  const pctTxt = (a, b) => (b ? pct(a, b).toFixed(1) + "%" : "–");
  const hm = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const hms = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const dayKey = (t) => { const d = new Date(t); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const dayLbl = (k) => new Date(k + "T12:00:00").toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
  const ago = (t) => {
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return s + "s ago";
    const m = Math.floor(s / 60);
    if (m < 60) return m + " min ago";
    const h = Math.floor(m / 60);
    return h < 48 ? h + " h " + (m % 60) + " min ago" : Math.floor(h / 24) + " days ago";
  };
  const store = {
    get(k, d) { try { const v = localStorage.getItem(KEY + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch (e) {} },
  };
  const titleCase = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

  // ---------------------------------------------------------------- parsing
  function parse(doc) {
    const out = { rows: [], sectionTotals: {}, users: [], userTotals: null };
    const tables = [...doc.querySelectorAll("table")];

    // Ticket table: one grid holding a VALUED and a COMPLIMENTARY section, each with its own
    // header row, tier rows (Standard, Business, VIP…), ticket rows and a total row.
    const catTable = tables.find((t) => [...t.querySelectorAll("th")].some((th) => /^sold$/i.test(txt(th))));
    if (catTable) {
      let idx = null, section = "Tickets", group = null, single = null;
      for (const row of catTable.rows) {
        const cells = [...row.cells];
        if (cells.filter((c) => c.tagName === "TH").length > 2) {
          const h = cells.map((c) => txt(c).toLowerCase());
          idx = { sold: h.indexOf("sold"), scanIn: h.indexOf("scan in"), scanOut: h.indexOf("scan out"), used: h.indexOf("used") };
          if (single) section = titleCase(single); // the single-cell row just above a header names the section
          group = null; single = null;
          continue;
        }
        if (cells.length === 1 || (cells[0] && cells[0].colSpan > 3)) {
          single = txt(cells[0]);
          if (idx) group = single;
          continue;
        }
        if (!idx) continue;
        single = null;
        const get = (k) => (idx[k] >= 0 && cells[idx[k]] ? num(txt(cells[idx[k]])) : null) ?? 0;
        const rec = { sold: get("sold"), scanIn: get("scanIn"), scanOut: get("scanOut"), used: get("used") };
        const name = txt(cells[0]);
        if (row.classList.contains("total") || !name) { out.sectionTotals[section] = rec; continue; }
        const idm = (row.getAttribute("data-ticket-type-id") || "").match(/\d+/);
        out.rows.push(Object.assign(rec, { id: idm ? idm[0] : section + "|" + group + "|" + name + "|" + out.rows.length, name, group: group || "Other", section }));
      }
    }

    // Scanner users table (header has "Validated")
    const userTable = tables.find((t) => [...t.querySelectorAll("th")].some((th) => /validated/i.test(txt(th))));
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
        const first = txt(cells[0]);
        const rec = {
          name: first.split(" / ")[0].trim(),
          validated: (cells[vi] && num(txt(cells[vi]))) || 0,
          reactivated: (ri >= 0 && cells[ri] && num(txt(cells[ri]))) || 0,
        };
        if (row.classList.contains("total") || !first) out.userTotals = rec;
        else if (cells.slice(1).some((c) => num(txt(c)) !== null)) out.users.push(rec);
      }
      if (!out.userTotals && out.users.length) {
        out.userTotals = out.users.reduce((a, u) => ({ validated: a.validated + u.validated, reactivated: a.reactivated + u.reactivated }), { validated: 0, reactivated: 0 });
      }
    }
    out.ok = out.rows.length > 0 || out.users.length > 0;
    return out;
  }

  // ---------------------------------------------------------------- derived figures
  const CHANNEL_NAMES = { sponsor: "Sponsors", infopartner: "Infopartners", "speaker guest": "Speaker guests", speaker: "Speakers", digital: "Digital", tc: "TC", onsite: "Onsite", special: "Special" };
  function channelOf(r) {
    if (/^valued$/i.test(r.section)) return "Paid (valued)";
    let p = r.name.includes(" - ") ? r.name.split(" - ")[0] : r.name;
    p = p.replace(/\(.*?\)/g, "").replace(/^ai\s+/i, "").trim();
    if (!p || p.toLowerCase() === String(r.group).toLowerCase()) return "Other";
    const k = p.toLowerCase().replace(/s$/, "");
    return CHANNEL_NAMES[k] || p;
  }
  const blank = () => ({ sold: 0, used: 0, scanIn: 0, scanOut: 0, n: 0 });
  const add = (a, r) => { a.sold += r.sold; a.used += r.used; a.scanIn += r.scanIn; a.scanOut += r.scanOut; a.n++; return a; };

  function derive(d) {
    // Labels: categories whose names only differ by punctuation ("Standard" / "Standard.") or repeat
    // inside the same tier get their ticket-type ID so they can be told apart.
    const seen = {};
    const norm = (r) => r.section + "|" + r.group + "|" + r.name.toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();
    for (const r of d.rows) seen[norm(r)] = (seen[norm(r)] || 0) + 1;
    for (const r of d.rows) {
      r.dup = seen[norm(r)] > 1;
      r.label = r.dup && /^\d+$/.test(r.id) ? r.name + " · #" + r.id : r.name;
      r.channel = channelOf(r);
    }
    const tot = d.rows.reduce(add, blank());
    const by = (f) => {
      const m = new Map();
      for (const r of d.rows) { const k = f(r); if (!m.has(k)) m.set(k, Object.assign(blank(), { key: k })); add(m.get(k), r); }
      return [...m.values()];
    };
    const ut = d.userTotals || { validated: 0, reactivated: 0 };
    return {
      tot,
      arrived: tot.used, inside: tot.scanIn, out: tot.scanOut, sold: tot.sold, yet: Math.max(0, tot.sold - tot.used),
      tiers: by((r) => r.group),
      types: by((r) => r.section),
      channels: by((r) => r.channel).sort((a, b) => b.sold - a.sold),
      noShows: d.rows.filter((r) => r.sold > r.used).sort((a, b) => b.sold - b.used - (a.sold - a.used)),
      validated: ut.validated, reactivated: ut.reactivated,
      scansPer: tot.used ? ut.validated / tot.used : null,
    };
  }

  async function load() {
    const ctrl = new AbortController();
    const kill = setTimeout(() => ctrl.abort(), 8000);
    let res;
    try {
      res = await fetch(location.pathname + location.search + (location.search ? "&" : "?") + "_=" + Date.now(), { credentials: "include", cache: "no-store", signal: ctrl.signal });
    } catch (e) {
      throw new Error(e.name === "AbortError" ? "the server took too long to answer" : "network error");
    } finally { clearTimeout(kill); }
    if (!res.ok) throw new Error("HTTP " + res.status);
    if (/\/(auth|login)/i.test(res.url)) throw new Error("Session expired – please log in again");
    const data = parse(new DOMParser().parseFromString(await res.text(), "text/html"));
    if (!data.ok) throw new Error("Could not find the scanning tables on the page");
    return data;
  }

  // ---------------------------------------------------------------- history (kept in localStorage, survives reloads)
  // Each sample: t time, a arrived, i inside, o out, v validated, r reactivated
  let hist = store.get("hist", []);
  let feed = store.get("feed", []);
  let scanSeen = store.get("scanners", {}); // name -> { v, t } last time each scanner's count changed
  function pushHist(x) {
    const s = { t: Date.now(), a: x.arrived, i: x.inside, o: x.out, v: x.validated, r: x.reactivated };
    const l = hist[hist.length - 1];
    const same = l && l.a === s.a && l.i === s.i && l.o === s.o && l.v === s.v && l.r === s.r;
    if (same && s.t - l.t < 60000) { hist._skip = s; return; } // nothing changed: store at most one sample a minute
    if (hist._skip && l && hist._skip.t > l.t + 1000 && !same) hist.push(Object.assign({}, l, { t: hist._skip.t })); // keep the flat stretch flat
    hist._skip = null;
    hist.push(s);
    if (hist.length > HIST_MAX) hist = hist.slice(-HIST_MAX);
    store.set("hist", hist);
  }
  const lastLive = () => hist._skip || hist[hist.length - 1];
  function rate(field, mins) {
    const now = lastLive();
    if (!now) return null;
    const from = now.t - mins * 60000;
    let base = null;
    for (let i = hist.length - 1; i >= 0; i--) {
      if (hist[i].t < from) break;
      if (i > 0 && hist[i].t - hist[i - 1].t > GAP_MS) { base = hist[i]; break; }
      base = hist[i];
    }
    if (!base || now.t - base.t < 45000) return null; // need ~a minute of continuous data
    return Math.max(0, (now[field] - base[field]) / ((now.t - base.t) / 60000));
  }
  function changeIn(field, mins) {
    const now = lastLive();
    if (!now) return null;
    let base = null;
    for (let i = hist.length - 1; i >= 0 && hist[i].t >= now.t - mins * 60000; i--) base = hist[i];
    return base ? now[field] - base[field] : null;
  }
  // Busiest 15 minutes, counting only stretches the dashboard actually watched
  function peak15(samples) {
    const inc = [];
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1], b = samples[i];
      if (b.t - a.t <= GAP_MS && b.a > a.a) inc.push({ t: b.t, n: b.a - a.a });
    }
    let best = null, sum = 0, j = 0;
    for (let i = 0; i < inc.length; i++) {
      sum += inc[i].n;
      while (inc[i].t - inc[j].t > 15 * 60000) { sum -= inc[j].n; j++; }
      if (!best || sum > best.n) best = { n: sum, from: inc[j].t, to: inc[i].t };
    }
    return best;
  }
  function daysOf(samples) {
    // Arrivals per calendar day. Arrivals that happened while the dashboard was closed are
    // counted on the day it next saw them, and the day is flagged as approximate.
    const m = new Map();
    let prev = null;
    for (const s of samples) {
      const k = dayKey(s.t);
      if (!m.has(k)) m.set(k, { key: k, n: 0, gaps: false });
      const d = m.get(k);
      if (prev) {
        const inc = Math.max(0, s.a - prev.a);
        d.n += inc;
        if (inc && s.t - prev.t > GAP_MS) d.gaps = true;
      }
      prev = s;
    }
    return [...m.values()];
  }

  // Feed: what changed in each ticket category since the last refresh
  function logChanges(d, prev, x) {
    if (!prev) return;
    const pm = new Map(prev.rows.map((r) => [r.id, r]));
    const now = Date.now();
    const users = d.users.map((u) => { const p = prev.users.find((q) => q.name === u.name); return { name: u.name, n: u.validated - (p ? p.validated : 0) }; }).filter((u) => u.n > 0);
    const via = users.length === 1 ? users[0].name : users.length > 1 ? users.length + " scanners" : "";
    const add1 = (kind, n, r) => feed.push({ t: now, kind, n, label: r.label, tier: r.group, via });
    for (const r of d.rows) {
      const p = pm.get(r.id);
      if (!p) continue;
      const dUsed = r.used - p.used, dOut = r.scanOut - p.scanOut;
      if (dUsed > 0) add1("in", dUsed, r);
      if (dOut > 0) add1("out", dOut, r);
      if (dOut < 0) add1("back", -dOut, r);
    }
    for (const u of d.users) {
      const s = scanSeen[u.name];
      if (!s || s.v !== u.validated) scanSeen[u.name] = { v: u.validated, t: s ? now : 0 };
    }
    if (feed.length > FEED_MAX) feed = feed.slice(-FEED_MAX);
    store.set("feed", feed);
    store.set("scanners", scanSeen);
  }

  // ---------------------------------------------------------------- UI
  if (!document.getElementById("plScanDashFonts")) {
    const l = document.createElement("link");
    l.id = "plScanDashFonts"; l.rel = "stylesheet";
    l.href = "https://fonts.googleapis.com/css2?family=Sora:wght@300;400&family=Inter:wght@400;500&family=JetBrains+Mono:wght@400&display=swap";
    document.head.appendChild(l);
  }
  const host = document.createElement("div");
  host.id = "pl-scan-dashboard-host";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
<style>
:host{all:initial}
.ov{--fg:#eef3f8;--fg2:#9fb4c6;--fg3:#8195a7;--card:rgba(18,26,40,.58);--edge:rgba(255,255,255,.08);--gold:#d9b679;--ice:#8fcdf0;--good:#5fd49a;--warn:#e9b96e;--bad:#ef8a8a;
  --sora:Sora,"Segoe UI",sans-serif;--inter:Inter,-apple-system,"Segoe UI",Roboto,sans-serif;--mono:"JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;
  position:fixed;inset:0;z-index:2147483646;background:#060a12;color:var(--fg);font:14px/1.45 var(--inter);overflow:auto;-webkit-font-smoothing:antialiased;-webkit-overflow-scrolling:touch}
.ov[hidden],.fab[hidden],[hidden]{display:none!important}
*{box-sizing:border-box}
.dots{position:fixed;inset:0;pointer-events:none;background-image:radial-gradient(rgba(159,214,245,.07) 1px,transparent 1.2px);background-size:26px 26px}
.glow{position:fixed;inset:0;pointer-events:none;background:radial-gradient(70% 55% at 20% 18%,rgba(70,120,170,.18),transparent 70%),radial-gradient(60% 50% at 90% 100%,rgba(217,182,121,.07),transparent 70%)}
.wrap{position:relative;max-width:1520px;margin:0 auto;padding:28px 36px 40px;display:flex;flex-direction:column;gap:20px}
@media(max-width:700px){.wrap{padding:16px 12px 30px}}
.row{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:20px}
.s6{grid-column:span 6}.s5{grid-column:span 5}.s4{grid-column:span 4}.s3{grid-column:span 3}.s12{grid-column:span 12}
@media(max-width:1100px){.s6,.s5,.s4,.s3{grid-column:span 12}}
.card{position:relative;background:var(--card);border:1px solid var(--edge);border-radius:18px;padding:22px 24px;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);min-width:0}
.lbl{font:400 11px/1.2 var(--mono);letter-spacing:.28em;text-transform:uppercase;color:var(--fg2)}
.lblrow{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap;margin-bottom:16px}
.banner{position:relative;aspect-ratio:16/9;border-radius:18px;overflow:hidden;background:linear-gradient(160deg,rgba(110,170,220,.14),rgba(217,182,121,.08))}
.bimg{position:absolute;inset:0;background:center/cover no-repeat;opacity:.85}
.btint{position:absolute;inset:0;background:linear-gradient(0deg,rgba(6,10,18,.9) 0%,rgba(6,10,18,0) 40%)}
.bcap{position:absolute;left:22px;right:22px;bottom:18px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font:400 12px/1.3 var(--mono);letter-spacing:.2em;color:#c9d8e4;text-transform:uppercase}
h1{font:300 30px/1.18 var(--sora);margin:10px 0 0;color:var(--fg);letter-spacing:.005em}
.hdr{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap}
.pill{display:inline-flex;align-items:center;gap:10px;border:1px solid rgba(255,255,255,.12);border-radius:999px;padding:8px 15px;font:400 12px/1 var(--mono);letter-spacing:.16em;color:#c9d8e4;background:rgba(255,255,255,.03);white-space:nowrap}
.dot{width:7px;height:7px;border-radius:50%;background:var(--good);animation:pulse 2.4s ease-in-out infinite}
.dot.err{background:var(--bad);animation:none}.dot.paused{background:var(--fg3);animation:none}
@keyframes pulse{50%{opacity:.4}}
.btns{display:flex;gap:6px;flex-wrap:wrap;margin-top:12px}
button{font:400 10.5px/1 var(--mono);letter-spacing:.16em;text-transform:uppercase;color:var(--fg2);background:transparent;border:1px solid var(--edge);border-radius:999px;padding:9px 12px;cursor:pointer;transition:all .2s;min-height:32px}
button:hover,button.on{color:var(--fg);border-color:rgba(255,255,255,.28);background:rgba(255,255,255,.05)}
.kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:16px}
@media(max-width:700px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
.kpi{background:var(--card);border:1px solid var(--edge);border-radius:16px;padding:14px 18px;display:flex;flex-direction:column;gap:6px;min-width:0}
.kv{font:300 38px/1.05 var(--sora);color:var(--fg);font-variant-numeric:tabular-nums;white-space:nowrap}
.kv small{font:400 14px var(--mono);color:var(--fg2);margin-left:4px}
.kn{font:400 12.5px/1.35 var(--inter);color:var(--fg2)}
.delta{font:400 13px/1 var(--mono);color:var(--good);margin-left:6px;opacity:0;transition:opacity .4s}.delta.show{opacity:1}
.ringcard{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px}
.ring{position:relative;width:250px;height:250px}
.ring svg{width:100%;height:100%;transform:rotate(-90deg)}
.ring .arc{transition:stroke-dashoffset .8s cubic-bezier(.2,.8,.2,1)}
.ring .ctr{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px}
.ring .big{font:300 44px/1 var(--sora);font-variant-numeric:tabular-nums}
.ring .cap{font:400 11px/1.2 var(--mono);letter-spacing:.18em;color:var(--fg2);text-transform:uppercase;text-align:center}
.legend{display:flex;gap:16px;flex-wrap:wrap;justify-content:center;font:400 12px var(--mono);color:var(--fg2)}
.legend i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:middle}
.catlist{display:flex;flex-direction:column;gap:16px}
.cathead{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:8px}
.catname{display:flex;align-items:center;gap:10px;font:400 16px/1.25 var(--sora);min-width:0}
.catname span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sw{width:8px;height:8px;border-radius:50%;flex:none}
.catnum{font:400 13px/1 var(--mono);color:var(--fg2);white-space:nowrap}
.catnum b{font-weight:400;color:var(--fg)}
.track{position:relative;height:6px;border-radius:6px;background:rgba(255,255,255,.07);overflow:hidden}
.fill{position:absolute;left:0;top:0;bottom:0;border-radius:6px;transition:width .8s cubic-bezier(.2,.8,.2,1)}
.fill.in{opacity:1}.fill.out{opacity:.35}
.catmeta{display:flex;gap:14px;flex-wrap:wrap;margin-top:6px;font:400 11.5px var(--mono);color:var(--fg3)}
.sub2{margin-top:20px;padding-top:18px;border-top:1px solid rgba(255,255,255,.06)}
.feed{display:flex;flex-direction:column;gap:8px;max-height:420px;overflow:auto}
.fi{display:grid;grid-template-columns:auto auto 1fr;gap:10px;align-items:baseline;font-size:13px;border-bottom:1px solid rgba(255,255,255,.06);padding-bottom:8px}
.fi .ft{font:400 11.5px/1 var(--mono);color:var(--fg3)}
.fi .fd{font:500 13px var(--mono);min-width:34px}
.fi .fd.in{color:var(--good)}.fi .fd.out{color:var(--warn)}.fi .fd.back{color:var(--ice)}
.fi .fl{min-width:0}.fi .fv{color:var(--fg3);font-size:12px}
.muted{color:var(--fg3);font-size:12.5px}
.empty{color:var(--fg3);font-size:13px;padding:22px 0;text-align:center}
.alerts{display:flex;flex-direction:column;gap:8px}
.al{display:flex;gap:12px;align-items:flex-start;border:1px solid var(--edge);border-left:3px solid var(--warn);border-radius:10px;padding:10px 14px;background:rgba(233,185,110,.06);font-size:13.5px}
.al.info{border-left-color:var(--ice);background:rgba(143,205,240,.05)}
.al.bad{border-left-color:var(--bad);background:rgba(239,138,138,.07)}
.al b{font-weight:500}
.chart{position:relative;height:190px}
.chart svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.chart .ax{fill:var(--fg3);font:400 10.5px var(--mono)}
.chart .gr{stroke:rgba(255,255,255,.06)}
.tip{position:absolute;pointer-events:none;background:rgba(12,18,28,.94);border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:8px 11px;font:400 12px/1.5 var(--mono);white-space:nowrap;z-index:2}
.chips{display:flex;gap:6px;flex-wrap:wrap}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:16px}
.stat{border-top:1px solid rgba(255,255,255,.08);padding-top:10px}
.stat .sv{font:300 24px/1.15 var(--sora);font-variant-numeric:tabular-nums}
.stat .sn{font-size:12px;color:var(--fg3);margin-top:2px}
table{width:100%;border-collapse:collapse;font:400 13px/1.3 var(--mono);font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:9px 6px;border-bottom:1px solid rgba(255,255,255,.06);color:var(--fg)}
th{font-size:10px;letter-spacing:.2em;text-transform:uppercase;color:var(--fg2);font-weight:400;position:sticky;top:0;background:#0c121c;z-index:1}
td.n,th.n{text-align:right;white-space:nowrap}
tr.sec td{font-size:10px;letter-spacing:.22em;text-transform:uppercase;color:var(--ice);padding-top:16px}
tr.grp td{font-weight:500}
tr.ind td{color:var(--fg2);font-size:12px}tr.ind td:first-child{padding-left:18px}
tr.tot td{border-bottom:none;font-weight:500;border-top:1px solid rgba(255,255,255,.14)}
td .id{color:var(--fg3);font-size:11px}
td .bar{height:4px;border-radius:4px;background:rgba(255,255,255,.07);margin-top:5px;overflow:hidden}
td .bar i{display:block;height:100%;border-radius:4px;background:var(--ice)}
.scroll{max-height:420px;overflow:auto}
.lo{color:var(--warn)}.hi{color:var(--good)}
.err{border:1px solid var(--bad);background:rgba(239,138,138,.1);border-radius:12px;padding:10px 14px;font-size:13.5px}
.foot{color:var(--fg3);font:400 11px/1.6 var(--mono);letter-spacing:.14em;text-align:center;text-transform:uppercase}
.summary .liveonly{display:none!important}
.summary .s5{grid-column:span 8}
@media(max-width:1100px){.summary .s5{grid-column:span 12}}
.sumcard{border-color:rgba(217,182,121,.35)}
.sumgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:18px;margin-top:6px}
.sumgrid .sv{font:300 32px/1.1 var(--sora)}
.sumgrid .sn{font-size:12.5px;color:var(--fg2);margin-top:4px}
.fab{position:fixed;right:18px;bottom:18px;z-index:2147483646;display:flex;align-items:center;gap:8px;padding:12px 18px;border-radius:999px;border:1px solid rgba(255,255,255,.2);background:#0c1626;color:#eef3f8;font:400 12px/1 "JetBrains Mono",ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase;box-shadow:0 6px 20px rgba(0,0,0,.4);cursor:pointer}
@media print{.ov{position:static;overflow:visible}.btns,.fab,.dots,.glow{display:none!important}}
</style>
<button class="fab" id="fab" hidden>▮▮▮ Scan dashboard</button>
<div class="ov" id="ov" hidden>
  <div class="dots"></div><div class="glow"></div>
  <div class="wrap">
    <div class="err" id="err" hidden></div>

    <div class="row">
      <div class="s6 banner" id="banner"><div class="bimg" id="bimg"></div><div class="btint"></div>
        <div class="bcap"><span id="bEvent"></span><span id="bMix"></span></div></div>
      <div class="s6" style="display:flex;flex-direction:column">
        <div class="hdr">
          <div style="min-width:0;flex:1"><div class="lbl" id="mode">Entry control · Live</div><h1 id="ev"></h1></div>
          <span class="pill"><i class="dot" id="dot"></i><span id="liveTxt">Live</span> · <span id="clock">--:--:--</span></span>
        </div>
        <div class="btns">
          <button id="pause">Pause</button><button id="now">Refresh</button><button id="sumBtn">Summary</button>
          <button id="csv">Export CSV</button><button id="fs">Full screen</button><button id="close">Close ✕</button>
        </div>
        <div class="kpis">
          <div class="kpi"><div class="lbl">Arrived</div><div class="kv"><span id="kArr">–</span><span class="delta" id="dArr"></span></div><div class="kn" id="kArrN"></div></div>
          <div class="kpi"><div class="lbl">Inside now</div><div class="kv" id="kIn">–</div><div class="kn" id="kInN"></div></div>
          <div class="kpi"><div class="lbl">Out right now</div><div class="kv" id="kOut">–</div><div class="kn" id="kOutN"></div></div>
          <div class="kpi"><div class="lbl">Yet to arrive</div><div class="kv" id="kYet">–</div><div class="kn" id="kYetN"></div></div>
          <div class="kpi liveonly"><div class="lbl">Arrivals / min</div><div class="kv" id="kRate">–</div><div class="kn" id="kRateN"></div></div>
          <div class="kpi"><div class="lbl">Scans / attendee</div><div class="kv" id="kRe">–</div><div class="kn" id="kReN"></div></div>
        </div>
      </div>
    </div>

    <div class="card sumcard s12" id="sumCard" hidden>
      <div class="lblrow"><span class="lbl">Event summary</span><span class="muted" id="sumNote"></span></div>
      <div class="sumgrid" id="sumGrid"></div>
    </div>

    <div class="card" id="alertCard" hidden><div class="lblrow"><span class="lbl">Alerts</span><span class="muted">Denied scans aren't on the Scanning page, so they can't be shown here</span></div><div class="alerts" id="alerts"></div></div>

    <div class="row">
      <div class="card s4 ringcard">
        <div class="ring">
          <svg viewBox="0 0 250 250">
            <circle cx="125" cy="125" r="104" fill="none" stroke="rgba(255,255,255,.07)" stroke-width="10"/>
            <circle class="arc" id="arcA" cx="125" cy="125" r="104" fill="none" stroke="var(--ice)" stroke-width="10" stroke-linecap="round" stroke-dasharray="653.5" stroke-dashoffset="653.5"/>
            <circle cx="125" cy="125" r="88" fill="none" stroke="rgba(255,255,255,.05)" stroke-width="5"/>
            <circle class="arc" id="arcI" cx="125" cy="125" r="88" fill="none" stroke="var(--gold)" stroke-width="5" stroke-linecap="round" stroke-dasharray="552.9" stroke-dashoffset="552.9"/>
          </svg>
          <div class="ctr"><div class="big" id="rBig">–</div><div class="cap" id="rCap"></div></div>
        </div>
        <div class="legend"><span><i style="background:var(--ice)"></i>Arrived</span><span><i style="background:var(--gold)"></i>Inside now</span></div>
      </div>
      <div class="card s5">
        <div class="lblrow"><span class="lbl">By tier</span><span class="muted">arrived / sold · faded = out right now</span></div>
        <div class="catlist" id="tiers"></div>
        <div class="sub2"><div class="lblrow"><span class="lbl">By ticket type</span></div><div class="catlist" id="types"></div></div>
      </div>
      <div class="card s3 liveonly">
        <div class="lblrow"><span class="lbl">Live feed</span><span class="muted" id="feedNote"></span></div>
        <div class="feed" id="feed"></div>
      </div>
    </div>

    <div class="card">
      <div class="lblrow"><span class="lbl">Venue · 3D</span>
        <span style="display:flex;gap:6px;flex-wrap:wrap"><button id="vToggle">Show 3D map</button><button id="vFs">Full screen</button><button id="vTab">Open in new tab</button></span></div>
      <div id="vWrap" hidden><iframe id="vFrame" title="Festival Arena 3D" allow="fullscreen" style="display:block;width:100%;height:640px;border:0;border-radius:12px;background:#0c1116"></iframe></div>
      <div class="muted" id="vNote">Festival Arena in 3D, with each tier's tickets placed in its sections and coloured by who is inside, stepped out or not yet arrived.</div>
    </div>

    <div class="card">
      <div class="lblrow"><span class="lbl">Check-ins over time</span><div class="chips" id="days"></div></div>
      <div class="chart" id="chart"></div>
      <div class="stats" id="tStats"></div>
    </div>

    <div class="row">
      <div class="card s6">
        <div class="lblrow"><span class="lbl">By channel</span><span class="muted">who actually turned up</span></div>
        <div class="scroll"><table id="chan"></table></div>
      </div>
      <div class="card s6">
        <div class="lblrow"><span class="lbl">Scanners</span><span class="muted" id="scanNote"></span></div>
        <div class="scroll"><table id="scan"></table></div>
      </div>
    </div>

    <div class="row">
      <div class="card s6">
        <div class="lblrow"><span class="lbl">No-shows</span><span style="display:flex;gap:8px;align-items:baseline"><span class="muted" id="nsNote"></span><button id="nsCsv">Export</button></span></div>
        <div class="scroll"><table id="ns"></table></div>
      </div>
      <div class="card s6">
        <div class="lblrow"><span class="lbl">Re-entry</span><span class="muted">tickets out right now, by tier</span></div>
        <table id="re"></table>
        <div class="stats" id="reStats"></div>
      </div>
    </div>

    <div class="card">
      <div class="lblrow"><span class="lbl">Breakdown</span><span class="muted">#ID shown where two categories share a name</span></div>
      <div class="scroll" style="max-height:520px"><table id="bd"></table></div>
    </div>

    <div class="foot" id="foot">Read-only view · Platinumlist entry status</div>
  </div>
</div>`;
  document.documentElement.appendChild(host);
  const $ = (id) => root.getElementById(id);

  // ---- banner and title from the Platinumlist page itself
  function eventName() {
    const el = document.querySelector(".header-logo .name, .event-name, [class*='event-title']");
    if (el && txt(el)) return txt(el);
    const slug = (location.pathname.match(/event-tickets\/\d+\/([^/]+)/) || [])[1] || "";
    return slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) || "Event";
  }
  const img = [...document.images].find((i) => /\/upload\/event\//.test(i.currentSrc || i.src));
  if (img) $("bimg").style.backgroundImage = 'url("' + (img.currentSrc || img.src).replace(/"/g, "%22") + '")';
  $("ev").textContent = eventName();
  $("bEvent").textContent = "Event " + eventKey;

  // ---- state
  let last = null, lastX = null, paused = false, nextAt = 0, lastOk = 0, heart = null, open = false, wake = null, busy = false;
  let summary = false, autoSummaryDone = false, selDay = null;

  function setOpen(v) {
    open = v;
    $("ov").hidden = !v;
    $("fab").hidden = v;
    document.documentElement.style.overflow = v ? "hidden" : "";
    if (v) { startHeart(); refresh(); keepAwake(); } else { clearInterval(heart); heart = null; releaseWake(); }
  }
  window.__plScanDash = setOpen;
  $("fab").onclick = () => setOpen(true);
  $("close").onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); setOpen(false); };
  $("now").onclick = () => refresh();
  $("pause").onclick = () => { paused = !paused; $("pause").textContent = paused ? "Resume" : "Pause"; setLive(); if (!paused) refresh(); };
  $("fs").onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (host.requestFullscreen) host.requestFullscreen().catch(() => {});
  };
  $("sumBtn").onclick = () => setSummary(!summary);
  $("csv").onclick = () => last && downloadCsv("entry", last.rows);
  $("nsCsv").onclick = () => last && downloadCsv("no-shows", last.rows.filter((r) => r.sold > r.used));

  // ---- 3D venue map (arena.html on GitHub Pages), fed with tier counts on every refresh
  const ARENA_ORIGIN = "https://dilipaumesh23.github.io";
  const ARENA_URL = ARENA_ORIGIN + "/blacktiger/arena.html";
  let arenaPopup = null;
  function arenaPayload() {
    if (!lastX) return null;
    return {
      type: "arena:liveData", event: eventName(), updated: Date.now(),
      tiers: lastX.tiers.map((t) => ({ key: t.key, sold: t.sold, used: t.used, inside: t.scanIn, out: t.scanOut })),
    };
  }
  function sendArena() {
    const p = arenaPayload();
    if (!p) return;
    const f = $("vFrame");
    try { if (f.getAttribute("src") && f.contentWindow) f.contentWindow.postMessage(p, ARENA_ORIGIN); } catch (e) {}
    try { if (arenaPopup && !arenaPopup.closed) arenaPopup.postMessage(p, ARENA_ORIGIN); } catch (e) {}
  }
  window.addEventListener("message", (e) => {
    if (e.origin === ARENA_ORIGIN && e.data && e.data.type === "arena:ready") sendArena();
  });
  function showVenue(v) {
    $("vWrap").hidden = !v;
    $("vToggle").textContent = v ? "Hide 3D map" : "Show 3D map";
    if (v && !$("vFrame").getAttribute("src")) $("vFrame").setAttribute("src", ARENA_URL + "?live=1&embed=1");
    store.set("venue", v ? 1 : 0);
  }
  $("vToggle").onclick = () => showVenue($("vWrap").hidden);
  $("vFs").onclick = () => { showVenue(true); const f = $("vFrame"); if (f.requestFullscreen) f.requestFullscreen().catch(() => {}); };
  $("vTab").onclick = () => {
    if (arenaPopup && !arenaPopup.closed) { arenaPopup.focus(); sendArena(); return; }
    arenaPopup = window.open(ARENA_URL + "?live=1", "festivalArena3d");
  };
  if (store.get("venue", 0)) showVenue(true);

  function setSummary(v) {
    summary = v;
    $("ov").classList.toggle("summary", v);
    $("sumBtn").classList.toggle("on", v);
    $("sumCard").hidden = !v;
    $("mode").textContent = v ? "Entry control · Summary" : "Entry control · Live";
    if (last) render(last, true);
  }
  function setLive(errMsg) {
    const dot = $("dot");
    dot.className = "dot" + (errMsg ? " err" : paused ? " paused" : "");
    $("liveTxt").textContent = errMsg ? "Connection issue" : paused ? "Paused" : "Live";
  }

  function startHeart() {
    clearInterval(heart);
    heart = setInterval(() => {
      if (!open) return;
      const now = Date.now();
      $("clock").textContent = hms(now);
      if (!paused && !busy && now >= nextAt) refresh();
      if (lastOk) $("foot").textContent = "Read-only view · Platinumlist entry status · updated " + hms(lastOk) + " (" + ago(lastOk) + ") · refreshes every " + REFRESH_MS / 1000 + " s";
    }, 500);
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && open) { nextAt = 0; keepAwake(); } });
  window.addEventListener("online", () => { nextAt = 0; });
  async function keepAwake() { try { if (navigator.wakeLock && !wake) { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", () => { wake = null; }); } } catch (e) {} }
  function releaseWake() { try { wake && wake.release(); } catch (e) {} wake = null; }

  async function refresh() {
    if (busy) return;
    busy = true;
    nextAt = Date.now() + REFRESH_MS;
    try {
      const d = await load();
      const x = derive(d);
      pushHist(x);
      logChanges(d, last, x);
      render(d);
      $("err").hidden = true;
      lastOk = Date.now();
      setLive();
    } catch (e) {
      $("err").hidden = false;
      $("err").textContent = "Couldn't refresh: " + e.message + ". Showing the last data received; retrying automatically.";
      setLive(e.message);
    } finally {
      busy = false;
      nextAt = Date.now() + REFRESH_MS;
    }
  }

  // ---------------------------------------------------------------- render
  const TIER_COL = { standard: "#8fcdf0", business: "#e89ab5", vip: "#d9b679", afterparty: "#7fd1a8" };
  const EXTRA_COL = ["#b39ddb", "#f2a172", "#80cbc4", "#c5e1a5"];
  const colMap = {};
  const colOf = (k) => colMap[k] || (colMap[k] = TIER_COL[String(k).toLowerCase()] || EXTRA_COL[Object.keys(colMap).length % EXTRA_COL.length]);
  const TIER_ORDER = ["standard", "business", "vip", "afterparty"];
  const tierSort = (a, b) => { const ia = TIER_ORDER.indexOf(a.key.toLowerCase()), ib = TIER_ORDER.indexOf(b.key.toLowerCase()); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || b.sold - a.sold; };

  function bars(el, list, colour) {
    el.innerHTML = list.map((g) => {
      const c = colour(g);
      return `<div><div class="cathead"><div class="catname"><i class="sw" style="background:${c}"></i><span>${esc(g.key)}</span></div>
        <div class="catnum"><b>${fmt(g.used)}</b> / ${fmt(g.sold)} · ${pctTxt(g.used, g.sold)}</div></div>
        <div class="track"><div class="fill out" style="width:${Math.min(100, pct(g.used, g.sold))}%;background:${c}"></div><div class="fill in" style="width:${Math.min(100, pct(g.scanIn, g.sold))}%;background:${c}"></div></div>
        <div class="catmeta"><span>${fmt(g.scanIn)} inside</span><span>${fmt(g.scanOut)} out</span><span>${fmt(g.sold - g.used)} not arrived</span></div></div>`;
    }).join("") || '<div class="empty">No ticket categories found.</div>';
  }
  function flash(el, n) {
    if (!(n > 0)) return;
    el.textContent = "+" + n; el.classList.add("show");
    clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("show"), 6000);
  }

  function render(d, quiet) {
    const x = derive(d);
    const types = x.types.map((t) => fmt(t.sold) + " " + t.key.toLowerCase()).join(" · ");
    $("bMix").textContent = types;

    // KPIs (arrived = Used; inside = Scan In; out = Scan Out)
    $("kArr").textContent = fmt(x.arrived);
    $("kArrN").textContent = pctTxt(x.arrived, x.sold) + " of " + fmt(x.sold) + " tickets";
    if (lastX && !quiet) flash($("dArr"), x.arrived - lastX.arrived);
    $("kIn").textContent = fmt(x.inside);
    $("kInN").textContent = pctTxt(x.inside, x.arrived) + " of arrivals";
    $("kOut").textContent = fmt(x.out);
    $("kOutN").textContent = x.out ? "scanned out, may come back" : "nobody scanned out";
    $("kYet").textContent = fmt(x.yet);
    $("kYetN").textContent = pctTxt(x.yet, x.sold) + " of tickets · never scanned";
    const r5 = rate("a", 5), r1 = rate("a", 1);
    if (r5 == null) { $("kRate").textContent = "…"; $("kRateN").textContent = "measuring – needs about a minute"; }
    else if (r5 === 0) { $("kRate").textContent = "0"; $("kRateN").textContent = "no scans in the last 5 min"; }
    else { $("kRate").textContent = r5 < 10 ? r5.toFixed(1) : Math.round(r5); $("kRateN").textContent = "last 5 min · last 1 min: " + (r1 == null ? "–" : r1.toFixed(1)); }
    $("kRe").textContent = x.scansPer == null ? "–" : x.scansPer.toFixed(2);
    $("kReN").textContent = fmt(x.validated) + " scans · " + fmt(x.reactivated) + " reactivated";

    // Ring
    $("arcA").setAttribute("stroke-dashoffset", String(653.5 * (1 - Math.min(1, pct(x.arrived, x.sold) / 100))));
    $("arcI").setAttribute("stroke-dashoffset", String(552.9 * (1 - Math.min(1, pct(x.inside, x.sold) / 100))));
    $("rBig").textContent = fmt(x.arrived);
    $("rCap").innerHTML = esc(pctTxt(x.arrived, x.sold)) + " · of " + esc(fmt(x.sold)) + "<br>" + esc(fmt(x.inside)) + " inside now";

    bars($("tiers"), [...x.tiers].sort(tierSort), (g) => colOf(g.key));
    bars($("types"), x.types, (g) => (/valued/i.test(g.key) ? "#eef3f8" : "#8195a7"));

    renderFeed();
    renderAlerts(d, x);
    renderTimeline();
    renderChannels(x);
    renderScanners(d, x);
    renderNoShows(x);
    renderReentry(x);
    renderBreakdown(d, x);

    last = d; lastX = x;
    sendArena();
    // Post-event: switch to summary on its own once nothing has been scanned for 3 hours
    if (!autoSummaryDone && hist.length > 1) {
      autoSummaryDone = true;
      const lastArr = lastArrivalTime();
      if (lastArr && Date.now() - lastArr > 3 * 3600000 && !summary) { setSummary(true); return; }
    }
    if (summary) renderSummary(x);
  }

  function lastArrivalTime() {
    for (let i = hist.length - 1; i > 0; i--) if (hist[i].a > hist[i - 1].a) return hist[i].t;
    return null;
  }

  function renderFeed() {
    const el = $("feed");
    const items = feed.slice(-60).reverse();
    $("feedNote").textContent = feed.length ? "last change " + ago(feed[feed.length - 1].t) : "";
    if (!items.length) { el.innerHTML = '<div class="empty">New check-ins appear here as they happen.</div>'; return; }
    const word = { in: "arrived", out: "stepped out", back: "came back" };
    el.innerHTML = items.map((f) => `<div class="fi"><span class="ft">${esc(hm(f.t))}</span><span class="fd ${f.kind}">${f.kind === "out" ? "−" : "+"}${f.n}</span>
      <span class="fl">${esc(f.label)} <span class="fv">· ${word[f.kind]}${f.via ? " · " + esc(f.via) : ""}</span></span></div>`).join("");
  }

  function renderAlerts(d, x) {
    const list = [];
    const r = changeIn("r", 5);
    if (r != null && r >= 10) list.push(["", `<b>${fmt(r)} reactivations in the last 5 minutes.</b> Worth checking that tickets aren't being passed back out.`]);
    const v10 = changeIn("v", 10);
    if (v10 != null && v10 >= 5) {
      for (const u of d.users) {
        const s = scanSeen[u.name];
        if (s && s.t && Date.now() - s.t > 10 * 60000) list.push(["info", `<b>${esc(u.name)}</b> hasn't scanned for ${esc(ago(s.t).replace(" ago", ""))} while the other scanners are busy.`]);
      }
    }
    for (const t of x.tiers) {
      if (t.scanOut >= 20 && t.scanOut / Math.max(1, t.used) >= 0.25) list.push(["info", `<b>${fmt(t.scanOut)} of the ${fmt(t.used)} ${esc(t.key)} guests who arrived are outside right now</b> (${pctTxt(t.scanOut, t.used)}).`]);
    }
    if (lastOk && Date.now() - lastOk > 60000) list.unshift(["bad", `<b>No fresh data since ${esc(hms(lastOk))}.</b> The numbers below may be out of date.`]);
    $("alertCard").hidden = !list.length;
    $("alerts").innerHTML = list.map(([c, h]) => `<div class="al ${c}">${h}</div>`).join("");
  }

  // ---- timeline: arrived and inside over time, one day at a time
  function renderTimeline() {
    const wrap = $("chart");
    const days = daysOf(hist);
    const chips = $("days");
    if (!selDay || !days.some((dd) => dd.key === selDay)) selDay = days.length ? days[days.length - 1].key : null;
    chips.innerHTML = days.length > 1 ? days.map((dd) => `<button data-d="${dd.key}" class="${dd.key === selDay ? "on" : ""}">${esc(dayLbl(dd.key))}</button>`).join("") : "";
    chips.querySelectorAll("button").forEach((b) => (b.onclick = () => { selDay = b.dataset.d; renderTimeline(); }));

    const pts = hist.filter((s) => dayKey(s.t) === selDay);
    const live = hist._skip && dayKey(hist._skip.t) === selDay ? pts.concat([hist._skip]) : pts;
    const st = $("tStats");
    const pk = peak15(hist);
    const dayRow = days.map((dd) => `<div class="stat"><div class="sv">${fmt(dd.n)}${dd.gaps ? "+" : ""}</div><div class="sn">arrivals ${esc(dayLbl(dd.key))}${dd.gaps ? " · some while closed" : ""}</div></div>`).join("");
    st.innerHTML = `<div class="stat"><div class="sv">${pk ? fmt(pk.n) : "–"}</div><div class="sn">${pk ? "busiest 15 min · " + esc(hm(pk.from)) + "–" + esc(hm(pk.to)) + " " + esc(dayLbl(dayKey(pk.to))) : "busiest 15 min · needs the dashboard open during doors"}</div></div>` + (days.length ? dayRow : "");

    if (live.length < 2) {
      wrap.innerHTML = '<div class="empty">The timeline builds while this dashboard is open and is kept in this browser, so it survives reloads. Updates every ' + REFRESH_MS / 1000 + " s.</div>";
      return;
    }
    const W = Math.max(320, wrap.clientWidth || 900), H = 190, pl = 46, pr = 10, pt = 10, pb = 24;
    const t0 = live[0].t, t1 = Math.max(live[live.length - 1].t, t0 + 60000);
    const vMax = Math.max(1, ...live.map((s) => Math.max(s.a, s.i)));
    const vMin = Math.min(...live.map((s) => Math.min(s.a, s.i)));
    const nice = (v) => { const e = Math.pow(10, Math.floor(Math.log10(v))); const f = v / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e; };
    const step = nice(Math.max(1, (vMax - vMin) / 4));
    const lo = Math.floor(vMin / step) * step, hi = Math.ceil(vMax / step) * step || step;
    const X = (t) => pl + ((t - t0) / (t1 - t0)) * (W - pl - pr);
    const Y = (v) => pt + (1 - (v - lo) / Math.max(1, hi - lo)) * (H - pt - pb);
    let g = "";
    for (let v = lo; v <= hi + 1e-9; v += step) g += `<line class="gr" x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${pl - 6}" y="${Y(v) + 3.5}" text-anchor="end">${fmt(v)}</text>`;
    for (let i = 0; i <= 4; i++) { const t = t0 + ((t1 - t0) * i) / 4; g += `<text class="ax" x="${X(t)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === 4 ? "end" : "middle"}">${hm(t)}</text>`; }
    const path = (f) => live.map((s, i) => (i === 0 || s.t - live[i - 1].t > GAP_MS ? "M" : "L") + X(s.t).toFixed(1) + "," + Y(s[f]).toFixed(1)).join("");
    let gaps = "";
    for (let i = 1; i < live.length; i++) if (live[i].t - live[i - 1].t > GAP_MS) gaps += `<rect x="${X(live[i - 1].t)}" y="${pt}" width="${Math.max(1, X(live[i].t) - X(live[i - 1].t))}" height="${H - pt - pb}" fill="rgba(255,255,255,.03)"/>`;
    wrap.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Arrived and inside over time">${gaps}${g}
      <path d="${path("a")}" fill="none" stroke="var(--ice)" stroke-width="2" stroke-linejoin="round"/>
      <path d="${path("i")}" fill="none" stroke="var(--gold)" stroke-width="1.6" stroke-dasharray="4 3" stroke-linejoin="round"/>
      <line id="cx" y1="${pt}" y2="${H - pb}" stroke="rgba(255,255,255,.25)" visibility="hidden"/>
      <rect id="hit" x="${pl}" y="0" width="${W - pl - pr}" height="${H}" fill="transparent"/></svg><div class="tip" id="tip" hidden></div>`;
    const svg = wrap.querySelector("svg"), cx = wrap.querySelector("#cx"), tip = wrap.querySelector("#tip");
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      const tt = t0 + (((ev.clientX - r.left) / r.width) * W - pl) / (W - pl - pr) * (t1 - t0);
      let b = live[0];
      for (const s of live) if (Math.abs(s.t - tt) < Math.abs(b.t - tt)) b = s;
      cx.setAttribute("x1", X(b.t)); cx.setAttribute("x2", X(b.t)); cx.setAttribute("visibility", "visible");
      tip.hidden = false;
      tip.innerHTML = `${esc(hms(b.t))}<br><span style="color:var(--ice)">●</span> ${fmt(b.a)} arrived<br><span style="color:var(--gold)">●</span> ${fmt(b.i)} inside`;
      tip.style.left = Math.min(r.width - tip.offsetWidth - 4, Math.max(0, (X(b.t) / W) * r.width + 12)) + "px";
      tip.style.top = "6px";
    };
    const hit = wrap.querySelector("#hit");
    hit.addEventListener("pointermove", move);
    hit.addEventListener("pointerdown", move);
    hit.addEventListener("pointerleave", () => { cx.setAttribute("visibility", "hidden"); tip.hidden = true; });
  }

  function turnClass(p) { return p >= 90 ? "hi" : p < 75 ? "lo" : ""; }
  function renderChannels(x) {
    const rows = x.channels.map((c) => {
      const p = pct(c.used, c.sold);
      return `<tr><td>${esc(c.key)}<div class="bar"><i style="width:${Math.min(100, p)}%"></i></div></td><td class="n">${fmt(c.sold)}</td><td class="n">${fmt(c.used)}</td><td class="n">${fmt(c.sold - c.used)}</td><td class="n ${turnClass(p)}">${pctTxt(c.used, c.sold)}</td></tr>`;
    }).join("");
    $("chan").innerHTML = `<thead><tr><th>Channel</th><th class="n">Issued</th><th class="n">Came</th><th class="n">No-show</th><th class="n">Turnout</th></tr></thead><tbody>${rows}</tbody>`;
  }

  function renderScanners(d, x) {
    const el = $("scan");
    if (!d.users.length) { el.innerHTML = '<tbody><tr><td class="empty">No scanner activity yet.</td></tr></tbody>'; $("scanNote").textContent = ""; return; }
    const tot = Math.max(1, x.validated);
    const rows = [...d.users].sort((a, b) => b.validated - a.validated).map((u) => {
      const s = scanSeen[u.name];
      const act = s && s.t ? ago(s.t) : "–";
      return `<tr><td>${esc(u.name)}<div class="bar"><i style="width:${pct(u.validated, tot)}%"></i></div></td><td class="n">${fmt(u.validated)}</td><td class="n">${pctTxt(u.validated, tot)}</td><td class="n${u.reactivated ? " lo" : ""}">${fmt(u.reactivated)}</td><td class="n">${esc(act)}</td></tr>`;
    }).join("");
    el.innerHTML = `<thead><tr><th>Scanner</th><th class="n">Scans</th><th class="n">Share</th><th class="n">Reactivated</th><th class="n">Last scan</th></tr></thead><tbody>${rows}</tbody>
      <tfoot><tr class="tot"><td>Total</td><td class="n">${fmt(x.validated)}</td><td class="n">100%</td><td class="n">${fmt(x.reactivated)}</td><td></td></tr></tfoot>`;
    $("scanNote").textContent = d.users.length + " online · " + pctTxt(x.reactivated, x.validated) + " of scans were reactivations";
  }

  function renderNoShows(x) {
    $("nsNote").textContent = fmt(x.yet) + " tickets in " + x.noShows.length + " categories";
    if (!x.noShows.length) { $("ns").innerHTML = '<tbody><tr><td class="empty">Every ticket has been scanned.</td></tr></tbody>'; return; }
    $("ns").innerHTML = `<thead><tr><th>Category</th><th>Tier</th><th class="n">Not arrived</th><th class="n">Of sold</th></tr></thead><tbody>` +
      x.noShows.map((r) => `<tr><td>${esc(r.label)}<div class="id">${esc(r.section)}</div></td><td>${esc(r.group)}</td><td class="n">${fmt(r.sold - r.used)}</td><td class="n">${fmt(r.sold)}</td></tr>`).join("") + "</tbody>";
  }

  function renderReentry(x) {
    const tiers = [...x.tiers].sort(tierSort);
    $("re").innerHTML = `<thead><tr><th>Tier</th><th class="n">Arrived</th><th class="n">Inside</th><th class="n">Out now</th><th class="n">Out %</th></tr></thead><tbody>` +
      tiers.map((t) => `<tr><td><i class="sw" style="display:inline-block;margin-right:8px;background:${colOf(t.key)}"></i>${esc(t.key)}</td><td class="n">${fmt(t.used)}</td><td class="n">${fmt(t.scanIn)}</td><td class="n">${fmt(t.scanOut)}</td><td class="n${pct(t.scanOut, t.used) >= 25 ? " lo" : ""}">${pctTxt(t.scanOut, t.used)}</td></tr>`).join("") +
      `</tbody><tfoot><tr class="tot"><td>All</td><td class="n">${fmt(x.arrived)}</td><td class="n">${fmt(x.inside)}</td><td class="n">${fmt(x.out)}</td><td class="n">${pctTxt(x.out, x.arrived)}</td></tr></tfoot>`;
    const extra = Math.max(0, x.validated - x.arrived);
    $("reStats").innerHTML =
      `<div class="stat"><div class="sv">${x.scansPer == null ? "–" : x.scansPer.toFixed(2)}</div><div class="sn">scans per attendee</div></div>` +
      `<div class="stat"><div class="sv">${fmt(extra)}</div><div class="sn">scans beyond first entry</div></div>` +
      `<div class="stat"><div class="sv">${fmt(x.reactivated)}</div><div class="sn">reactivated tickets</div></div>`;
  }

  function renderBreakdown(d, x) {
    let h = `<thead><tr><th>Category</th><th class="n">Sold</th><th class="n">Arrived</th><th class="n">Inside</th><th class="n">Out</th><th class="n">Not arrived</th><th class="n">%</th></tr></thead><tbody>`;
    const line = (cls, name, g) => `<tr class="${cls}"><td>${name}</td><td class="n">${fmt(g.sold)}</td><td class="n">${fmt(g.used)}</td><td class="n">${fmt(g.scanIn)}</td><td class="n">${fmt(g.scanOut)}</td><td class="n">${fmt(g.sold - g.used)}</td><td class="n ${turnClass(pct(g.used, g.sold))}">${pctTxt(g.used, g.sold)}</td></tr>`;
    for (const sec of x.types) {
      h += `<tr class="sec"><td colspan="7">${esc(sec.key)} · ${fmt(sec.used)} / ${fmt(sec.sold)} arrived</td></tr>`;
      const rows = d.rows.filter((r) => r.section === sec.key);
      const groups = [...new Set(rows.map((r) => r.group))];
      for (const gname of groups) {
        const gr = rows.filter((r) => r.group === gname);
        h += line("grp", `<i class="sw" style="display:inline-block;margin-right:8px;background:${colOf(gname)}"></i>` + esc(gname), gr.reduce(add, blank()));
        for (const r of gr) h += line("ind", esc(r.label), r);
      }
      const pt = d.sectionTotals[sec.key];
      if (pt && (pt.sold !== sec.sold || pt.used !== sec.used)) h += `<tr><td colspan="7" class="muted">Platinumlist's own ${esc(sec.key)} total reads ${fmt(pt.used)} / ${fmt(pt.sold)}.</td></tr>`;
    }
    h += "</tbody><tfoot>" + line("tot", "All tickets", x.tot) + "</tfoot>";
    $("bd").innerHTML = h;
  }

  function renderSummary(x) {
    const pk = peak15(hist);
    const days = daysOf(hist);
    const busiest = days.slice().sort((a, b) => b.n - a.n)[0];
    const ch = x.channels.filter((c) => c.sold >= 10).map((c) => Object.assign({ p: pct(c.used, c.sold) }, c)).sort((a, b) => b.p - a.p);
    const vip = x.tiers.find((t) => /vip/i.test(t.key));
    const cell = (v, n) => `<div><div class="sv">${v}</div><div class="sn">${n}</div></div>`;
    $("sumGrid").innerHTML =
      cell(esc(pctTxt(x.arrived, x.sold)), `turnout · ${fmt(x.arrived)} of ${fmt(x.sold)} tickets`) +
      cell(fmt(x.yet), `no-shows across ${x.noShows.length} categories`) +
      (vip ? cell(esc(pctTxt(vip.used, vip.sold)), `${esc(vip.key)} turnout · ${fmt(vip.used)} of ${fmt(vip.sold)}`) : "") +
      cell(pk ? fmt(pk.n) : "–", pk ? `busiest 15 min · ${esc(hm(pk.from))}–${esc(hm(pk.to))} ${esc(dayLbl(dayKey(pk.to)))}` : "busiest 15 min · not recorded (dashboard wasn't open during doors)") +
      (busiest && days.length > 1 ? cell(fmt(busiest.n), `arrivals on ${esc(dayLbl(busiest.key))}, the busiest day`) : "") +
      (ch.length ? cell(esc(pctTxt(ch[0].used, ch[0].sold)), `best channel turnout · ${esc(ch[0].key)}`) : "") +
      (ch.length > 1 ? cell(esc(pctTxt(ch[ch.length - 1].used, ch[ch.length - 1].sold)), `lowest channel turnout · ${esc(ch[ch.length - 1].key)}`) : "") +
      cell(x.scansPer == null ? "–" : x.scansPer.toFixed(2), `scans per attendee · ${fmt(x.reactivated)} reactivations`);
    const la = lastArrivalTime();
    $("sumNote").textContent = la ? "last arrival seen " + ago(la) : "";
  }

  function downloadCsv(kind, rows) {
    const cols = ["Section", "Tier", "Category", "Ticket type ID", "Channel", "Sold", "Arrived", "Inside now", "Out now", "Not arrived", "Arrival %"];
    const q = (v) => (/[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
    const lines = [cols.join(",")].concat(rows.map((r) => [r.section, r.group, r.name, r.id, r.channel, r.sold, r.used, r.scanIn, r.scanOut, r.sold - r.used, r.sold ? (pct(r.used, r.sold)).toFixed(1) : ""].map(q).join(",")));
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    const slug = (location.pathname.match(/event-tickets\/\d+\/([^/]+)/) || [])[1] || "event";
    a.href = URL.createObjectURL(blob);
    a.download = slug + "-" + kind + "-" + dayKey(Date.now()) + ".csv";
    root.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  window.addEventListener("resize", () => { if (open && hist.length > 1) renderTimeline(); });
  setOpen(true);
})();
