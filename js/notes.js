// 書き込みの一覧：近くに続けて書いた線を、1つの書き込みとしてまとめる。座標はページの幅を1とした単位（縦も同じ）。
// 「済」は線の1本ずつに付ける（d:1）。まとまりの線が全部「済」のときだけ、その書き込みを「済」とみなす。
//   こうしておくと、線を足せば「まだ」に戻り、足した線を消せば「済」に戻る。まとまり方が少し変わっても、印は線と一緒に残る。
"use strict";
{
const CELL = 0.012;            // 線どうしがこのくらい近ければ、書いた時がちがっても同じ書き込み
const NEAR = { x: 0.06, y: 0.036, top: 0.05, ms: 30000, back: 80 }; // 続けて書いた線は、字の間・行の間くらい離れていても同じ書き込み。大きい字なら、行の間も広めに見る（top まで）

const boxOf = (pts, w) => { const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }; for (const [x, y] of pts) { b.x0 = Math.min(b.x0, x - w); b.x1 = Math.max(b.x1, x + w); b.y0 = Math.min(b.y0, y - w); b.y1 = Math.max(b.y1, y + w); } return b; };
const gap = (a0, a1, b0, b1) => Math.max(0, a0 - b1, b0 - a1);

/** list：1ページ分の線（書いた順、pts つき）。[{ids, x0,y0,x1,y1, done, n}] を、ページの上から順に返す */
function groupInk(list) {
  const up = list.map((_, i) => i), root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, join = (a, b) => { a = root(a); b = root(b); if (a !== b) up[Math.max(a, b)] = Math.min(a, b); };
  const boxes = list.map((s) => boxOf(s.pts, s.w / INK_UNIT / 2)), cells = new Map();
  list.forEach((s, i) => {
    const mine = new Set();
    for (const [x, y] of s.pts.length > 1 ? [s.pts[0], ...trail(s.pts[0], s.pts.slice(1), CELL)] : s.pts) mine.add(Math.floor(x / CELL) + ":" + Math.floor(y / CELL));
    for (const k of mine) {
      const [cx, cy] = k.split(":").map(Number);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const o = cells.get(cx + dx + ":" + (cy + dy)); if (o != null) join(o, i); }
    }
    for (const k of mine) if (!cells.has(k)) cells.set(k, i);
    for (let j = i - 1; j >= 0 && i - j <= NEAR.back; j--) {
      if (list[j + 1].t - list[j].t > NEAR.ms) break; // 間があいたら、続けて書いたとはみなさない
      const a = boxes[i], b = boxes[j];
      if (gap(a.x0, a.x1, b.x0, b.x1) < NEAR.x && gap(a.y0, a.y1, b.y0, b.y1) < Math.min(NEAR.top, Math.max(NEAR.y, Math.max(a.y1 - a.y0, b.y1 - b.y0) * 0.9))) join(i, j);
    }
  });
  const out = new Map();
  list.forEach((s, i) => {
    const r = root(i), b = boxes[i], g = out.get(r);
    if (!g) out.set(r, { ids: [s.id], ...b, done: !!s.d, n: 1 });
    else { g.ids.push(s.id); g.n++; g.done = g.done && !!s.d; g.x0 = Math.min(g.x0, b.x0); g.y0 = Math.min(g.y0, b.y0); g.x1 = Math.max(g.x1, b.x1); g.y1 = Math.max(g.y1, b.y1); }
  });
  return [...out.values()].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}

/** 小さな絵に写す範囲。書き込みのまわりの文も少し入れ、縦横の比を shape（高さ÷幅）にそろえる。right：右端（余白を含む幅） */
function frameOf(g, ratio, right, shape) {
  const px = 0.03, py = 0.03;
  let w = Math.max(0.52, g.x1 - g.x0 + px * 2, (g.y1 - g.y0 + py * 2) / shape), h;
  w = Math.min(w, right); h = w * shape;
  if (h < g.y1 - g.y0 + py) h = Math.min(ratio, g.y1 - g.y0 + py); // 縦に長い書き込み
  const hold = (v, a, b) => Math.max(a, Math.min(b, v)), x0 = hold((g.x0 + g.x1 - w) / 2, 0, right - w), y0 = hold((g.y0 + g.y1 - h) / 2, 0, Math.max(0, ratio - h));
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}

const api = { groupInk, frameOf };
if (typeof module !== "undefined") { const I = require("./ink.js"); globalThis.INK_UNIT = I.INK_UNIT; globalThis.trail = I.trail; module.exports = api; } else self.Notes = api;
}
