// PDFの中の「式番号・定理番号・図・文献」の対応（hyperrefが入れたもの）を読む。座標はページの幅・高さに対する割合。
"use strict";

/** そのページの、押せる番号の一覧。外のサイトへのリンクは入れない */
async function readLinks(page) {
  const v = page.getViewport({ scale: 1 }), out = [];
  for (const a of await page.getAnnotations()) {
    if (a.subtype !== "Link" || !a.dest || !a.rect) continue;
    const [ax, ay, bx, by] = v.convertToViewportRectangle(a.rect);
    out.push({ x0: Math.min(ax, bx) / v.width, x1: Math.max(ax, bx) / v.width, y0: Math.min(ay, by) / v.height, y1: Math.max(ay, by) / v.height, dest: a.dest });
  }
  return out;
}

/** 飛び先 → {p:ページ, y:上からの割合, name}。見つからなければ null */
async function findDest(pdf, dest) {
  const d = typeof dest === "string" ? await pdf.getDestination(dest) : dest;
  if (!Array.isArray(d) || d[0] == null) return null;
  const i = typeof d[0] === "number" ? d[0] : await pdf.getPageIndex(d[0]);
  const page = await pdf.getPage(i + 1), v = page.getViewport({ scale: 1 });
  const kind = d[1] && d[1].name, top = kind === "XYZ" ? d[3] : kind === "FitH" || kind === "FitBH" ? d[2] : kind === "FitR" ? d[5] : null;
  const y = top == null ? 0 : v.convertToViewportPoint(0, top)[1] / v.height;
  return { p: i + 1, y: Math.min(1, Math.max(0, y)), name: typeof dest === "string" ? dest : "" };
}

/** 指で押しやすいよう少し広げて、いちばん近い番号を返す。x,y は割合、padX,padY も割合 */
function hitLink(links, x, y, padX, padY) {
  let best = null, far = Infinity;
  for (const l of links || []) {
    const dx = Math.max(l.x0 - x, 0, x - l.x1) / padX, dy = Math.max(l.y0 - y, 0, y - l.y1) / padY, d = Math.hypot(dx, dy);
    if (d <= 1 && d < far) { best = l; far = d; }
  }
  return best;
}

/** リンクの飛び先を確かめる道具。一度調べた飛び先は覚えておく。行き先が切れていれば null */
function makeDests(pdf) {
  const seen = new Map();
  return (dest) => {
    const k = typeof dest === "string" ? dest : JSON.stringify(dest);
    if (!seen.has(k)) seen.set(k, findDest(pdf, dest).catch(() => null));
    return seen.get(k);
  };
}

/** 番号ごとの「使っている所」。{key: {p, y, name, from:[{p, x0,x1,y0,y1}]}}。目次からの章・節へのリンクは数えない。
    own：ページ → リンク（行き先の分かるものだけ）、where：makeDests の道具 */
async function readRefs(own, where, alive) {
  const out = new Map(), top = /^(chapter|section|subsection|part|appendix|toi)\b/;
  for (const [p, links] of own) {
    if (!alive()) return null;
    const toc = links.filter((l) => top.test(l.dest)).length >= 6;
    for (const l of links) {
      if (typeof l.dest !== "string" || (toc && top.test(l.dest))) continue;
      let t = out.get(l.dest);
      if (!t) { const d = await where(l.dest); if (!d) continue; out.set(l.dest, (t = { p: d.p, y: d.y, name: l.dest, from: [] })); }
      const e = t.from[t.from.length - 1]; // 改行で2つに割れたリンクは1か所と数える
      if (e && e.p === p && l.y0 - e.y0 > 0.005 && l.y0 - e.y0 < 0.03 && l.x0 < 0.2 && e.x1 > 0.8) continue;
      t.from.push({ p, x0: l.x0, x1: l.x1, y0: l.y0, y1: l.y1 });
    }
  }
  return out;
}

if (typeof module !== "undefined") module.exports = { readLinks, findDest, hitLink, readRefs, makeDests };
