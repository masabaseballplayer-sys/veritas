// PDFの文字を読む：検索と、番号の推測に使う。
"use strict";

const textCache = new WeakMap(); // pdf -> Map(ページ -> 文字)

/** ページの文字。chars は空白を抜き、全角・半角と大小をそろえた文字列。at[k] は k 文字目が入っている部品の番号 */
function pageText(pdf, p) {
  if (!textCache.has(pdf)) textCache.set(pdf, new Map());
  const c = textCache.get(pdf);
  if (!c.has(p)) c.set(p, readText(pdf, p).catch((e) => { c.delete(p); throw e; }));
  return c.get(p);
}
async function readText(pdf, p) {
  const page = await pdf.getPage(p), v = page.getViewport({ scale: 1 }), t = await page.getTextContent();
  const items = [], at = [], pos = [];
  let chars = "";
  for (const i of t.items) {
    if (!i.str || !i.str.trim()) continue;
    const h = Math.hypot(i.transform[2], i.transform[3]) || i.height || 10, [x, y] = v.convertToViewportPoint(i.transform[4], i.transform[5]);
    const n = items.length, a = [...i.str];
    items.push({ str: i.str, font: i.fontName, h: h / v.height, x0: x / v.width, x1: (x + i.width) / v.width, base: y / v.height, y0: (y - h * 0.88) / v.height, y1: (y + h * 0.22) / v.height });
    const c = cuts(a);
    a.forEach((ch, k) => { for (const q of fold(ch)) { chars += q; at.push(n); pos.push(c[k]); } });
  }
  return { chars, at, pos, items, ratio: v.width / v.height };
}
/** 部品の中での各文字の左端（0〜1）。字の幅は分からないので、太い字・細い字の見当で割り振る */
function cuts(a) {
  const w = a.map((c) => (/[\u3000-\u9fff\uff00-\uffef]/.test(c) ? 1 : /[mwMW—]/.test(c) ? 0.85 : /[A-Z]/.test(c) ? 0.7 : /[ iljI.,;:'’|!()[\]]/.test(c) ? 0.31 : /[frts]/.test(c) ? 0.38 : 0.52)), all = w.reduce((x, y) => x + y, 0) || 1, out = [0];
  for (const v of w) out.push(out[out.length - 1] + v / all);
  return out;
}
function fold(s) { return s.normalize("NFKC").toLowerCase().replace(/\s+/g, ""); }

/** q を含む所。[{p, y, rects:[{x0,x1,y0,y1}], before, hit, after}] */
function findIn(t, p, q) {
  const out = [], n = q.length;
  for (let k = t.chars.indexOf(q); k >= 0 && n; k = t.chars.indexOf(q, k + n)) {
    const rects = [];
    for (let j = k; j < k + n; ) {
      const i = t.at[j], it = t.items[i];
      let e = j;
      while (e + 1 < k + n && t.at[e + 1] === i) e++;
      const next = e + 1 < t.at.length && t.at[e + 1] === i ? t.pos[e + 1] : 1, w = it.x1 - it.x0;
      rects.push({ x0: it.x0 + w * t.pos[j], x1: it.x0 + w * next, y0: it.y0, y1: it.y1 });
      j = e + 1;
    }
    out.push({ p, y: rects[0].y0, rects });
  }
  return out;
}

/** 同じ高さの部品をつないだ行の一覧 */
function linesOf(t) {
  if (t.lines) return t.lines;
  const s = t.items.map((i) => i).sort((a, b) => a.base - b.base || a.x0 - b.x0), out = [];
  for (const i of s) {
    const l = out[out.length - 1];
    if (l && i.base - l.base < 0.004) l.items.push(i); else out.push({ base: i.base, items: [i] });
  }
  for (const l of out) { l.items.sort((a, b) => a.x0 - b.x0); l.text = l.items.map((i, k) => (k && (i.x0 - l.items[k - 1].x1) * t.ratio > i.h * 0.13 ? " " : "") + i.str).join(""); l.key = fold(l.text); }
  return (t.lines = out);
}

if (typeof module !== "undefined") module.exports = { pageText, findIn, linesOf, fold, cuts };
