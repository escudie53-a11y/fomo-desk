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
    const scr = S.push ? (S.push.type === "audit" ? audit(S.push.mint) : coin(S.push.mint)) : ({ home, bots, activity, account }[S.tab])();
    $("#screen").innerHTML = scr;
    document.querySelectorAll("#tabbar button").forEach(b => b.classList.toggle("on", !S.push && b.dataset.tab === S.tab));
    if (!S.push && S.tab === "home" && S.state) { drawMain(); rollDigits(); }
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
    const t = e.target.closest("[data-tab],[data-tabgo],[data-back],[data-open],[data-range],[data-search],[data-invite],[data-full]");
    if (!t) { if (e.target.id === "sheet") { $("#sheet").hidden = true; } return; }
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
