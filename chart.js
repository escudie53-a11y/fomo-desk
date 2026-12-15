// Hand-drawn canvas charts, devicePixelRatio aware. No libraries.
(function () {
  function setup(cv) {
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    return { g, w, h };
  }
  const reduce = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // points: [{ts, value}], marks: [{ts, text, color}], start: number|null
  function line(cv, o) {
    const { g, w, h } = setup(cv);
    const pts = o.points || [];
    const padT = 44, padB = 12, padX = 16;
    if (pts.length < 2) {
      g.fillStyle = "rgba(235,235,245,0.3)"; g.font = "15px -apple-system,system-ui"; g.textAlign = "center";
      g.fillText(o.emptyText || "No balance history yet", w / 2, h / 2);
      return;
    }
    const t0 = pts[0].ts, t1 = pts[pts.length - 1].ts;
    let lo = Math.min(...pts.map(p => p.value)), hi = Math.max(...pts.map(p => p.value));
    if (o.start != null) { lo = Math.min(lo, o.start); hi = Math.max(hi, o.start); }
    if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
    const X = t => padX + (w - 2 * padX) * (t1 === t0 ? 1 : (t - t0) / (t1 - t0));
    const Y = v => padT + (h - padT - padB) * (1 - (v - lo) / (hi - lo));
    const prog = o.animateLast && !reduce() ? Math.min(1, (performance.now() - o.animStart) / 250) : 1;
    const draw = pts.slice();
    if (prog < 1 && draw.length > 2) {
      const a = draw[draw.length - 2], b = draw[draw.length - 1];
      draw[draw.length - 1] = { ts: a.ts + (b.ts - a.ts) * prog, value: a.value + (b.value - a.value) * prog };
    }
    // dashed start line
    if (o.start != null) {
      g.save(); g.setLineDash([4, 4]); g.strokeStyle = "rgba(235,235,245,0.3)"; g.lineWidth = 1;
      g.beginPath(); g.moveTo(padX, Y(o.start)); g.lineTo(w - padX, Y(o.start)); g.stroke(); g.restore();
    }
    const color = o.color || "#00d35a";
    // gradient under the line
    const grad = g.createLinearGradient(0, padT, 0, h);
    grad.addColorStop(0, "rgba(0,211,90,0.28)"); grad.addColorStop(1, "rgba(0,211,90,0)");
    g.beginPath(); g.moveTo(X(draw[0].ts), Y(draw[0].value));
    draw.forEach(p => g.lineTo(X(p.ts), Y(p.value)));
    g.lineTo(X(draw[draw.length - 1].ts), h); g.lineTo(X(draw[0].ts), h); g.closePath();
    g.fillStyle = grad; g.fill();
    g.beginPath(); g.moveTo(X(draw[0].ts), Y(draw[0].value));
    draw.forEach(p => g.lineTo(X(p.ts), Y(p.value)));
    g.strokeStyle = color; g.lineWidth = 2; g.lineJoin = "round"; g.stroke();
    // marks above the line; a later mark moves up a row, never overlaps
    g.font = "600 12px -apple-system,system-ui"; g.textAlign = "left";
    const rows = [];
    (o.marks || []).filter(m => m.ts >= t0 && m.ts <= t1).sort((a, b) => a.ts - b.ts).forEach(m => {
      const tw = g.measureText(m.text).width + 12;
      let x = Math.min(Math.max(X(m.ts) - tw / 2, 2), w - tw - 2);
      let r = 0;
      while (rows[r] != null && rows[r] > x - 4) r++;
      rows[r] = x + tw;
      const y = 6 + r * 20;
      if (y > padT - 14 + 40) return;
      g.fillStyle = m.color; g.globalAlpha = 0.18; roundRect(g, x, y, tw, 18, 9); g.fill(); g.globalAlpha = 1;
      g.fillStyle = m.color; g.fillText(m.text, x + 6, y + 13);
      g.beginPath(); g.arc(X(m.ts), Y(nearest(pts, m.ts)), 3, 0, 7); g.fill();
    });
    if (prog < 1) requestAnimationFrame(() => line(cv, o));
  }
  function nearest(pts, ts) {
    let best = pts[0];
    for (const p of pts) if (Math.abs(p.ts - ts) < Math.abs(best.ts - ts)) best = p;
    return best.value;
  }
  function roundRect(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  // candles: [{t,o,h,l,c}], exit: number|null (orange dashed)
  function candles(cv, o) {
    const { g, w, h } = setup(cv);
    const cs = o.candles || [];
    if (!cs.length) {
      g.fillStyle = "rgba(235,235,245,0.3)"; g.font = "15px -apple-system,system-ui"; g.textAlign = "center";
      g.fillText("No price data yet", w / 2, h / 2); return;
    }
    let lo = Math.min(...cs.map(c => c.l)), hi = Math.max(...cs.map(c => c.h));
    if (o.exit != null) { lo = Math.min(lo, o.exit); hi = Math.max(hi, o.exit); }
    if (o.entry != null) { lo = Math.min(lo, o.entry); hi = Math.max(hi, o.entry); }
    if (hi - lo <= 0) { hi *= 1.01; lo *= 0.99; }
    const pad = 8, n = Math.max(cs.length, 30), cw = (w - 2 * pad) / n;
    const Y = v => pad + (h - 2 * pad) * (1 - (v - lo) / (hi - lo));
    cs.slice(-n).forEach((c, i) => {
      const x = pad + i * cw + cw / 2, up = c.c >= c.o;
      g.strokeStyle = g.fillStyle = up ? "#00d35a" : "#ff453a";
      g.beginPath(); g.moveTo(x, Y(c.h)); g.lineTo(x, Y(c.l)); g.lineWidth = 1; g.stroke();
      const top = Y(Math.max(c.o, c.c)), bot = Y(Math.min(c.o, c.c));
      g.fillRect(x - Math.max(1, cw * 0.35), top, Math.max(2, cw * 0.7), Math.max(1, bot - top));
    });
    if (o.exit != null) {
      g.save(); g.setLineDash([5, 4]); g.strokeStyle = "#ff9f0a"; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(pad, Y(o.exit)); g.lineTo(w - pad, Y(o.exit)); g.stroke(); g.restore();
      g.fillStyle = "#ff9f0a"; g.font = "12px ui-monospace,Menlo"; g.textAlign = "right"; g.fillText("exit", w - pad, Y(o.exit) - 4);
    }
  }
  window.DeskChart = { line, candles };
})();
