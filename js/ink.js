// 手書き。1本の線 = {c:色, w:太さ, p:[x,y,dx,dy,…]}。座標はページの幅を10000とした整数（縦も同じ単位）。
"use strict";

const INK_UNIT = 10000;
const MARGIN = 0.45; // 右に足す余白の幅（ページの幅に対する割合）。余白に書いた線の横の座標は、10000より大きくなる
const PAST = 1.02;   // ここより右まで来た線は、余白に書いたものとみなす
const INK_COLORS = { r: "#d4261d", b: "#1f45d8", k: "#1b1d24", y: "rgba(255,214,0,.42)" };

function packPoints(pts) {
  const out = [];
  let px = 0, py = 0;
  for (const [x, y] of pts) {
    const ix = Math.round(x * INK_UNIT), iy = Math.round(y * INK_UNIT);
    if (out.length && Math.abs(ix - px) + Math.abs(iy - py) < 6) continue; // ほぼ同じ点は捨てる
    out.push(out.length ? ix - px : ix, out.length ? iy - py : iy);
    px = ix; py = iy;
  }
  return out;
}

function unpackPoints(p) {
  const out = [];
  let x = 0, y = 0;
  for (let i = 0; i + 1 < p.length; i += 2) {
    x = i ? x + p[i] : p[i];
    y = i ? y + p[i + 1] : p[i + 1];
    out.push([x / INK_UNIT, y / INK_UNIT]);
  }
  return out;
}

/** ctx は「1 = ページの幅」の座標に直してから渡す */
function drawStroke(ctx, pts, color, width) {
  if (!pts.length) return;
  ctx.strokeStyle = ctx.fillStyle = INK_COLORS[color] || INK_COLORS.r;
  ctx.lineWidth = width / INK_UNIT;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  if (pts.length === 1) {
    ctx.arc(pts[0][0], pts[0][1], width / INK_UNIT / 2, 0, 7);
    ctx.fill();
    return;
  }
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i], [nx, ny] = pts[i + 1];
    ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
  }
  const l = pts[pts.length - 1];
  ctx.lineTo(l[0], l[1]);
  ctx.stroke();
}

function hitStroke(pts, x, y, r) {
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1] || pts[i];
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
    if (Math.hypot(ax + t * dx - x, ay + t * dy - y) < r) return true;
  }
  return false;
}

/** 途中の細かい点は、前の点から今の点までの道筋に乗っているときだけ使う。
    書き始めに、もう通った点がまとめて届き直して線が2重になるのを防ぐ。at はイベントを座標にする関数、width は幅（px） */
function pathTo(from, e, at, width) {
  const to = at(e), out = [];
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]), slack = len * 0.35 + 2 / width;
  let last = -Infinity;
  for (const q of e.getCoalescedEvents ? e.getCoalescedEvents() : []) {
    const a = at(q);
    const t = len ? ((a[0] - from[0]) * (to[0] - from[0]) + (a[1] - from[1]) * (to[1] - from[1])) / len : 0;
    const off = Math.hypot(a[0] - from[0], a[1] - from[1]) + Math.hypot(to[0] - a[0], to[1] - a[1]) - len;
    if (off > slack || t < last) return [to]; // 1つでも外れたら、まとめて使わない
    last = t;
    out.push(a);
  }
  const z = out[out.length - 1];
  if (!z || Math.hypot(z[0] - to[0], z[1] - to[1]) > 0.5 / width) out.push(to);
  return out;
}

/** 画面の点を整数でしか教えてくれない端末がある。そのままだと拡大したとき線が階段のように見えるので、
    丸めで失われた幅（上下左右 0.5px）の中だけで、線をなだらかにする。形はそれ以上変えない */
function calm(pts, width) {
  const r = 0.5 / width, raw = pts.filter((q, i) => !i || q[0] !== pts[i - 1][0] || q[1] !== pts[i - 1][1]), hold = (v, c) => Math.min(c + r, Math.max(c - r, v));
  let now = raw.map((q) => [q[0], q[1]]);
  for (let k = 0; k < 40 && raw.length > 2; k++) now = now.map((q, i) => (i && i < now.length - 1 ? [0, 1].map((d) => hold(q[d] * 0.4 + (now[i - 1][d] + now[i + 1][d]) * 0.3, raw[i][d])) : q));
  return now;
}

/** 保存した点を、描くための点にする。整数の画素でしか点が来なかった線（点がすべて同じ間隔の升目に乗る）は、なだらかにする。
    保存したデータは変えない */
function shapeOf(p) {
  const pts = unpackPoints(p), q = gridOf(p);
  return q ? calm(pts, INK_UNIT / q) : pts;
}
/** 升目の間隔（1/10000 単位）。升目に乗っていなければ 0 */
function gridOf(p) {
  if (p.length < 16) return 0;
  const seen = new Set();
  let x = 0, y = 0;
  for (let i = 2; i + 1 < p.length; i += 2) { x += p[i]; y += p[i + 1]; seen.add(Math.abs(x)); seen.add(Math.abs(y)); }
  seen.delete(0);
  if (seen.size < 6) return 0;
  const v = [...seen], top = Math.max(...v);
  let hit = 0;
  for (let q = 46; q >= 5 && !hit; q -= 0.4 / Math.max(40, top / q)) if (v.every((d) => Math.abs(d - Math.round(d / q) * q) <= 1.02)) hit = q;
  return hit && Math.pow(Math.min(1, 3 / hit), seen.size) < 1e-3 ? hit : 0;
}

/** 余白まで来ている線か */
const inMargin = (pts) => pts.some((q) => q[0] > PAST);

/** 消しゴム用。速く動かしても消し残さないよう、点の間を埋める */
function trail(from, pts, step) {
  const out = [];
  let a = from;
  for (const b of pts) {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let i = 1; i <= n; i++) out.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
    a = b;
  }
  return out;
}

if (typeof module !== "undefined") module.exports = { INK_UNIT, packPoints, unpackPoints, hitStroke, drawStroke, calm, shapeOf, gridOf, trail, MARGIN, PAST, inMargin };
