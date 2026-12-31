// 番号の点検。使われていない式番号、引かれていない文献、行き先のない番号、「??」、番号の重複をさがす。
// 文字からの推測を含むので、結果はどれも「確認の候補」。迷うものは、出さないほうに倒す。
"use strict";
{
const G = () => (typeof Guess !== "undefined" ? Guess : require("./guess.js"));
const boxOf = (l) => l.reduce((b, q) => ({ x0: Math.min(b.x0, q.x0), x1: Math.max(b.x1, q.x1), y0: Math.min(b.y0, q.y0), y1: Math.max(b.y1, q.y1) }));
const runBox = ({ x0, x1, y0, y1 }) => ({ x0, x1, y0, y1 });
const family = (no) => no.replace(/\.?[a-z]?['′*]*$/, ""); // (2.3a) → 2.3
const parts = (no) => no.split(".").length;
const THM = /^(?:thm|lem|prop|cor|def|rem|ex|ass|conj|claim|prob)$/;

/** g：Guess.guessRefs の結果
    o.live：行き先の分かるリンク（ページ → リンク）、o.dead：行き先の切れたリンク、o.ranges：Guess.rangesOf の結果、
    o.names：PDFに付いている飛び先の名前（hyperref の equation.2.3 など）、o.where：名前 → {p,y}、o.trust：もとからのリンクを信じてよいか */
async function checkNumbers(g, o) {
  const { rectsOf, byNo, clean, RNO, hintFor, keyFor, runsOf, kindOfName } = G(), T = [...g.targets.values()], used = new Set(), linkedNames = new Set();
  const boxAt = (segs) => { const [t, p, r, a, b] = segs[0], l = rectsOf(t, r, a, b); return l.length ? { p, ...boxOf(l) } : null; };

  /* 使われている番号を集める */
  const loose = new Set(); // (3) のような番号が文字として出てくるだけのもの。箇条書きの (3) かもしれない
  for (const t of T) if (t.from.length) (t.kind === "eq" && /^\d+$/.test(t.no) ? loose : used).add(t.name);
  for (const r of o.ranges) for (const k of [r.a, r.b, ...r.keys]) used.add(k);
  for (const [k, l] of g.defs) if (/^(?:fig|tab):/.test(k) && l.length > 1) used.add(k); // 「図1.」で始まる行が2つあれば、片方は本文
  const small = (m) => { // 「Lemma 15.5⁶」の 6 は脚注の印。小さい字を除いた番号を返す
    const [t, , r, a, b] = m.segs[m.segs.length - 1] || [], hs = [];
    if (!t) return null;
    for (let j = a; j < b; j++) hs.push(r.map[j] ? t.items[r.map[j][0]].h : 0);
    const top = Math.max(...hs);
    let k = 0;
    while (k < hs.length && hs[hs.length - 1 - k] && hs[hs.length - 1 - k] < top * 0.85) k++;
    const no = k && k < 3 ? m.no.slice(0, -k) : "";
    return no && g.targets.has(m.kind + ":" + no) ? m.kind + ":" + no : null;
  };
  const marks = new Set();
  for (const m of g.miss) { const k = m.kind !== "cite" && small(m); if (k) { used.add(k); marks.add(m); } }
  let links = 0;
  for (const [p, l] of o.live) for (const q of l) {
    links++;
    if (typeof q.dest === "string") linkedNames.add(q.dest);
    const k = hintFor(g, p, q) || (kindOfName(q.dest) ? keyFor(g, p, q).key : null);
    if (k) used.add(k);
  }
  // (2.3, 2.4) や (2.3a, b) のように、1つの括弧に並べたもの
  const list = new RegExp(`^${RNO}$`);
  g.flow.forEach(({ r }, k) => {
    if (r.eqNo || !r.s.includes("(")) return;
    const v = g.ahead(k, 60);
    for (const m of v.s.matchAll(/\(([^()]{3,60})\)/g)) {
      if (m.index >= r.s.length) break;
      let last = "";
      const l = m[1].split(/[\s,;、，&]+|\band\b|\bor\b|–|—/).filter(Boolean).map(clean);
      if (l.length < 2 || !l.every((q, i) => list.test(q) || (i && /^[a-z]$/.test(q)))) continue;
      for (const q of l) { if (/^[a-z]$/.test(q)) used.add("eq:" + family(last) + q); else used.add("eq:" + (last = q)); }
    }
  });
  const eqLinks = [...linkedNames].filter((n) => kindOfName(n) === "eq").length;
  const bare = new Set([...loose].filter((k) => !used.has(k))); // もとからのリンクでは使われていない (3)
  for (const k of loose) used.add(k);
  const kids = new Map(); // 2.3 → [2.3a, 2.3b]
  for (const t of T) if (t.kind === "eq" && family(t.no) !== t.no) { const f = "eq:" + family(t.no); if (!kids.has(f)) kids.set(f, []); kids.get(f).push(t.name); }
  for (const m of g.miss) if (m.kind === "eq" && kids.has("eq:" + family(m.no))) used.add("eq:" + family(m.no));
  for (const [f, l] of kids) { if (used.has(f)) l.forEach((k) => used.add(k)); if (l.some((k) => used.has(k))) used.add(f); }

  /* PDFに付いている飛び先の名前と付き合わせる */
  const names = new Map(); // 種類 → [名前]
  if (o.trust && links) for (const n of o.names || []) { const k = kindOfName(n); if (k) { if (!names.has(k)) names.set(k, []); names.get(k).push(n); } }
  /** その番号の飛び先がPDFにあるか。"used"：リンクされている、"link"：あるのにリンクされていない、""：分からない */
  async function byLink(t) {
    const group = THM.test(t.kind) ? "thm" : t.kind, l = names.get(group) || [];
    let hit;
    if (group === "eq" || group === "thm") hit = l.filter((n) => { const s = n.replace(/^[^.]*\./, ""); return s === t.no || s.endsWith("." + t.no); });
    else hit = [];
    if (hit.length !== 1 || group === "cite" || group === "fig" || group === "tab") { // 名前から番号が分からないときは、場所で合わせる
      const near = [];
      for (const n of hit.length ? hit : l) { const w = await o.where(n); if (w && w.p === t.p) near.push([Math.abs(w.y - t.y), n]); }
      near.sort((a, b) => a[0] - b[0]);
      const far = group === "cite" ? 0.012 : group === "eq" || group === "thm" ? (hit.length ? 0.12 : 0.03) : 0.5;
      hit = near.length && near[0][0] < far ? (group === "fig" || group === "tab" ? near.map((q) => q[1]) : [near[0][1]]) : [];
      if ((group === "fig" || group === "tab") && hit.length) return hit.some((n) => linkedNames.has(n)) && hit.length === 1 ? "used" : hit.some((n) => linkedNames.has(n)) ? "" : "link";
    }
    if (!hit.length) return "";
    return hit.some((n) => linkedNames.has(n)) ? "used" : "link";
  }
  const order = (a, b) => a.p - b.p || a.y0 - b.y0 || a.x0 - b.x0, textAt = (run) => run.s.trim();
  async function unused(test, note) {
    const all = T.filter((t) => test(t.kind)), out = [], alone = [];
    for (const t of all) {
      const maybe = bare.has(t.name) && eqLinks >= 3; // 式番号がリンクになっているPDFなら、リンクのほうを信じる
      if (used.has(t.name) && !maybe) continue;
      const sure = await byLink(t);
      if (sure === "used" || (maybe && sure !== "link")) continue;
      (sure || !names.has(t.kind) ? out : alone).push({ p: t.p, ...runBox(t.run), key: t.name, title: t.label, note, sure: sure || "text", text: textAt(t.run), no: t.no });
    }
    if (alone.length) { // 飛び先の名前が付いているPDFで、それが見当たらない番号は、番号ではない文字を拾ったものとみて出さない。ほかの番号でも見当たらないPDFなら別
      const some = all.filter((t) => used.has(t.name)).slice(0, 12);
      let fit = 0;
      for (const t of some) if (await byLink(t)) fit++;
      if (!/^(?:eq|cite)$/.test(all[0].kind) || some.length < 3 || fit < some.length * 0.8) out.push(...alone);
    }
    return { all: all.length, items: out.sort(order) };
  }
  const eq = await unused((k) => k === "eq", "本文に (番号) が見当たりません");
  const cite = await unused((k) => k === "cite", "本文に引用が見当たりません");
  const fig = await unused((k) => k === "fig" || k === "tab", "本文で触れていません");
  const thm = await unused((k) => THM.test(k), "本文で触れていません");

  /* 「??」と「[?]」。番号の付け忘れや、参照の書き間違いで出る */
  const raw = [];
  g.pages.forEach((t, k) => { for (const r of runsOf(t)) {
    const add = (a, b, note) => { const l = rectsOf(t, r, a, b); if (l.length) raw.push({ p: k + 1, ...boxOf(l), title: "「" + r.s.slice(a, b) + "」", note, sure: "raw", text: "" }); };
    for (const m of r.s.matchAll(/\?\?/g)) add(m.index, m.index + 2, "参照が切れているようです");
    for (const m of r.s.matchAll(/\[([^\[\]]{1,40})\]|\(([^()]{1,40})\)/g)) if ((m[1] || m[2]).split(/[,;，；]/).some((q) => q.trim() === "?")) add(m.index, m.index + m[0].length, "引用が切れているようです");
  } });

  /* 行き先のない番号 */
  const lost = [], seen = new Set(), eqs = T.filter((t) => t.kind === "eq"), dotted = eqs.filter((t) => parts(t.no) > 1), depth = new Set(dotted.map((t) => parts(t.no))), sections = dotted.length >= 3 && dotted.length > eqs.length * 0.6;
  const bibNo = T.filter((t) => t.kind === "cite" && /^\d+$/.test(t.no)).map((t) => +t.no), top = Math.max(0, ...bibNo), full = top >= 3 && new Set(bibNo).size >= top - 1;
  const top0 = Math.max(0, ...eqs.map((t) => (/^\d+$/.test(t.no) ? +t.no : 0)));
  const push = (m, title, note) => { const b = boxAt(m.segs); if (!b) return; const k = b.p + ":" + Math.round(b.x0 * 300) + ":" + Math.round(b.y0 * 300); if (seen.has(k)) return; seen.add(k); lost.push({ ...b, title, note, sure: "text", text: "" }); };
  const abroad = (m) => /\[[^\]]*\]?[^.;]{0,30}$/.test(m.before || "") || /^[^.;]{0,40}\[/.test(m.after || "") || /^\s*,?\s*(?:in|of|from)\s+(?:[A-Z]|the (?:book|paper|monograph)|that)/.test(m.after || "") || /(?:文献|著書|論文)[^。]{0,20}$/.test(m.before || ""); // ほかの論文の番号らしい
  for (const m of g.miss) {
    if (marks.has(m)) continue;
    if (g.bib && m.segs.length && m.segs[0][1] >= g.bib && inBib(m.segs[0])) continue;
    if (m.kind === "cite") { if (full && +m.no > top && !/(?:^|[^\d])0(?:[^\d]|$)/.test(m.text)) push(m, "文献 [" + m.no + "]", "文献の一覧は [" + top + "] までです"); continue; }
    if (abroad(m)) continue;
    if (m.kind === "eq") {
      if (kids.has("eq:" + family(m.no)) || g.targets.has("eq:" + family(m.no))) continue;
      const word = /(?:\b(?:eqs?n?s?\.?|equations?|inequalit(?:y|ies)|systems?|problems?)|式|方程式)\s*$/i.test(m.before || "") || m.word;
      const like = sections && depth.has(parts(m.no)) && !/(?:^|\.)0/.test(m.no) && +(m.no.match(/(\d+)[a-z'′*]*$/) || [0, 0])[1] <= 80;
      if (!like && !(word && /^\d+$/.test(m.no) && +m.no > top0 && +m.no <= top0 + 60 && eqs.length >= 3)) continue;
      push(m, "式 (" + m.no + ")", "この番号の式が見つかりません");
      continue;
    }
    if (m.kind === "sec") continue; // 節の見出しは見落としが多いので、出さない
    const same = T.filter((t) => t.kind === m.kind);
    if (g.weak.has(m.kind + ":" + m.no) || (!same.length && !T.some((t) => THM.test(t.kind)))) continue;
    if (/^[A-Z]$/.test(m.no)) continue;
    const other = THM.test(m.kind) && T.find((t) => THM.test(t.kind) && t.no === m.no);
    if (other) push(m, G().NAME[m.kind] + " " + m.no, "この番号は「" + other.label + "」です");
    else if (same.length && same.some((t) => parts(t.no) === parts(m.no))) push(m, G().NAME[m.kind] + " " + m.no, "この番号の" + G().NAME[m.kind] + "が見つかりません");
  }
  function inBib([, p, r]) { return p > g.bib || (g.flow.findIndex((q) => q.r === r) > g.flow.findIndex((q) => q.p === g.bib && /^(?:\d+\.?\s*)?(?:references|bibliography|literature cited|参考文献|引用文献|文献)\s*$/i.test(q.r.s.trim()))); }
  for (const [p, l] of o.dead || []) for (const q of l) { // もとからのリンクで、行き先が切れているもの
    const same = lost.find((m) => m.p === p && m.x0 < q.x1 && m.x1 > q.x0 && m.y0 < q.y1 && m.y1 > q.y0);
    if (same) same.sure = "link"; else lost.push({ p, x0: q.x0, x1: q.x1, y0: q.y0, y1: q.y1, title: q.dest.none ? "「" + q.dest.none + "」" : "番号", note: "リンクの行き先が切れています", sure: "link", text: "" });
  }

  /* 番号の重複 */
  const twice = [];
  /** すぐ上の行が文の途中で終わっているなら、見出しではなく本文 */
  const midText = (d) => { const up = runsOf(g.pages[d.p - 1]).filter((q) => q !== d.r && q.base < d.r.base - 0.002 && d.r.base - q.base < d.r.h * 1.7 && q.x0 < d.r.x1 && q.x1 > d.r.x0); return up.some((q) => q.s.length > 20 && !/[.:;。：]\s*$/.test(q.s)); };
  for (const [key, l0] of g.defs) {
    const t = g.targets.get(key), kind = key.split(":")[0];
    if (!t || kind === "sec") continue;
    const sure = { eq: (d) => d.score >= Math.min(4, t.score) && (parts(t.no) > 1 || d.score >= 4), cite: (d) => d.score >= 5 && d.p >= g.bib && Math.abs(d.r.x0 - t.run.x0) < 0.01 }[kind]
      || (THM.test(kind) ? (d) => d.score >= 5 && d.r.font === t.run.font : (d) => d.score >= 3 && /^\S+\s*[\dA-Z.]+[a-z]?\s*[.:]/.test(d.r.s.trim()));
    const l = l0.filter((d) => sure(d) && (kind === "eq" || kind === "cite" || !midText(d)));
    if (l.length < 2) continue;
    l.sort((a, b) => a.p - b.p || a.r.y0 - b.r.y0);
    l.forEach((d, i) => twice.push({ p: d.p, ...runBox(d.r), key, title: t.label, note: "同じ番号が" + l.length + "か所（" + (i + 1) + "つ目）", sure: "text", text: textAt(d.r) }));
  }
  const byNumber = (l) => l;
  return [
    { id: "raw", title: "「??」のままの番号", all: 1, items: raw.sort(order) },
    { id: "lost", title: "行き先のない番号", all: 1, items: lost.sort(order) },
    { id: "twice", title: "番号の重複", all: 1, items: twice },
    { id: "eq", title: "一度も使われていない式番号", unit: "式番号", pic: true, ...eq, items: byNumber(eq.items) },
    { id: "cite", title: "本文で引いていない文献", unit: "文献", ...cite },
    { id: "fig", title: "本文で触れていない図・表", unit: "図・表", ...fig },
    { id: "thm", title: "本文で触れていない定理・補題など", unit: "定理・補題など", soft: true, ...thm },
  ];
}
const api = { checkNumbers };
if (typeof module !== "undefined") module.exports = api; else self.Check = api;
}
