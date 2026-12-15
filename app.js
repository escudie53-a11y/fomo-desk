// Desk app: plan B. Reads #d={DATA_PATH} once, keeps it in localStorage, polls the data JSON every 15s. Read-only.
(function () {
  "use strict";
  const POLL_S = 15, STALE_S = 15 * 60;
  const NOTE = "Changes go through Telegram or Grok Bot chat for now";
  // a bot is alive when its heartbeat is within 120s of the snapshot (a stale snapshot shows the offline row)
  const alive = (st, hb) => !!(st && hb && st.ts - hb < 120 && Date.now() / 1000 - st.ts < 900);
  // never claim a verification that did not happen: only a LIVE click result 'filled' (live_orders.verified) counts
  const verifyText = (o, mode) => o.verified ? "verified" : mode === "PAPER" ? "PAPER · not verified" : o.status === "clicking" ? "waiting for click result" : "not verified";
  const COLORS = { scanner: "#64d2ff", analyst: "#ffd60a", brain: "#bf5af2", executor: "#00d35a", risk: "#ff6b9a" };
  const NAMES = { scanner: "Scanner", analyst: "Analyst", brain: "Brain", executor: "Executor", risk: "Risk" };
  const LAYERS = ["Mint authority", "Freeze authority", "Dev wallet", "Top 10", "Liquidity", "Pool age", "Bundles", "Delegations"];

  // ---- route + data path ----
  const hp = new URLSearchParams(location.hash.slice(1));
  if (hp.get("d")) localStorage.setItem("deskDataPath", hp.get("d"));
  const DP = localStorage.getItem("deskDataPath");
  const BASE = DP ? "d/" + encodeURIComponent(DP) + "/" : null;
  const S = { tab: hp.get("screen") && ["home", "bots", "activity", "account"].includes(hp.get("screen")) ? hp.get("screen") : "home",
              push: null, state: null, chart: null, activity: null, coins: {}, lastOk: null, err: null, retryAt: 0, range: "ALL",
              query: "", prevBalance: null, chartAnim: 0 };
  if (hp.get("screen") === "audit" && hp.get("coin")) S.push = { type: "audit", mint: hp.get("coin") };
  if (hp.get("screen") === "coin" && hp.get("coin")) S.push = { type: "coin", mint: hp.get("coin") };

  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (v, sign) => v == null ? "—" : (sign && v > 0 ? "+" : v < 0 ? "-" : "") + "$" + Math.abs(v).toFixed(2);
  const pct = (v) => v == null ? "—" : (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
  const price = (v) => v == null ? "—" : v >= 1 ? "$" + v.toFixed(4) : "$" + v.toPrecision(4);
  const compact = (v) => v == null ? "—" : v >= 1e6 ? "$" + (v / 1e6).toFixed(2) + "M" : v >= 1e3 ? "$" + (v / 1e3).toFixed(1) + "K" : "$" + v.toFixed(0);
  const hhmm = (ts) => ts ? new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—";
  const ago = (ts) => { if (!ts) return "—"; const m = (Date.now() / 1000 - ts) / 60; return m < 60 ? Math.max(0, Math.round(m)) + "m" : m < 1440 ? Math.round(m / 60) + "h" : Math.round(m / 1440) + "d"; };
  const short = (m) => m ? m.slice(0, 4) + "…" + m.slice(-4) : "";
  const fomoLink = (link, label) => link ? `<a class="fomo" href="${esc(link)}" target="_blank" rel="noopener">${label || "Open on FOMO"}</a>` : "";
  const reduce = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  function toast(t) { const el = $("#toast"); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, 1800); }

  // ---- fetch ----
  async function getJSON(name) {
    const r = await fetch(BASE + name + "?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }
  async function poll() {
    if (!BASE) { S.err = "no-path"; render(); return; }
    try {
      const [st, ch, ac] = await Promise.all([getJSON("state.json"), getJSON("chart.json"), getJSON("activity.json")]);
      const grew = S.chart && ch.points && S.chart.points && ch.points.length > S.chart.points.length;
      S.prevBalance = S.state ? S.state.value : null;
      S.state = st; S.chart = ch; S.activity = ac; S.lastOk = Date.now();
      S.err = (Date.now() / 1000 - st.ts > STALE_S) ? "stale" : null;
      if (grew) S.chartAnim = performance.now();
      if (S.push && S.push.mint) await loadCoin(S.push.mint, true);
      else if (S.tab === "home") { const m = pickCoin(st); if (m && S.coinTried[m]) { try { S.coins[m] = await getJSON("coin/" + encodeURIComponent(m) + ".json"); } catch (e) {} } }
    } catch (e) {
      S.err = "offline";
    }
    S.retryAt = Date.now() + POLL_S * 1000;
    render();
  }
  async function loadCoin(mint, quiet) {
    try { S.coins[mint] = await getJSON("coin/" + encodeURIComponent(mint) + ".json"); }
    catch (e) { if (!S.coins[mint]) S.coins[mint] = { error: true }; }
    if (!quiet) render();
  }
  setInterval(() => { if (S.err === "offline" || S.err === "stale") { const el = $("#errn"); if (el) el.textContent = Math.max(0, Math.ceil((S.retryAt - Date.now()) / 1000)); } }, 1000);

  // ---- pieces ----
  function errorRow() {
    if (!S.err) return "";
    if (S.err === "no-path") return `<div class="err">No data link yet · open the app once from the link with #d=…</div>`;
    const last = S.lastOk ? new Date(S.lastOk).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "never";
    const lastData = S.state ? hhmm(S.state.ts) : last;
    return `<div class="err">Desk offline · retrying in <span id="errn">${Math.max(0, Math.ceil((S.retryAt - Date.now()) / 1000))}</span>s · last update ${esc(S.err === "stale" ? lastData : last)}</div>`;
  }
  function badge() { return S.state && S.state.mode === "LIVE" ? "" : `<span class="badge">PAPER</span>`; }
  function odometer(value) {
    const str = money(value);
    const prev = S.prevBalance != null ? money(S.prevBalance) : str;
    let html = "", stagger = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (!/[0-9]/.test(ch)) { html += `<span>${esc(ch)}</span>`; continue; }
      const from = /[0-9]/.test(prev[i] || "") && prev.length === str.length ? +prev[i] : +ch;
      const delay = reduce() ? 0 : (stagger++) * 30;
      html += `<span class="d" data-from="${from}" data-to="${ch}" style="--delay:${delay}ms"><span style="transform:translateY(-${from * 10}%);transition-delay:${delay}ms">${[0,1,2,3,4,5,6,7,8,9].map(n => "<div>" + n + "</div>").join("")}</span></span>`;
    }
    return `<div class="odo">${html}</div>`;
  }
  function rollDigits() {
    document.querySelectorAll(".odo .d").forEach(d => {
      const inner = d.firstElementChild, to = +d.dataset.to;
      requestAnimationFrame(() => requestAnimationFrame(() => { inner.style.transform = "translateY(-" + to * 10 + "%)"; }));
    });
  }
  function skelHome() {
    return `<div class="skel" style="height:52px;margin-top:8px"></div><div class="skel" style="height:74px;margin-top:10px;width:70%"></div>
      <div class="skel" style="height:220px;margin-top:14px"></div><div class="skel" style="height:44px;margin-top:8px"></div>
      <div class="skel" style="aspect-ratio:16/9;margin-top:12px;border-radius:22px"></div>
      <div class="skel" style="height:168px;margin-top:22px;border-radius:22px"></div>`;
  }
  function skelList(n) { return Array.from({ length: n }, () => `<div class="skel" style="height:60px;margin:8px 0"></div>`).join(""); }

  function actRow(a) {
    const kind = a.kind;
    const color = kind === "bought" ? "var(--blue)" : kind === "sold" ? "var(--green)" : kind === "stopped" ? "var(--red)" : "var(--card2)";
    const icon = kind === "bought" ? "↓" : kind === "sold" ? "↑" : kind === "stopped" ? "×" : "–";
    const right = kind === "rejected" ? "Skipped" : esc(a.value || "");
    const vcls = kind === "sold" ? "up" : kind === "stopped" ? "down" : kind === "rejected" ? "muted" : "";
    const sub = kind === "rejected" ? (NAMES[a.bot] || a.bot) + " · " + (a.value || "") : (a.subtitle || "");
    const tap = a.mint ? `data-open="${kind === "rejected" ? "audit" : "coin"}" data-mint="${esc(a.mint)}"` : "";
    return `<div class="row" ${tap}><div class="ic" style="background:${color}">${icon}</div>
      <div class="mid"><div class="t">${esc(a.title)}</div><div class="s">${esc(sub)}</div></div>
      <div class="v"><div class="${vcls}">${right}</div>${fomoLink(a.link)}</div></div>`;
  }

  function nav(title, opts) {
    opts = opts || {};
    const unseen = S.activity && S.activity.length && S.activity[0].ts > +(localStorage.getItem("deskSeen") || 0);
    if (opts.back) return `<div class="nav"><button class="back" data-back>‹ Back</button><div class="title" style="justify-content:center">${esc(title)}</div><div style="width:64px"></div></div>`;
    return `<div class="nav">
      <button class="icon-btn" data-tabgo="account" aria-label="Account"><span class="avatar">${esc(((S.state && S.state.account && S.state.account.fomoHandle) || "D")[0].toUpperCase())}</span></button>
      <div class="title">${esc(title)} <span class="chev">›</span></div>
      <button class="icon-btn" data-search aria-label="Search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/></svg></button>
      <button class="icon-btn" data-tabgo="activity" aria-label="Activity"><svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>${unseen ? '<span class="dot"></span>' : ""}</button>
    </div>`;
  }

  function botCard(k, b) {
    const name = `<div class="botname"><span class="sw" style="background:${COLORS[k]}"></span>${NAMES[k]}</div>`;
    if (!b) return `<div class="botcard">${name}<div class="botcount ter">—</div></div>`;
    let body = "";
    if (k === "scanner") {
      body = `<div class="botcount">${esc(b.label)}</div><div class="feed">${(b.decisions || []).slice(0, 4).map(d =>
        d.verdict === "kill" ? `<span class="killed">${esc(d.symbol || short(d.mint))} · ${esc(d.reason)}</span>` : `<span>${esc(d.symbol || short(d.mint))} → Analyst</span>`).join("") || '<span class="ter">No pools yet</span>'}</div>`;
    } else if (k === "analyst") {
      const sc = b.lastScore;
      const ring = sc == null ? "" : `<svg class="ring" viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" fill="none" stroke="#2c2c2e" stroke-width="4"/>
        <circle cx="18" cy="18" r="15" fill="none" stroke="${sc >= 70 ? "#00d35a" : "#ff453a"}" stroke-width="4" stroke-dasharray="${(sc / 100 * 94.2).toFixed(1)} 94.2" transform="rotate(-90 18 18)" stroke-linecap="round"/>
        <text x="18" y="22" text-anchor="middle" fill="#fff" font-size="10" font-weight="700">${sc}</text></svg>`;
      const strips = Array.from({ length: 8 }, (_, i) => { const p = (b.strips || [])[i]; return `<i class="${p === 1 ? "g" : p === 0 ? "r" : ""}"></i>`; }).join("");
      body = `<div class="botcount">${esc(b.label)}</div><div class="strips">${strips}</div>
        <div style="display:flex;align-items:center;justify-content:space-between">${ring}<span class="muted" style="font-size:14px">${b.social === "off" ? "Social: off" : "Social +" + (b.lastSocialPts || 0)}</span></div>`;
    } else if (k === "brain") {
      body = `<div class="botcount">Sizing</div><div style="font-size:17px">${b.last ? money(b.last.usd) + " · " + (b.last.pct == null ? "—" : b.last.pct + "% of cash") : '<span class="ter">Nothing sized yet</span>'}</div>
        <div class="feed" style="margin-top:6px"><span>${b.fullScore}+ = full size</span><span>under ${b.fullScore} = half size</span></div>`;
    } else if (k === "executor") {
      body = `<div class="botcount">${esc(b.label)}</div><div class="bar">${esc(b.bar || "Idle")}</div>`;
    } else if (k === "risk") {
      body = `<div class="botcount">${esc(b.label)}</div><div style="display:flex;gap:6px"><span class="pill red mono">stop -${b.stopPct}%</span><span class="pill green mono">trail ${b.trailPct}%</span></div>`;
    }
    return `<div class="botcard" data-tabgo="bots">${name}${body}</div>`;
  }


  // ================= redesign: dense dashboard (visual only, same published JSON) =================
  const BOTS = ["scanner", "analyst", "brain", "executor", "risk"];
  Object.assign(S, { agentsTab: "agents", balTab: "balance", selCoin: null, coinTried: {} });
  const hms = (ts) => ts ? new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) : "—";
  const dstr = (ts) => ts ? new Date(ts * 1000).toLocaleDateString([], { weekday: "short", day: "2-digit", month: "short", year: "numeric" }) : "—";
  const symOf = (x) => ((x && (x.symbol || "")) || "").trim();
  const setting = (st, g, k) => { const it = ((st.settings || {})[g] || []).find(x => x.key === k); return it ? it.value : null; };
  const acts = () => Array.isArray(S.activity) ? S.activity : (S.activity && S.activity.rows) || [];
  const botsOf = (st) => st.bots || {};
  const parseUsd = (v) => { const m = /([+-]?)\$\s*([0-9]+(?:\.[0-9]+)?)/.exec(v || ""); return m ? (m[1] === "-" ? -1 : 1) * parseFloat(m[2]) : null; };
  function closedTrades() {  // real exits only: sold / stopped rows from activity.json
    return acts().filter(a => a.kind === "sold" || a.kind === "stopped").map(a => Object.assign({}, a, { pnl: parseUsd(a.value) }));
  }
  function ordersOf(st) {
    const seen = new Set(), out = [];
    ["executor", "brain", "risk"].forEach(k => ((botsOf(st)[k] || {}).decisions || []).forEach(o => {
      const id = o.id != null ? "id" + o.id : [o.ts, o.mint, o.side].join("|");
      if (!seen.has(id)) { seen.add(id); out.push(o); }
    }));
    return out.sort((a, b) => b.ts - a.ts);
  }
  function pickCoin(st) {
    if (S.selCoin) return S.selCoin;
    const p = (st.positions || [])[0]; if (p) return p.mint;
    if (st.lastOrder && st.lastOrder.mint) return st.lastOrder.mint;
    const a = acts().find(x => x.mint); if (a) return a.mint;
    const an = ((botsOf(st).analyst || {}).decisions || [])[0]; if (an) return an.mint;
    return null;
  }
  function coinMeta(st, mint) {
    const c = S.coins[mint];
    if (c && !c.error && c.coin && (c.coin.symbol || c.coin.name)) return c.coin.symbol || c.coin.name;
    const all = [].concat(...BOTS.map(k => (botsOf(st)[k] || {}).decisions || []), st.positions || [], st.waiting || []);
    const hit = all.find(x => x.mint === mint && symOf(x));
    if (hit) return symOf(hit);
    const a = acts().find(x => x.mint === mint && x.title);
    return a ? a.title.split(" ").slice(1).join(" ") : short(mint);
  }
  async function ensureCoin(mint) {
    if (!mint || S.coinTried[mint]) return;
    S.coinTried[mint] = 1;
    try { S.coins[mint] = await getJSON("coin/" + encodeURIComponent(mint) + ".json"); } catch (e) { if (!S.coins[mint]) S.coins[mint] = { error: true }; }
    render();
  }

  function dashHeader(st) {
    const running = BOTS.filter(k => alive(st, (st.heartbeats || {})[k])).length;
    const live = st.mode === "LIVE";
    const scans = (botsOf(st).scanner || {});
    const blocked = (scans.decisions || []).filter(d => d.verdict === "kill").length;
    const closed = closedTrades();
    const wins = closed.filter(t => t.pnl != null && t.pnl > 0).length;
    const known = closed.filter(t => t.pnl != null).length;
    const ex = botsOf(st).executor || {};
    const start = st.night && st.night.startCash;
    return `<div class="dh"><div class="dh-top">
      <div class="dh-brand"><div class="dh-logo">◎</div><div>
        <div class="dh-title">Fomo <b>Desk</b></div>
        <div class="dh-status"><span>${esc(dstr(st.ts))}</span><span class="${live ? "live" : "paper"}">● ${esc(st.mode || "—")}</span>
          <span>${running}/5 agents ${running ? "online" : '<span class="off">offline</span>'}</span><span>chain <b style="color:var(--text)">Solana</b></span>
          <span>updated ${hms(st.ts)}</span></div></div></div>
      <div class="dh-bal"><div class="big num">${odometer(st.value)}</div>
        <div class="sub2">${st.multiple != null ? st.multiple.toFixed(2) + "x" : "—"} from ${money(start)} · ${ex.count != null ? ex.count : "—"} trades</div></div>
    </div>
    <div class="dh-stats">
      <span class="mode">mode<span class="modepill ${live ? "live" : "paper"}">${esc(st.mode || "—")}</span></span>
      <span>account<b>${money(st.value)}</b></span><span>cash<b>${money(st.cash)}</b></span>
      <span>today<b class="${(st.todayPct || 0) >= 0 ? "up" : "down"}">${pct(st.todayPct)}</b></span>
      <span>win rate<b>${known ? Math.round(100 * wins / known) + "%" : "—"}</b></span>
      <span>trades<b>${ex.count != null ? ex.count : "—"}</b></span>
      <span>open<b>${(st.positions || []).length}</b></span>
      <span>scanned<b>${scans.count != null ? scans.count : "—"}</b></span>
      <span>killed<b class="${blocked ? "down" : ""}">${scans.decisions ? blocked : "—"}</b></span>
      <span>lane<b>${esc(st.lane || "—")}</b></span>
    </div></div>`;
  }

  function ticker(st) {
    const items = [];
    (st.positions || []).forEach(p => { const ch = p.price && p.entry_price ? 100 * (p.price / p.entry_price - 1) : null;
      items.push(`<span class="tick"><b>${esc(symOf(p) || short(p.mint))}</b><span class="${ch == null ? "" : ch >= 0 ? "p" : "k"}">${ch == null ? "open" : pct(ch)}</span><span>open</span></span>`); });
    (st.waiting || []).forEach(w => items.push(`<span class="tick"><b>${esc(symOf(w) || short(w.mint))}</b><span class="w">waiting ${money(w.sizeUsd)}</span></span>`));
    ((botsOf(st).scanner || {}).decisions || []).forEach(d => items.push(
      `<span class="tick"><b>${esc(symOf(d) || short(d.mint))}</b><span>liq ${compact(d.liquidity_usd)}</span><span class="${d.verdict === "kill" ? "k" : "p"}">${d.verdict === "kill" ? "✕ kill" : "✓ pass"}</span></span>`));
    if (!items.length) return `<div class="ticker"><div class="none">No coins scanned yet this session</div></div>`;
    const row = items.join("");
    return `<div class="ticker"><div class="track">${row}${items.length > 3 ? row : ""}</div></div>`;
  }

  const panel = (cls, title, tabs, right, body) => `<section class="p ${cls}"><div class="p-h"><span class="t">${title}</span>${tabs || ""}<span class="r">${right || ""}</span></div><div class="p-b">${body}</div></section>`;
  const tabsOf = (kind, list, cur) => `<span class="tabs">${list.map(([k, l]) => `<button class="${cur === k ? "on" : ""}" data-dtab="${kind}:${k}">${l}</button>`).join("")}</span>`;
  const empty = (t) => `<div class="pe">${esc(t)}</div>`;

  function agentsPanel(st) {
    const running = BOTS.filter(k => alive(st, (botsOf(st)[k] || {}).heartbeat)).length;
    let body;
    if (S.agentsTab === "log") {
      const rows = BOTS.flatMap(k => ((botsOf(st)[k] || {}).decisions || []).map(d => Object.assign({ bot: k }, d))).sort((a, b) => b.ts - a.ts).slice(0, 30);
      body = rows.length ? `<div class="aglog">${rows.map(d => `<div class="lr"><span class="ter">${hms(d.ts)}</span><span><b style="color:${COLORS[d.bot]}">${d.bot.toUpperCase()}</b> ${esc(symOf(d) || short(d.mint))} · ${esc(d.verdict || d.status || (d.pass ? "pass" : d.reason) || "")}${d.score != null ? " · score " + d.score : ""}</span></div>`).join("")}</div>` : empty("No decisions yet");
    } else {
      body = `<div class="agents">${BOTS.map(k => {
        const b = botsOf(st)[k] || {}, ok = alive(st, b.heartbeat);
        const age = b.heartbeat ? Math.max(0, Math.round(st.ts - b.heartbeat)) + "s ago" : "no heartbeat";
        let l = b.label || "";
        if (k === "brain") l = b.last ? money(b.last.usd) + " · " + (b.last.pct == null ? "—" : b.last.pct + "%") + " " + (symOf(b.last) || "") : "nothing sized yet";
        if (k === "analyst" && b.lastScore != null) l += " · last " + b.lastScore;
        if (k === "risk") l += " · stop -" + b.stopPct + "%";
        if (k === "executor" && b.bar) l += " · " + b.bar;
        const strips = k === "analyst" ? `<div class="mini">${Array.from({ length: 8 }, (_, i) => { const p = (b.strips || [])[i]; return `<i class="${p === 1 ? "g" : p === 0 ? "r" : ""}"></i>`; }).join("")}</div>` : "";
        return `<div class="ag" style="--c:${COLORS[k]}" data-tabgo="bots"><div class="n">${NAMES[k]}<span class="d ${ok ? "" : "x"}"></span></div>
          <div class="l">${esc(l)}</div><div class="h">${ok ? "running" : "stale"} · ${age}</div>${strips}</div>`;
      }).join("")}</div>`;
    }
    return panel("c5", "", tabsOf("agents", [["agents", "Agents"], ["log", "Log"]], S.agentsTab), running + " running", body);
  }

  function balancePanel(st) {
    const closed = closedTrades();
    const realized = closed.filter(t => t.pnl != null).reduce((s, t) => s + t.pnl, 0);
    const right = S.balTab === "equity" ? "realized " + (closed.length ? money(realized, true) : "$0.00") : "cash " + money(st.cash);
    return panel("c4", "", tabsOf("bal", [["balance", "Balance"], ["equity", "Equity"], ["goal", "Goal"]], S.balTab), right,
      `<div class="bal-big num">${money(S.balTab === "equity" ? realized : st.value)}</div><div class="bal-sub">${S.balTab === "equity" ? "realized PnL · " + closed.length + " closed trades" : `<span class="${(st.todayPct || 0) >= 0 ? "up" : "down"}">${pct(st.todayPct)}</span> since session start ${money(st.night && st.night.startCash)}`}</div>
       <canvas class="balchart" id="balchart"></canvas>`);
  }

  function goalPanel(st) {
    const start = st.night && st.night.startCash, lim = setting(st, "risk", "night_loss_stop_pct");
    const stop = setting(st, "risk", "stop_pct");
    const loss = start != null && st.value != null ? Math.max(0, start - st.value) : null;
    const budget = start != null && lim != null ? start * lim / 100 : null;
    const used = loss != null && budget ? Math.min(100, 100 * loss / budget) : 0;
    const body = `<div class="goal-big">${lim != null ? lim + "%" : "—"}</div><div class="goal-l">session loss limit${budget != null ? " · " + money(budget) + " of " + money(start) : ""}</div>
      <div class="gbar"><i style="width:${used.toFixed(1)}%"></i></div>
      <div class="grow"><span>loss so far</span><b class="${loss ? "down" : ""}">${loss == null ? "—" : money(loss)}</b></div>
      <div class="grow"><span>limit used</span><b>${budget ? used.toFixed(0) + "%" : "—"}</b></div>
      <div class="grow"><span>per-trade stop</span><b class="down">${stop != null ? "-" + stop + "%" : "—"}</b></div>
      <div class="grow"><span>session</span><b>${esc((st.night && st.night.label) || "—")}</b></div>
      <div class="grow"><span>started</span><b>${hms(st.night && st.night.startedAt)}</b></div>
      ${st.noMoreBuys ? '<div class="grow"><span>buys</span><b class="down">stopped</b></div>' : ""}`;
    return panel("c3", "<i>◎</i> Goal", "", "risk rules", body);
  }

  function coinPanel(st) {
    const mint = pickCoin(st);
    if (!mint) return panel("c8", "<i>◎</i> Chart", "", "", empty("No coin chart yet · appears when a coin is audited or traded"));
    const c = S.coins[mint];
    const head = (extra) => `<div class="coin-top"><span class="sym" data-open="coin" data-mint="${esc(mint)}">${esc(coinMeta(st, mint))}</span>${extra || ""}</div>`;
    if (!c) { ensureCoin(mint); return panel("c8", "<i>◎</i> Chart", "", "1m", head() + `<div class="skel" style="height:200px;margin-top:6px"></div>`); }
    if (c.error) return panel("c8", "<i>◎</i> Chart", "", "1m", head() + empty("No chart data published for this coin"));
    const p = c.position;
    const link = c.link ? ` <a class="fomo" style="color:var(--blue);text-transform:none" href="${esc(c.link)}" target="_blank" rel="noopener">FOMO ↗</a>` : "";
    const extra = `<span>price<b>${price(c.price)}</b></span><span>MC<b>${compact(c.marketCap)}</b></span><span>liq<b>${compact(c.liquidityUsd)}</b></span>
      <span>holders<b>${c.holders == null ? "—" : c.holders}</b></span><span>audit<b>${c.greens}/8</b></span>${c.score && c.score.score != null ? `<span>score<b>${c.score.score}</b></span>` : ""}${link}`;
    const posLine = p ? `<div class="pos-row"><span>${p.closed_at ? "closed · " + esc(p.exit_reason || "") : "your position"} · ${money(p.size_usd)} in</span>
        <span>entry ${price(p.entry_price)} · stop <span style="color:var(--orange)">${price(p.stop_price)}</span>${p.pnl_usd != null ? " · " + money(p.pnl_usd, true) : ""}</span></div>` : "";
    return panel("c8", "<i>◎</i> Chart", `<span class="tabs"><button class="on">1m candles</button></span>`, (c.candles || []).length + " candles",
      head(extra) + `<canvas class="coinch" id="coinch"></canvas>` + posLine);
  }

  function tradesPanel(st) {
    const rows = acts().filter(a => ["bought", "sold", "stopped"].includes(a.kind)).slice(0, 25);
    const pos = st.positions || [];
    const body = (pos.length ? pos.map(p => { const ch = p.price && p.entry_price ? 100 * (p.price / p.entry_price - 1) : null;
        return `<div class="pos-row" data-open="coin" data-mint="${esc(p.mint)}"><span><span class="tag buy">OPEN</span> ${esc(symOf(p) || short(p.mint))} · ${money(p.size_usd)}</span><span class="${ch == null ? "" : ch >= 0 ? "up" : "down"}">${ch == null ? "—" : pct(ch)}</span></div>`; }).join("") : "")
      + (rows.length ? `<table class="tb"><tr><th>time</th><th>event</th><th>coin</th><th class="rr">value</th></tr>${rows.map(a =>
        `<tr data-open="coin" data-mint="${esc(a.mint)}"><td class="ter">${hms(a.ts)}</td><td><span class="tag ${a.kind === "bought" ? "buy" : "sell"}">${a.kind.toUpperCase()}</span></td>
         <td>${esc((a.title || "").split(" ").slice(1).join(" "))}</td><td class="rr ${a.kind === "sold" ? "up" : a.kind === "stopped" ? "down" : ""}">${esc(a.value || "")}</td></tr>`).join("")}</table>` : "");
    return panel("c4", "Trades", "", rows.length + " events", body || empty("No trades yet"));
  }

  function roleOf(a) {
    const b = (a.bot || "").toLowerCase();
    if (a.kind === "stopped") return ["GUARD", "var(--pink)"];
    if (b === "scanner") return ["SCANNER", COLORS.scanner];
    if (b === "analyst") return ["ANALYST", COLORS.analyst];
    if (b === "brain") return ["BRAIN", COLORS.brain];
    if (b === "risk") return ["GUARD", COLORS.risk];
    if (b === "executor") return [a.kind === "sold" && /trail/i.test(a.subtitle || "") ? "TRAIL" : "EXECUTOR", COLORS.executor];
    return [(b || "desk").toUpperCase(), "var(--sec)"];
  }
  function logPanel() {
    const rows = acts().slice(0, 60);
    const body = rows.length ? `<div class="log">${rows.map(a => { const [r, col] = roleOf(a);
      return `<div class="lr" ${a.mint ? `data-open="${a.kind === "rejected" ? "audit" : "coin"}" data-mint="${esc(a.mint)}"` : ""}><span class="ts">${hms(a.ts)}</span><span class="role" style="color:${col}">${r}</span>
        <span class="msg"><span style="color:var(--text)">${esc(a.title)}</span> · ${esc(a.kind === "rejected" ? a.value || "" : a.subtitle || "")}</span>
        <span class="v ${a.kind === "sold" ? "up" : a.kind === "stopped" ? "down" : "ter"}">${a.kind === "rejected" ? "skipped" : esc(a.value || "")}</span></div>`; }).join("")}</div>` : empty("Nothing yet this session");
    return panel("c6", "Agents", `<span class="tabs"><button class="on">Log</button></span>`, rows.length + " events", body);
  }

  function scannerPanel(st) {
    const sc = botsOf(st).scanner || {}, ds = sc.decisions || [];
    const an = {};
    ((botsOf(st).analyst || {}).decisions || []).forEach(d => { if (!(d.mint in an)) an[d.mint] = d; });
    const body = ds.length ? `<div class="scan"><div class="sr" style="cursor:default;color:var(--ter);font-size:9px"><span>COIN</span><span>LIQ</span><span>REASON</span><span style="text-align:right">STATUS</span></div>${ds.map(d => {
      let stt = d.verdict === "kill" ? "kill" : "pass", cls = d.verdict === "kill" ? "st-kill" : "st-pass";
      if (d.verdict === "watch") { stt = "watch"; cls = "st-watch"; }
      else if (d.verdict !== "kill" && an[d.mint] && !an[d.mint].pass) { stt = "blocked"; cls = "st-blocked"; }
      return `<div class="sr" data-open="${an[d.mint] ? "audit" : "coin"}" data-mint="${esc(d.mint)}"><span class="sy">${esc(symOf(d) || short(d.mint))}</span><span>${compact(d.liquidity_usd)}</span>
        <span class="rs">${esc((d.reason || "").replace(/^liq\s+\$[\d.]+K?$/, "") )}</span><span class="${cls}" style="text-align:right">${stt}</span></div>`; }).join("")}</div>` : empty("No coins scanned yet");
    return panel("c6", "Scanner", `<span class="tabs"><button class="on">Coins</button></span>`, (sc.count != null ? sc.count : ds.length) + " seen", body);
  }

  function execPanel(st) {
    const os = ordersOf(st).slice(0, 25);
    const body = os.length ? `<table class="tb"><tr><th>time</th><th>side</th><th>coin</th><th class="rr">usd</th><th>status</th><th class="rr">check</th></tr>${os.map(o =>
      `<tr data-open="coin" data-mint="${esc(o.mint)}"><td class="ter">${hms(o.ts)}</td><td><span class="tag ${o.side === "buy" ? "buy" : "sell"}">${esc((o.side || "").toUpperCase())}</span></td>
       <td>${esc(symOf(o) || short(o.mint))}</td><td class="rr">${money(o.fill_usd != null ? o.fill_usd : o.usd)}</td><td class="${o.status === "done" ? "" : "ter"}">${esc(o.status || "")}${o.reason ? " · " + esc(o.reason) : ""}</td>
       <td class="rr ter">${o.status === "done" || o.status === "clicking" ? esc(verifyText(o, st.mode)) : "—"}</td></tr>`).join("")}</table>` : empty("No executions yet");
    return panel("c4", "Executions", `<span class="tabs"><button class="on">Orders</button></span>`, os.length + " orders", body);
  }

  function pnlPanel() {
    const closed = closedTrades();
    const tot = closed.filter(t => t.pnl != null).reduce((s, t) => s + t.pnl, 0);
    return panel("c4", "Realized PnL", "", closed.length ? "total " + money(tot, true) : "", closed.length ? `<canvas class="pnl" id="pnlchart"></canvas>` : empty("No closed trades yet"));
  }

  function dashboard() {
    const st = S.state;
    if (!st) return errorRow() + `<div class="skel" style="height:110px"></div><div class="skel" style="height:26px;margin-top:6px"></div><div class="dg">${Array.from({ length: 6 }, () => `<div class="skel" style="height:220px"></div>`).join("")}</div>`;
    return errorRow() + dashHeader(st) + ticker(st) + `<div class="dg">
      ${agentsPanel(st)}${balancePanel(st)}${goalPanel(st)}
      ${coinPanel(st)}${tradesPanel(st)}
      ${logPanel()}${scannerPanel(st)}
      ${execPanel(st)}${pnlPanel()}
    </div>`;
  }


  // ---- dashboard canvas drawing (monospace, dense) ----
  function cvSetup(cv) {
    const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    g.font = "9px ui-monospace,Menlo,monospace";
    return { g, w, h };
  }
  function cvEmpty(g, w, h, t) { g.fillStyle = "rgba(235,235,245,.3)"; g.textAlign = "center"; g.font = "11px ui-monospace,Menlo,monospace"; g.fillText(t, w / 2, h / 2); }
  function linePath(g, pts, X, Y, col) { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(X(p.ts), Y(p.value)) : g.moveTo(X(p.ts), Y(p.value))); g.strokeStyle = col; g.lineWidth = 1.6; g.lineJoin = "round"; g.stroke(); }
  function gridY(g, w, padL, padR, vals, Y, fmt) {
    vals.forEach(v => { const y = Y(v); g.strokeStyle = "#1a1a1c"; g.lineWidth = 1; g.beginPath(); g.moveTo(padL, y); g.lineTo(w - padR, y); g.stroke();
      g.fillStyle = "rgba(235,235,245,.4)"; g.textAlign = "right"; g.font = "9px ui-monospace,Menlo,monospace"; g.fillText(fmt(v), padL - 4, y + 3); });
  }
  function drawBalance(st) {
    const cv = $("#balchart"); if (!cv || !S.chart) return;
    const { g, w, h } = cvSetup(cv);
    const startAt = S.chart.startedAt || 0;
    let pts = (S.chart.points || []).filter(p => p.ts >= startAt);
    const padL = 46, padR = 6, padT = 8, padB = 16;
    const start = st.night && st.night.startCash;
    if (S.balTab === "equity") {
      const closed = closedTrades().filter(t => t.pnl != null).sort((a, b) => a.ts - b.ts);
      if (!closed.length) return cvEmpty(g, w, h, "No closed trades yet");
      let acc = 0; pts = [{ ts: closed[0].ts - 1, value: 0 }].concat(closed.map(t => ({ ts: t.ts, value: (acc += t.pnl) })));
    }
    if (S.balTab === "goal") {
      const lim = setting(st, "risk", "night_loss_stop_pct");
      if (start == null || lim == null) return cvEmpty(g, w, h, "No loss limit published");
      const floor = start * (1 - lim / 100);
      if (pts.length < 1) return cvEmpty(g, w, h, "No balance history yet");
      const lo = Math.min(floor, ...pts.map(p => p.value)), hi = Math.max(start, ...pts.map(p => p.value));
      const m = (hi - lo) * 0.1 || 1, lo2 = lo - m, hi2 = hi + m;
      const t0 = pts[0].ts, t1 = pts[pts.length - 1].ts;
      const X = t => padL + (w - padL - padR) * (t1 === t0 ? 1 : (t - t0) / (t1 - t0)), Y = v => padT + (h - padT - padB) * (1 - (v - lo2) / (hi2 - lo2));
      gridY(g, w, padL, padR, [start, floor], Y, money);
      g.save(); g.setLineDash([4, 3]); g.strokeStyle = "#ff453a"; g.beginPath(); g.moveTo(padL, Y(floor)); g.lineTo(w - padR, Y(floor)); g.stroke(); g.restore();
      linePath(g, pts, X, Y, "#ff9f0a");
      g.fillStyle = "#ff453a"; g.textAlign = "left"; g.fillText("session stop", padL + 4, Y(floor) - 4);
      return;
    }
    if (pts.length < 2) return cvEmpty(g, w, h, "No balance history yet");
    const base = S.balTab === "equity" ? 0 : start;
    let lo = Math.min(...pts.map(p => p.value)), hi = Math.max(...pts.map(p => p.value));
    if (base != null) { lo = Math.min(lo, base); hi = Math.max(hi, base); }
    if (hi - lo < 1e-9) { hi += 1; lo -= 1; } else { const m = (hi - lo) * 0.15; hi += m; lo -= m; }
    const t0 = pts[0].ts, t1 = pts[pts.length - 1].ts;
    const X = t => padL + (w - padL - padR) * (t1 === t0 ? 1 : (t - t0) / (t1 - t0)), Y = v => padT + (h - padT - padB) * (1 - (v - lo) / (hi - lo));
    gridY(g, w, padL, padR, [hi - (hi - lo) * 0.1, (hi + lo) / 2, lo + (hi - lo) * 0.1], Y, S.balTab === "equity" ? (v) => money(v, true) : money);
    if (base != null) { g.save(); g.setLineDash([3, 3]); g.strokeStyle = "rgba(235,235,245,.3)"; g.beginPath(); g.moveTo(padL, Y(base)); g.lineTo(w - padR, Y(base)); g.stroke(); g.restore(); }
    const grad = g.createLinearGradient(0, padT, 0, h); grad.addColorStop(0, "rgba(255,159,10,.28)"); grad.addColorStop(1, "rgba(255,159,10,0)");
    g.beginPath(); g.moveTo(X(pts[0].ts), Y(pts[0].value)); pts.forEach(p => g.lineTo(X(p.ts), Y(p.value)));
    g.lineTo(X(t1), h - padB); g.lineTo(X(t0), h - padB); g.closePath(); g.fillStyle = grad; g.fill();
    linePath(g, pts, X, Y, "#ff9f0a");
    if (S.balTab !== "equity") (S.chart.marks || []).filter(m => m.ts >= t0 && m.ts <= t1).forEach(m => {
      g.fillStyle = m.kind === "bought" ? "#0a84ff" : m.kind === "sold" ? "#00d35a" : "#ff453a";
      let best = pts[0]; pts.forEach(p => { if (Math.abs(p.ts - m.ts) < Math.abs(best.ts - m.ts)) best = p; });
      g.beginPath(); g.arc(X(m.ts), Y(best.value), 3, 0, 7); g.fill();
    });
    const last = pts[pts.length - 1];
    g.fillStyle = "#ff9f0a"; g.beginPath(); g.arc(X(last.ts), Y(last.value), 2.5, 0, 7); g.fill();
    g.fillStyle = "rgba(235,235,245,.3)"; g.textAlign = "left"; g.fillText(hms(t0).slice(0, 5), padL, h - 4);
    g.textAlign = "right"; g.fillText(hms(t1).slice(0, 5), w - padR, h - 4);
  }
  function drawCoin(st) {
    const cv = $("#coinch"); if (!cv) return;
    const mint = pickCoin(st), c = S.coins[mint];
    if (!c || c.error) return;
    const { g, w, h } = cvSetup(cv);
    const cs = c.candles || [];
    if (!cs.length) return cvEmpty(g, w, h, "No price data yet");
    const p = c.position;
    const lines = [];
    if (p) { if (p.entry_price) lines.push({ v: p.entry_price, col: "#0a84ff", t: "entry" }); if (p.stop_price && !p.closed_at) lines.push({ v: p.stop_price, col: "#ff9f0a", t: "stop" }); if (p.exit_price) lines.push({ v: p.exit_price, col: "#ff453a", t: "exit" }); }
    let lo = Math.min(...cs.map(x => x.l), ...lines.map(l => l.v)), hi = Math.max(...cs.map(x => x.h), ...lines.map(l => l.v));
    if (hi - lo <= 0) { hi *= 1.01; lo *= 0.99; } else { const m = (hi - lo) * 0.08; hi += m; lo -= m; }
    const padL = 4, padR = 66, padT = 8, padB = 14;
    const n = Math.max(cs.length, 30), cw = (w - padL - padR) / n;
    const Y = v => padT + (h - padT - padB) * (1 - (v - lo) / (hi - lo));
    [hi - (hi - lo) * 0.1, (hi + lo) / 2, lo + (hi - lo) * 0.1].forEach(v => { const y = Y(v); g.strokeStyle = "#1a1a1c"; g.beginPath(); g.moveTo(padL, y); g.lineTo(w - padR, y); g.stroke();
      g.fillStyle = "rgba(235,235,245,.4)"; g.textAlign = "left"; g.fillText(price(v), w - padR + 4, y + 3); });
    cs.slice(-n).forEach((k, i) => {
      const x = padL + i * cw + cw / 2, up = k.c >= k.o;
      g.strokeStyle = g.fillStyle = up ? "#00d35a" : "#ff453a";
      g.beginPath(); g.moveTo(x, Y(k.h)); g.lineTo(x, Y(k.l)); g.lineWidth = 1; g.stroke();
      const top = Y(Math.max(k.o, k.c)), bot = Y(Math.min(k.o, k.c));
      g.fillRect(x - Math.max(1, cw * 0.35), top, Math.max(2, cw * 0.7), Math.max(1, bot - top));
    });
    lines.forEach(l => { const y = Y(l.v); g.save(); g.setLineDash([4, 3]); g.strokeStyle = l.col; g.beginPath(); g.moveTo(padL, y); g.lineTo(w - padR, y); g.stroke(); g.restore();
      g.fillStyle = l.col; g.fillRect(w - padR + 2, y - 6, padR - 4, 12); g.fillStyle = "#000"; g.textAlign = "left"; g.fillText(l.t, w - padR + 5, y + 3); g.fillStyle = "#000"; });
    g.fillStyle = "rgba(235,235,245,.3)"; g.textAlign = "left"; g.fillText(hms(cs[0].t).slice(0, 5), padL, h - 3);
    g.textAlign = "right"; g.fillText(hms(cs[cs.length - 1].t).slice(0, 5), w - padR, h - 3);
  }
  function drawPnl() {
    const cv = $("#pnlchart"); if (!cv) return;
    const { g, w, h } = cvSetup(cv);
    const ts = closedTrades().filter(t => t.pnl != null).sort((a, b) => a.ts - b.ts).slice(-30);
    if (!ts.length) return cvEmpty(g, w, h, "No closed trades yet");
    const padL = 46, padR = 6, padT = 8, padB = 16;
    const hi = Math.max(0, ...ts.map(t => t.pnl)), lo = Math.min(0, ...ts.map(t => t.pnl));
    const Y = v => padT + (h - padT - padB) * (1 - (v - lo) / ((hi - lo) || 1));
    gridY(g, w, padL, padR, [hi, 0, lo].filter((v, i, a) => a.indexOf(v) === i), Y, v => money(v, true));
    const bw = (w - padL - padR) / Math.max(ts.length, 8);
    ts.forEach((t, i) => { const x = padL + i * bw + bw * 0.2, y0 = Y(0), y1 = Y(t.pnl);
      g.fillStyle = t.pnl >= 0 ? "#00d35a" : "#ff453a"; g.fillRect(x, Math.min(y0, y1), bw * 0.6, Math.max(1, Math.abs(y1 - y0)));
      g.fillStyle = "rgba(235,235,245,.4)"; g.textAlign = "center"; g.fillText(((t.title || "").split(" ")[1] || "").slice(0, 6), x + bw * 0.3, h - 4); });
  }


  // ---- screens ----
  function home() {
    const st = S.state;
    if (!st) return nav("Grok Bot") + errorRow() + skelHome();
    const multiple = st.multiple;
    const ranges = ["LIVE", "1H", "4H", "1D", "1W", "ALL"].map(r => `<button class="${S.range === r ? "on" : ""}" data-range="${r}">${r}</button>`).join("");
    const lo = st.lastOrder;
    const lastOrder = lo ? `<div class="lastorder"><span>${lo.side === "buy" ? "Bought" : "Sold"} ${esc(lo.symbol || short(lo.mint))} · ${money(lo.fill_usd || lo.usd)} · ${verifyText(lo, st.mode)}</span>
        <span class="checks"><i>screen ${lo.screen_ok == null ? "–" : lo.screen_ok ? "✓" : "✕"}</i><i>api ${lo.api_ok == null ? "–" : lo.api_ok ? "✓" : "✕"}</i><i>chain ${lo.chain_ok == null ? "–" : lo.chain_ok ? "✓" : "✕"}</i></span></div>`
      : `<div class="lastorder ter">No orders yet</div>`;
    const laneColor = /Executor/.test(st.lane) ? COLORS.executor : /Risk/.test(st.lane) ? COLORS.risk : "rgba(235,235,245,.6)";
    const frameLabel = st.frames && st.frames.last ? "Last frame " + hhmm(st.frames.last) : "No frames in PAPER";
    const acts = (S.activity || []).slice(0, 5);
    const noTrades = !(st.positions || []).length && !(S.chart && S.chart.marks && S.chart.marks.length);
    const running = ["scanner", "analyst", "brain", "executor", "risk"].filter(k => alive(st, (st.heartbeats || {})[k])).length;
    return nav("Grok Bot") + errorRow() + `
      <div class="balance-row"><div class="balance num">${odometer(st.value)}</div>${badge()}</div>
      <div class="sub"><span class="${(st.todayPct || 0) >= 0 ? "up" : "down"}">${pct(st.todayPct)} today</span>
        ${multiple != null ? `<span class="pill green">${multiple.toFixed(2)}×</span>` : ""}<span class="muted" style="font-size:14px">cash ${money(st.cash)}</span></div>
      <div class="chart-wrap"><canvas class="chart" id="mainchart"></canvas></div>
      <div class="ranges">${ranges}</div>
      ${noTrades ? '<div class="empty" style="padding:10px 0 0">Waiting for the first trade</div>' : ""}
      <div class="screen-card" data-full>
        <div class="noframe">${st.frames && st.frames.last ? "" : "No frames in PAPER<br><span style='font-size:13px'>PAPER runs without a browser, so there is no screen to show</span>"}</div>
        <div class="tl"><span class="ldot"></span>${esc(frameLabel)}</div>
        <div class="tr" style="color:${laneColor}">${esc(st.lane || "Idle")}</div>
      </div>
      ${lastOrder}
      <div class="section"><h2>Bots · ${running} running</h2></div>
      <div class="carousel">${["scanner", "analyst", "brain", "executor", "risk"].map(k => botCard(k, st.bots && st.bots[k])).join("")}</div>
      <div class="section"><h2>Activity</h2><button data-tabgo="activity">See all</button></div>
      ${acts.length ? `<div class="list">${acts.map(actRow).join("")}</div>` : '<div class="empty">Nothing yet tonight</div>'}`;
  }

  function bots() {
    const st = S.state;
    if (!st) return nav("Bots") + errorRow() + `<div class="h1">Bots</div>` + skelList(5);
    return nav("Bots") + errorRow() + `<div class="h1">Bots</div>` + ["scanner", "analyst", "brain", "executor", "risk"].map(k => {
      const b = (st.bots || {})[k] || {};
      const hb = b.heartbeat, isAlive = alive(st, hb);
      const decs = (b.decisions || []).slice(0, 20).map(d => {
        let text, val;
        if (k === "scanner") { text = (d.symbol || short(d.mint)) + (d.verdict === "kill" ? " · killed" : " · passed"); val = d.verdict === "kill" ? d.reason : "→ Analyst"; }
        else if (k === "analyst") { text = (d.symbol || short(d.mint)) + " · " + (d.score == null ? "—" : d.score); val = d.pass ? "passed" : d.reason; }
        else { text = (d.side === "sell" ? "Sell " : "Buy ") + (d.symbol || short(d.mint)) + " · " + money(d.fill_usd || d.usd); val = d.status + (d.reason ? " · " + d.reason : ""); }
        return `<div class="dec"><span>${esc(text)} · ${hhmm(d.ts)}</span><span style="text-align:right"><span class="muted">${esc(val || "")}</span> ${fomoLink(d.link, "FOMO")}</span></div>`;
      }).join("") || '<div class="dec ter">No decisions yet</div>';
      const locked = k === "risk" && b.locked;
      return `<div class="bigcard"><div class="bighead"><span class="status" style="background:${isAlive ? "var(--green)" : "var(--red)"}"></span>
        <span class="name" style="color:${COLORS[k]}">${NAMES[k]}</span><span class="muted">${esc(b.label || "")}</span>
        <span class="switch on disabled" title="${locked ? "Locked while a position is open" : NOTE}"></span></div>
        <div class="note">${locked ? "Can't pause Risk while a position is open." : "Pause: " + NOTE}</div>
        ${decs}<div class="section" style="margin:6px 0 0"><span></span><button data-tabgo="account" data-anchor="${k}">Settings</button></div></div>`;
    }).join("");
  }

  function activity() {
    if (!S.activity) return nav("Activity") + errorRow() + `<div class="h1">Activity</div>` + skelList(6);
    localStorage.setItem("deskSeen", S.activity.length ? S.activity[0].ts : 0);
    return nav("Activity") + errorRow() + `<div class="h1">Activity</div>` +
      (S.activity.length ? `<div class="list">${S.activity.map(actRow).join("")}</div>` : '<div class="empty">Nothing yet tonight</div>');
  }

  function account() {
    const st = S.state;
    if (!st) return nav("Account") + errorRow() + `<div class="h1">Account</div>` + skelList(6);
    const groups = st.settings || {};
    const sets = Object.entries(groups).map(([g, items]) => `<div class="grp" id="set-${g}">${g === "desk" ? "Desk" : NAMES[g] || g[0].toUpperCase() + g.slice(1)}</div><div class="list">${items.map(it => {
      const numeric = typeof it.value === "number" && it.min != null;
      const ctl = numeric ? `<input type="range" min="${it.min}" max="${it.max}" step="any" value="${it.value}" disabled>` : "";
      const val = numeric ? `<input type="number" value="${it.value}" disabled>` : `<span class="muted mono" style="font-size:14px">${esc(String(it.value))}</span>`;
      return `<div class="set"><div class="top"><span>${esc(it.key.replace(/_/g, " "))}</span>${val}</div>${ctl}${numeric ? `<div class="note" style="margin:0">${it.min} – ${it.max}</div>` : ""}${it.note ? `<div class="note" style="margin:2px 0 0">${esc(it.note)}</div>` : ""}</div>`;
    }).join("")}</div>`).join("");
    return nav("Account") + errorRow() + `<div class="h1">Account</div>
      <div class="seg"><button class="on">PAPER</button><button disabled>LIVE</button></div>
      <div class="note">${NOTE}. LIVE stays off.</div>
      <div class="list" style="margin-top:12px">
        <div class="field"><span>Cash</span><span class="num">${money(st.cash)}</span></div>
        <a class="field" href="${esc(st.links.profile)}" target="_blank" rel="noopener"><span>Your FOMO profile</span><span class="muted">@${esc(st.account.fomoHandle)} ›</span></a>
        <button class="field" style="width:100%" data-invite="${esc(st.links.signup)}"><span>Invite a friend</span><span class="muted">›</span></button>
      </div>
      <div class="list">
        <div class="field disabled"><span>Copy picks</span><span class="muted">off</span></div>
        <div class="field"><span>Pushes</span><span class="muted">${st.account.pushConnected ? "connected" : "not connected"}</span></div>
        <div class="field disabled"><span>Send test push</span><span class="muted">›</span></div>
        <div class="field disabled"><span>Watch in Grok Bot</span><span class="muted">›</span></div>
      </div>
      <div class="note">${NOTE}.</div>
      <div class="section"><h2>Settings</h2></div><div class="note">Read-only here. ${NOTE}.</div>${sets}`;
  }

  function audit(mint) {
    const c = S.coins[mint];
    const title = c && c.coin ? (c.coin.symbol || c.coin.name || short(mint)) : short(mint);
    if (!c) return nav("Audit", { back: 1 }) + errorRow() + skelList(8);
    if (c.error) return nav("Audit", { back: 1 }) + errorRow() + `<div class="err">No audit data for this coin yet</div>`;
    const byN = {}; (c.audits || []).forEach(a => byN[a.layer] = a);
    const discs = LAYERS.map((n, i) => { const a = byN[i + 1]; const cls = !a ? "n" : a.pass === 1 ? "g" : a.pass === 0 ? "r" : "n";
      return `<div class="disc ${cls}"><div class="beam" style="animation-delay:${i * 0.35}s"></div>${!a || a.pass == null ? "·" : a.pass ? "✓" : "✕"}</div>`; }).join("");
    const rows = LAYERS.map((n, i) => { const a = byN[i + 1];
      return `<div class="layer"><span>${i + 1}. ${n}</span><span class="${a && a.pass === 1 ? "up" : a && a.pass === 0 ? "down" : "ter"}">${esc(a ? a.value_text : "not checked")}</span></div>`; }).join("");
    return nav("Audit", { back: 1 }) + errorRow() + `<div class="coinhead"><div class="h1" style="margin:0">${esc(title)}</div>${badge()}</div>
      <div class="muted">${c.greens}/8 green${c.score && c.score.score != null ? " · score " + c.score.score : ""}</div>
      <div class="discs">${discs}</div><div class="list">${rows}</div>
      <div class="list"><div class="layer"><span>${c.social === "off" ? "Social: off" : "Social"}</span><span class="ter">—</span></div></div>
      <div class="btns"><a class="btn primary" href="${esc(c.link)}" target="_blank" rel="noopener">Open on FOMO</a><button class="btn gray" data-open="coin" data-mint="${esc(mint)}">Coin</button></div>`;
  }

  function coin(mint) {
    const c = S.coins[mint];
    if (!c) return nav("Coin", { back: 1 }) + errorRow() + `<div class="skel" style="height:44px;margin-top:8px"></div><div class="skel" style="height:200px;margin-top:12px"></div>` + skelList(3);
    if (c.error) return nav("Coin", { back: 1 }) + errorRow() + `<div class="err">No data for this coin yet</div>`;
    const k = c.coin || {}, p = c.position;
    const since = p && c.price ? 100 * (c.price / p.entry_price - 1) : null;
    const exitLine = p && !p.closed_at ? p.stop_price : null;
    return nav("Coin", { back: 1 }) + errorRow() + `
      <div class="coinhead"><div class="h1" style="margin:0">${esc(k.name || k.symbol || short(mint))}</div>${badge()}</div>
      <div class="coinhead muted" style="margin-top:4px">${esc(k.symbol || "")} · Solana · ${ago(c.ageFrom)} old <span class="chip">🛡 ${c.greens}/8</span></div>
      <div class="price num">${price(c.price)}</div>
      ${since != null ? `<div class="${since >= 0 ? "up" : "down"}">${since >= 0 ? "▲" : "▼"} ${Math.abs(since).toFixed(1)}% since entry</div>` : ""}
      <canvas class="candles" id="candles"></canvas>
      <div class="stats"><div><span class="muted" style="font-size:13px">Market cap</span><b class="num">${compact(c.marketCap)}</b></div>
        <div><span class="muted" style="font-size:13px">Liquidity</span><b class="num">${compact(c.liquidityUsd)}</b></div>
        <div><span class="muted" style="font-size:13px">Holders</span><b class="num">${c.holders == null ? "—" : c.holders.toLocaleString()}</b></div></div>
      ${p ? `<div class="card">Your position · ${money(p.size_usd)} in · Executor${p.closed_at ? ` · closed (${esc(p.exit_reason)}) ${money(p.pnl_usd, true)}` : ""}</div>` : '<div class="card muted">No position</div>'}
      <div class="btns"><a class="btn primary" href="${esc(c.link)}" target="_blank" rel="noopener">Open on FOMO</a><button class="btn gray" disabled>Sell now</button></div>
      <div class="note">Sell now: ${NOTE}.</div>
      <button class="btn gray" style="width:100%" data-open="audit" data-mint="${esc(mint)}">Audit</button>`;
  }

  function searchSheet() {
    const st = S.state || {};
    const pool = {};
    ((st.bots && st.bots.scanner && st.bots.scanner.decisions) || []).concat((S.activity || [])).forEach(x => { if (x.mint) pool[x.mint] = pool[x.mint] || { mint: x.mint, sym: x.symbol || (x.title || "").split(" ").slice(1).join(" ") }; });
    const q = S.query.toLowerCase();
    const hits = Object.values(pool).filter(x => !q || (x.sym || "").toLowerCase().includes(q) || x.mint.toLowerCase().includes(q)).slice(0, 12);
    return `<div class="panel"><input class="search" id="q" placeholder="Name, symbol or mint" value="${esc(S.query)}" autocomplete="off">
      <div class="list">${hits.map(h => `<div class="row" data-open="coin" data-mint="${esc(h.mint)}"><div class="mid"><div class="t">${esc(h.sym || short(h.mint))}</div><div class="s mono">${esc(short(h.mint))}</div></div></div>`).join("") || '<div class="empty">No coins tonight</div>'}</div></div>`;
  }

  // ---- render ----
  function render() {
    const scr = S.push ? (S.push.type === "audit" ? audit(S.push.mint) : coin(S.push.mint)) : ({ home: dashboard, bots, activity, account }[S.tab])();
    $("#screen").innerHTML = scr;
    document.querySelectorAll("#tabbar button").forEach(b => b.classList.toggle("on", !S.push && b.dataset.tab === S.tab));
    if (!S.push && S.tab === "home" && S.state) { drawBalance(S.state); drawCoin(S.state); drawPnl(); rollDigits(); }
    if (S.push && S.push.type === "coin" && S.coins[S.push.mint] && !S.coins[S.push.mint].error) {
      const c = S.coins[S.push.mint], p = c.position;
      DeskChart.candles($("#candles"), { candles: c.candles, exit: p && !p.closed_at ? p.stop_price : null });
    }
  }
  function drawMain() {
    const cv = $("#mainchart"); if (!cv || !S.chart) return;
    const span = { LIVE: 1800, "1H": 3600, "4H": 14400, "1D": 86400, "1W": 604800, ALL: Infinity }[S.range];
    const now = Date.now() / 1000;
    const pts = (S.chart.points || []).filter(p => now - p.ts <= span);
    const marks = (S.chart.marks || []).map(m => ({ ts: m.ts, color: m.kind === "bought" ? "#0a84ff" : m.kind === "sold" ? "#00d35a" : "#ff453a",
      text: m.kind === "bought" ? m.title : m.kind === "sold" ? (m.value || "").split(" ")[0] : ((m.value || "").replace(/^-/, "-") ) }));
    marks.forEach((m, i) => { const src = S.chart.marks[i]; if (src.kind !== "bought") m.text = (src.pct != null ? (src.pct > 0 ? "+" : "") + Math.round(src.pct) + "% · " : "") + (src.value || ""); });
    DeskChart.line(cv, { points: pts, marks, start: S.chart.startCash, animateLast: S.chartAnim > 0, animStart: S.chartAnim,
      emptyText: "No balance history in this range" });
  }

  // ---- events ----
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-dtab],[data-tab],[data-tabgo],[data-back],[data-open],[data-range],[data-search],[data-invite],[data-full]");
    if (!t) { if (e.target.id === "sheet") { $("#sheet").hidden = true; } return; }
    if (t.dataset.dtab) { const [k, v] = t.dataset.dtab.split(":"); if (k === "agents") S.agentsTab = v; if (k === "bal") S.balTab = v; render(); return; }
    if (t.dataset.tab || t.dataset.tabgo) { S.tab = t.dataset.tab || t.dataset.tabgo; S.push = null; $("#sheet").hidden = true; render(); window.scrollTo(0, 0);
      if (t.dataset.anchor) { const el = document.getElementById("set-" + t.dataset.anchor); if (el) el.scrollIntoView(); } return; }
    if (t.dataset.back !== undefined) { S.push = null; render(); return; }
    if (t.dataset.open) { if (e.target.closest("a")) return; $("#sheet").hidden = true; S.push = { type: t.dataset.open, mint: t.dataset.mint }; render(); window.scrollTo(0, 0); loadCoin(t.dataset.mint); return; }
    if (t.dataset.range) { S.range = t.dataset.range; render(); return; }
    if (t.dataset.search !== undefined) { const sh = $("#sheet"); sh.innerHTML = searchSheet(); sh.hidden = false; const q = $("#q"); q.focus();
      q.oninput = () => { S.query = q.value; const pos = q.selectionStart; sh.innerHTML = searchSheet(); const q2 = $("#q"); q2.focus(); q2.setSelectionRange(pos, pos); q2.oninput = q.oninput; }; return; }
    if (t.dataset.invite) { const url = t.dataset.invite;
      if (navigator.share) { try { await navigator.share({ title: "FOMO", url }); } catch (_) {} }
      else { try { await navigator.clipboard.writeText(url); toast("Link copied"); } catch (_) { toast(url); } } return; }
    if (t.dataset.full !== undefined) { const st = S.state; if (!st || !st.frames || !st.frames.last) { toast("No frames in PAPER"); } return; }
  });
  window.addEventListener("resize", () => render());
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

  render();
  poll();
  setInterval(poll, POLL_S * 1000);
})();
