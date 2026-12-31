// hyperrefのないPDFで、番号の対応を文字から推測する。英語と日本語の論文を考えている。
// 見出し（定理など）は「行の頭・本文と違う字体・後ろの区切り」、式番号は「行の端に離れて置かれた (2.1)」を手がかりにする。
"use strict";
{
const text = (pdf, p) => (typeof pageText !== "undefined" ? pageText : require("./text.js").pageText)(pdf, p);
const cutsOf = (a) => (typeof cuts !== "undefined" ? cuts : require("./text.js").cuts)(a);
// [種類, 英語, 日本語, 画面での呼び名]
const KINDS = [
  ["thm", "theorems?|thms?\\.?", "定理", "定理"], ["lem", "lemmas?|lemmata|lems?\\.", "補題|補助定理|レンマ", "補題"],
  ["prop", "propositions?|props?\\.", "命題", "命題"], ["cor", "corollary|corollaries|cors?\\.", "系", "系"],
  ["def", "definitions?|defs?\\.", "定義", "定義"], ["rem", "remarks?|rems?\\.", "注意|注釈|注", "注意"],
  ["ex", "examples?", "例題|例", "例"], ["ass", "assumptions?|hypothes[ie]s", "仮定", "仮定"], ["conj", "conjectures?", "予想", "予想"],
  ["claim", "claims?", "主張", "主張"], ["prob", "problems?|exercises?", "問題|問|演習", "問"],
  ["fig", "figures?|figs?\\.?", "図", "図"], ["tab", "tables?", "表", "表"],
  ["sec", "sections?|sects?\\.?|secs?\\.|appendix|appendices", "§§?|付録", "節"],
];
const NAME = Object.fromEntries(KINDS.map((k) => [k[0], k[3]]));
const NUM = "(?:\\d{1,3}(?:\\.\\d{1,3}){0,3}|[A-Z](?:\\.\\d{1,3}){1,3}|[A-Z](?![A-Za-z.]))(?:[a-z](?![a-z]))?";
const EQ = "\\(\\s*((?:\\d{1,3}|[A-Z])(?:\\.\\d{1,3}){0,3}(?:\\.?[a-z])?['′*]?|[A-Z]\\d{1,2})\\s*\\)";
const clean = (s) => s.replace(/\s+/g, "").replace(/′/g, "'");
const nfkc = (s) => s.normalize("NFKC");

const NO = /^\(\d{1,3}(?:\.\d{1,3}){0,3}[a-z]?\)$/; // 式番号は、式との間が狭くても切り離す
/** ページの文字を、続いて書かれたひとかたまり（run）に分ける。離れた所や行が変わった所で切る */
function runsOf(t) {
  if (t.runs) return t.runs;
  const out = [];
  let r = null, last = null;
  t.items.forEach((i, k) => {
    const dy = last ? Math.abs(i.base - last.base) : 1, gap = last ? (i.x0 - last.x1) * t.ratio : 1, h = last ? Math.max(i.h, last.h) : i.h;
    if (!r || dy > h * 0.45 || gap > h * 1.15 || gap < -h * 0.6 || (gap > h * 0.7 && (NO.test(i.str.trim()) || NO.test(r.s.trim())))) out.push((r = { s: "", map: [], x0: i.x0, x1: i.x1, base: i.base, y0: i.y0, y1: i.y1, h: i.h, font: i.font, n: 0 }));
    else if (gap > h * 0.13 && !/\s$/.test(r.s)) { r.s += " "; r.map.push(null); }
    const a = [...i.str], c = cutsOf(a);
    a.forEach((ch, j) => { for (const q of nfkc(ch)) { r.s += q; r.map.push([k, c[j], c[j + 1]]); } });
    r.x0 = Math.min(r.x0, i.x0); r.x1 = Math.max(r.x1, i.x1); r.y0 = Math.min(r.y0, i.y0); r.y1 = Math.max(r.y1, i.y1); r.n++;
    last = i;
  });
  // 行の頭か（同じ高さのすぐ左に文字がないか）
  out.forEach((q, k) => { q.k = k; q.start = !out.some((o) => o !== q && Math.abs(o.base - q.base) < q.h * 0.45 && o.x1 <= q.x0 + 0.002 && (q.x0 - o.x1) * t.ratio < q.h * 2.6); });
  return (t.runs = out);
}
function rectsOf(t, r, a, b) {
  const by = new Map();
  for (let j = a; j < b; j++) { const m = r.map[j]; if (!m) continue; const e = by.get(m[0]); if (e) { e[0] = Math.min(e[0], m[1]); e[1] = Math.max(e[1], m[2]); } else by.set(m[0], [m[1], m[2]]); }
  return [...by].map(([k, [u, v]]) => { const i = t.items[k], w = i.x1 - i.x0; return { x0: i.x0 + w * u, x1: i.x0 + w * v, y0: i.y0, y1: i.y1 }; });
}
const mode = (l, step) => { const m = new Map(); for (const [v, n] of l) { const k = step ? Math.round(v / step) : v; m.set(k, (m.get(k) || 0) + n); } return [...m].sort((a, b) => b[1] - a[1]); };

const HEADS = KINDS.filter((k) => k[0] !== "sec").map(([k, en, ja]) => [k, new RegExp(`^(?:(?:${en})\\s*(${NUM})|(?:${ja})\\s*(${NUM}))(?![\\d])\\s*(.?)`, "i"), new RegExp(`^(\\d{1,3}(?:\\.\\d{1,3})+)\\.?\\s*(?:${en}|${ja})\\b\\s*(.?)`, "i")]);
const capital = (r, m) => { const a = m[1] || m[2]; return !/^[a-z]/.test(a); };

/** 全ページを読み、{targets: Map(番号 → {p,y,name,label,from,score}), links: Map(ページ → [{x0,x1,y0,y1,dest:{guess}}])} を返す */
async function guessRefs(pdf, alive) {
  const pages = [];
  let lost = 0;
  for (let p = 1; p <= pdf.numPages; p++) {
    let t = null;
    try { t = await text(pdf, p); } catch (e) { lost++; console.warn("text", p, e); } // 読めないページがあっても、ほかのページは続ける
    if (!alive()) return null;
    pages.push(t || { chars: "", at: [], pos: [], items: [], ratio: 0.7 });
  }
  const fonts = [], sizes = [], ends = [], starts = [];
  for (const t of pages) for (const i of t.items) { fonts.push([i.font, i.str.length]); sizes.push([i.h, i.str.length]); }
  const body = (mode(fonts)[0] || [])[0], size = ((mode(sizes, 0.0005)[0] || [0])[0] || 24) * 0.0005;
  for (const t of pages) for (const r of runsOf(t)) if (r.s.length > 25) { ends.push([r.x1, 1]); starts.push([r.x0, 1]); }
  const tops = (l) => { const m = mode(l, 0.004), n = (m[0] || [0, 0])[1]; return m.filter((q) => q[1] >= Math.max(3, n * 0.25)).slice(0, 6).map((q) => q[0] * 0.004); };
  const right = tops(ends), left = tops(starts), nearTo = (l, x) => l.some((q) => Math.abs(q - x) < 0.008);
  for (const t of pages) for (const r of runsOf(t)) if (!r.start && (left.some((x) => Math.abs(x - r.x0) < 0.004) || left.some((x) => x > 0.3 && r.x0 > x - 0.004 && !runsOf(t).some((q) => q !== r && Math.abs(q.base - r.base) < r.h * 0.45 && q.x0 < r.x0 && q.x1 > x)))) r.start = true; // 2段組の右の段

  const best = new Map(), leftNo = []; // leftNo：左の端に立つ (1) (2)…（式番号を左に付ける論文）
  const defs = new Map(), weak = new Set(), miss = []; // 点検用。defs：その番号を付けている所を全部、weak：見出しらしいが決め手のないもの、miss：行き先の見つからない番号
  const offer = (key, kind, no, p, r, score, label) => { if (!defs.has(key)) defs.set(key, []); defs.get(key).push({ p, r, score }); const o = best.get(key); if (!o || score > o.score) best.set(key, { p, x: r.x0, y: Math.max(0, r.y0 - 0.004), name: key, kind, no, label, score, from: [], run: r }); };
  let bib = 0, seq = [];
  pages.forEach((t, k) => {
    const p = k + 1;
    for (const r of runsOf(t)) {
      const s = r.s.trim(), own = r.font !== body;
      // 式番号：それだけで離れて立っていて、行の端にある
      const e = s.match(new RegExp(`^${EQ}$`));
      if (e) {
        const no = clean(e[1]), plain = /^\d+$/.test(no);
        const sc = nearTo(right, r.x1) ? 4 : r.x1 > 0.8 ? 2 : nearTo(left, r.x0) && !plain ? 2 : 0;
        if (sc && !(plain && +no > 400)) offer("eq:" + no, "eq", no, p, r, sc, `式 (${no})`);
        else if (plain && nearTo(left, r.x0)) leftNo.push([+no, p, r]);
        continue;
      }
      const q0 = s.match(/^\[\s*(\d{1,3})\s*\]$/); // 式番号を [1] と書く雑誌
      if (q0 && nearTo(right, r.x1) && !(bib && p >= bib)) { r.eqNo = true; offer("eq:" + q0[1], "eq", q0[1], p, r, 3, `式 [${q0[1]}]`); continue; }
      if (!r.start) continue;
      for (const [kind, a, b] of HEADS) {
        const m = s.match(a) || null, q = m ? null : s.match(b);
        if (!m && !q) continue;
        const no = clean(m ? m[1] || m[2] : q[1]), next = m ? m[3] : q[2];
        if ((m && !/^[A-Z\u3000-\u9fff]/.test(s)) || /^[a-z]/.test(no)) break;
        let sc = (own ? 3 : 0) + (next === "" || /[.:(\[。、,「]/.test(next) ? 2 : 0) + (/[:.(\[]/.test(next) ? 1 : 0);
        if (kind === "fig" || kind === "tab") sc += (r.h < size * 0.97 ? 2 : 0) + (/^\S+\s*\S+\s/.test(s) ? 1 : 0) + (Math.abs(r.x0 + r.x1 - 1) < 0.08 && r.x1 - r.x0 < 0.7 ? 2 : 0);
        if (sc >= 3) offer(kind + ":" + no, kind, no, p, r, sc, `${NAME[kind]} ${no}`); else weak.add(kind + ":" + no);
        break;
      }
      // 節の見出し
      const c = s.match(/^第\s*(\d{1,2})\s*(章|節)/) || s.match(/^(?:§\s*|appendix\s+|付録\s*)?((?:\d{1,2}(?:\.\d{1,2}){0,2})|[A-Z](?:\.\d{1,2}){0,2}(?=[.\s]))\.?\s+\S/i);
      const letter = c && /^[A-Z]$/.test(c[1]); // 「A」だけは、付録と書いてあるか大きい字のときだけ
      if (c && own && (!letter || /^(?:appendix|付録)/i.test(s) || r.h > size * 1.08) && s.length < 110 && r.h > size * 0.9 && !/^\d+\s*$/.test(s)) offer("sec:" + c[1], "sec", c[1], p, r, 2 + (r.h > size * 1.08 ? 2 : 0) - (/[.,;]$/.test(s) ? 1 : 0), (c[2] ? `第${c[1]}${c[2]}` : `${c[1]}節`));
      // 文献
      if (/^(?:\d+\.?\s*)?(?:references|bibliography|literature cited|参考文献|引用文献|文献)\s*$/i.test(s)) { bib = p; seq = []; continue; }
      const f = s.match(/^\[\s*([A-Za-z0-9+*'’-]{1,12})\s*\]/);
      if (f) offer("cite:" + f[1], "cite", f[1], p, r, bib ? 5 : p > pages.length * 0.6 ? 2 : 0.5, `文献 [${f[1]}]`);
      const g = s.match(/^(\d{1,3})\.(?=\s|$)/);
      if (g && +g[1] === 1 && (bib || p > pages.length * 0.4)) seq = [[p, r]];
      else if (g && seq.length && +g[1] === seq.length + 1) seq.push([p, r]);
    }
  });
  let run = 0;
  for (const [no] of leftNo) if (no === run + 1 || (run && no === run + 2)) run = no; // (10a)(10b) などで1つ抜けることがある
  if (run >= 3 && run > 2 * [...best.values()].filter((t) => t.kind === "eq").length) { // 右に式番号がほとんどなく、左で 1, 2, 3… と続くとき
    let n = 0;
    for (const [no, p, r] of leftNo) if (no === n + 1 || (n && no === n + 2)) { n = no; r.eqNo = true; offer("eq:" + no, "eq", String(no), p, r, 2, `式 (${no})`); }
  }
  if (bib) for (const [key, l] of defs) { // 本文の行の頭に来た引用 [Che58a] を、文献表の項目と取り違えない
    if (!key.startsWith("cite:")) continue;
    const m = l.filter((d) => d.p >= bib), n = best.get(key);
    if (n.p >= bib) continue;
    if (m.length) best.set(key, { ...n, p: m[0].p, x: m[0].r.x0, y: Math.max(0, m[0].r.y0 - 0.004), run: m[0].r, score: 5 }); else if (seq.length + [...best.values()].filter((t) => t.kind === "cite" && t.p >= bib).length >= 3) best.delete(key);
  }
  if (bib || seq.length >= 5) seq.forEach(([p, r], i) => offer("cite:" + (i + 1), "cite", String(i + 1), p, r, 4, `文献 [${i + 1}]`)); // 「1.」で始まる文献表

  /* 使っている所 */
  const links = new Map(), notes = new Map(), own = (m, p) => { if (!m.has(p)) m.set(p, []); return m.get(p); };
  /** segs：[ページの文字, ページ, run, 始め, 終わり] の並び（行やページをまたぐと2つ以上になる） */
  const putAll = (segs, key) => {
    const g = best.get(key), all = [];
    if (!g || segs.some((q) => q[2] === g.run)) return null;
    for (const [t, p, r, a, b] of segs) for (const q of rectsOf(t, r, a, b)) all.push([p, q]);
    if (!all.length) return null;
    for (const [p, q] of all) own(links, p).push({ ...q, dest: { guess: key } });
    const [p, q] = all[0];
    g.from.push({ p, x0: q.x0, x1: q.x1, y0: q.y0, y1: q.y1 });
    return all;
  };
  const put = (t, p, r, key, a, b) => putAll([[t, p, r, a, b]], key);
  const word = KINDS.map(([k, en, ja]) => [k, new RegExp(`(?:\\b(?:${en})\\s*|(?:${ja})\\s*)(${NUM}(?:\\s*(?:,|、|and|or|と|および|–|-|−|—|～|~|&|to)\\s*(?:and\\s+)?${NUM})*)`, "gi")]);
  word.push(["eq", /\b(?:eqs?\.|eqns?\.|equations?|eqs?)\s*(\d{1,3}(?:\.\d{1,3}){0,2}(?:\s*(?:,|and|or|–|-|to)\s*(?:and\s+)?\d{1,3}(?:\.\d{1,3}){0,2})*)(?![\d)])/gi]);
  word.push(["sec", /()((?:\d{1,2}(?:\.\d{1,2}){0,2}))\s*(?:章|節)/g]);
  const brackets = pages.reduce((n, t) => n + runsOf(t).reduce((k, q) => k + (q.eqNo ? [] : q.s.match(/\[\s*\d{1,3}\s*[\],;–-]/g) || []).length, 0), 0), parenCite = best.has("cite:1") && brackets < 3;
  const one = new RegExp(NUM, "g"), head = new Map(), same = (r) => r.s.replace(/[\d\s]/g, "") + Math.round(r.base * 250);
  for (const t of pages) for (const r of runsOf(t)) if (r.base < 0.14) head.set(same(r), (head.get(same(r)) || 0) + 1);

  // 文のつながり。上の柱とページ番号を抜いて、全ページの run を1列に並べる
  const flow = [];
  pages.forEach((t, k) => { for (const r of runsOf(t)) if (!(r.base < 0.14 && head.get(same(r)) > 2) && !((r.base > 0.9 || r.base < 0.1) && /^\W*\d{1,4}\W*$/.test(r.s))) flow.push({ t, p: k + 1, r }); });
  /** k 番目の run から、続きを len 字まで先につないだ文字列。at[j] は j 文字目の [flowの番号, run の中の位置] */
  const ahead = (k, len) => {
    let s = "", at = [];
    for (let i = k; i < flow.length && i < k + 14 && (i === k || s.length < flow[k].r.s.length + len); i++) {
      if (i > k && flow[i].r.eqNo) continue;
      const q = flow[i].r.s;
      if (i > k) { if (/[a-z]-$/.test(s) && /^[a-z]/.test(q)) { s = s.slice(0, -1); at.pop(); } else if (!/\s$/.test(s)) { s += " "; at.push(null); } } // 行末のハイフンはつなぐ
      for (let j = 0; j < q.length; j++) { s += q[j]; at.push([i, j]); }
    }
    return { s, at };
  };
  const segsOf = (v, a, b) => {
    const out = [];
    for (let j = a; j < b; j++) { const m = v.at[j]; if (!m) continue; const e = out[out.length - 1]; if (e && e.i === m[0]) e[4] = m[1] + 1; else out.push(Object.assign([flow[m[0]].t, flow[m[0]].p, flow[m[0]].r, m[1], m[1] + 1], { i: m[0] })); }
    return out;
  };
  const other = new Map(), isOther = (r, a) => (other.get(r) || []).some(([x, y]) => a >= x && a < y); // [30, Lemma 2.1] の Lemma 2.1 のように、ほかの論文の番号が書いてある所

  // 引用 [12]、[12, 30]、[30, Lemma 2.1 and (2.3)]。行やページをまたいでもよい
  const label = /^(?:\d{1,3}|[A-Za-z][A-Za-z0-9+*'’-]{0,11})$/;
  flow.forEach(({ p, r }, k) => {
    if (r.eqNo || !r.s.includes("[")) return;
    let v = null;
    for (const m of r.s.matchAll(/\[/g)) {
      if (!v) v = ahead(k, 170);
      const a = m.index + 1, end = v.s.slice(a, a + 200).search(/[\[\]]/);
      if (end < 1 || v.s[a + end] !== "]") continue;
      const inner = v.s.slice(a, a + end), atHead = r.start && !r.s.slice(0, m.index).trim() && bib && p >= bib;
      if (atHead) continue;
      const cites = [], lone = [];
      let o = 0, rest = -1;
      for (const part of inner.split(/([,;，、–—-])/)) {
        const no = part.trim(), at = o + part.indexOf(no);
        o += part.length;
        if (!no || /^[,;，、–—-]$/.test(no)) continue;
        if (best.has("cite:" + no)) cites.push([no, at, at + no.length]);
        else if (/^\d{2,3}$/.test(no)) { lone.push([no, at, at + no.length]); continue; } // 文献表で見つけられなかった番号
        else { rest = at; break; } // ここから後ろは、文献の中の場所
      }
      if (rest < 0) for (const [no, x, y] of lone) miss.push({ kind: "cite", no, segs: segsOf(v, a + x, a + y), text: "[" + inner.trim() + "]" });
      const tail = rest < 0 ? "" : inner.slice(rest), sure = !tail || (/^(?:[A-Za-z]{2,}|pp?\.|§|\(|[\u3040-\u30ff\u4e00-\u9fff])/.test(tail) && (tail.match(/\(/g) || []).length === (tail.match(/\)/g) || []).length);
      if (!cites.length) { // 知らない文献でも、中の番号をこの論文のものとは思わない
        const first = inner.split(/[,;，、]/)[0].trim();
        if (/[,;，、]/.test(inner) && label.test(first) && /\d/.test(first) && sure) for (const q of segsOf(v, a, a + end)) own(other, q[2]).push([q[3], q[4]]);
        continue;
      }
      if (tail && !sure) { if (end > r.s.length - a) continue; }
      for (const [no, x, y] of cites) putAll(segsOf(v, a + x, a + y), "cite:" + no);
      if (!tail || !sure) continue;
      const [no, x, y] = cites[cites.length - 1], where = segsOf(v, a + x, a + y)[0], mark = where && rectsOf(where[0], where[2], where[3], where[4])[0];
      for (const q of segsOf(v, a + y, a + end)) {
        own(other, q[2]).push([q[3], q[4]]);
        for (const z of rectsOf(q[0], q[2], q[3], q[4])) own(notes, q[1]).push({ ...z, dest: { guess: "cite:" + no }, mark: mark && { p: where[1], ...mark } });
      }
    }
  });

  flow.forEach(({ t, p, r }, k) => {
    const s = r.s, v = ahead(k, 150), n0 = s.length;
    for (const m of s.matchAll(new RegExp(EQ, "g"))) {
      const no = clean(m[1]);
      if (isOther(r, m.index)) continue;
      if (/^\d+$/.test(no) && r.start && !s.slice(0, m.index).trim()) continue; // 箇条書きの (1)
      const alone = parenCite && !best.has("eq:" + no) && (!bib || p <= bib); // 文献を (12) と書く雑誌
      if (!alone && !best.has("eq:" + no)) miss.push({ kind: "eq", no, segs: [[t, p, r, m.index, m.index + m[0].length]], before: ((k ? flow[k - 1].r.s.slice(-50) + " " : "") + s.slice(0, m.index)).slice(-50), after: v.s.slice(m.index + m[0].length, m.index + m[0].length + 50) });
      put(t, p, r, (alone ? "cite:" : "eq:") + no, m.index, m.index + m[0].length);
    }
    const prev = k ? flow[k - 1].r.s.slice(-14) + " " : "";
    for (const [kind, re] of word) for (const m of v.s.matchAll(re)) {
      if (m.index >= n0) break; // 続きの行から始まるものは、その行の番で見る
      if (isOther(r, m.index)) continue;
      const extra = (m[0].match(/[,、]\s*[A-Z]$/) || [""])[0]; // 「Lemma 2.27, D[X] …」の D は番号ではない
      if (extra && !/^\s*(?:$|[,.;:)、。]|and\b|or\b)/.test(v.s.slice(m.index + m[0].length))) { m[0] = m[0].slice(0, -extra.length); if (m[1]) m[1] = m[1].slice(0, -extra.length); else m[2] = m[2].slice(0, -extra.length); }
      const b = m.index + m[0].length, after = v.s.slice(b, b + 14), before = (prev + v.s.slice(0, m.index)).slice(-14);
      if (/^[^.]{0,3}\b(?:in|of|from)\s*\[/.test(after) || /\[[^\]]{0,12},\s*$/.test(before) || /^\s*,?\s*\[/.test(after) || /\]\s*の?\s*$/.test(before)) continue; // ほかの論文の定理
      const list = m[1] || m[2], at0 = m.index + m[0].indexOf(list);
      let first = true;
      for (const n of list.matchAll(one)) { if (!best.has(kind + ":" + clean(n[0]))) miss.push({ kind, no: clean(n[0]), word: true, segs: segsOf(v, first ? m.index : at0 + n.index, at0 + n.index + n[0].length), before: ((k ? flow[k - 1].r.s.slice(-50) + " " : "") + v.s.slice(0, m.index)).slice(-50), after: v.s.slice(b, b + 50) }); putAll(segsOf(v, first ? m.index : at0 + n.index, at0 + n.index + n[0].length), kind + ":" + clean(n[0])); first = false; }
    }
  });
  authorYear(pages, bib, best, put);
  const seen = pages.reduce((n, t) => n + (t.chars.match(/[(\[]\d{1,3}(?:\.\d{1,3}){0,3}[)\]]/g) || []).length, 0);
  return { targets: best, defs, weak, miss, links, notes, pages, body, size, flow, ahead, segsOf, isOther, bib, lost, seen, chars: pages.reduce((a, t) => a + t.chars.length, 0) };
}

/** 「Winkler (2010)」「(Keller and Segel, 1970; …)」の形。文献表の項目を、最初の著者の姓と年で引く */
function authorYear(pages, bib, best, put) {
  if (!bib || [...best.keys()].filter((k) => k.startsWith("cite:")).length >= 4) return; // 番号の文献表があるなら要らない
  const list = [], Y = /\b(?:1[89]|20)\d\d[a-z]?\b/;
  let on = false, now = null;
  for (let p = bib; p <= pages.length; p++) {
    const t = pages[p - 1], runs = runsOf(t);
    const inBib = [];
    for (const r of runs) { if (!on) { on = /^(?:\d+\.?\s*)?(?:references|bibliography|literature cited|参考文献|引用文献|文献)\s*$/i.test(r.s.trim()); continue; } inBib.push(r); }
    const body = inBib.filter((r) => r.s.length > 12), lefts = mode(body.map((r) => [r.x0, 1]), 0.004).filter((q) => q[1] >= 2).map((q) => q[0] * 0.004);
    for (const r of inBib) {
      const name = /^[A-ZÀ-Þ][\p{L}'’-]+(?:\s+[A-ZÀ-Þ][\p{L}'’-]+)?\s*,?\s+(?:[A-Z]\.|[A-Z]{1,3}\b|and\b|&|et\b)/u.test(r.s) || /^(?:[A-Z]\.[\s-]*){1,3}[A-ZÀ-Þ][\p{L}'’-]+/u.test(r.s) || /^[一-龥]{1,4}[\s　]?[一-龥]{1,3}/.test(r.s);
      const out = !lefts.some((x) => x < r.x0 - 0.008 && r.x0 - x < 0.08); // ぶら下がりの字下げなら、出ている行だけが項目の頭
      if (r.start && name && out) list.push((now = { p, r, s: r.s })); else if (now && now.s.length < 400) now.s += " " + r.s;
    }
  }
  const items = [];
  for (const e of list) {
    const y = e.s.match(Y), n = e.s.replace(/^(?:[A-Z]\.[\s-]*)+/, "").match(/^([A-ZÀ-Þ][\p{L}'’-]+|[一-龥]{1,4})/u);
    if (!y || !n) continue;
    const key = "cite:" + n[1] + y[0] + (best.has("cite:" + n[1] + y[0]) ? "#" + items.length : "");
    best.set(key, { p: e.p, x: e.r.x0, y: Math.max(0, e.r.y0 - 0.004), name: key, kind: "cite", no: n[1] + " " + y[0], label: `文献 ${n[1]} ${y[0]}`, score: 3, from: [], run: e.r });
    items.push({ key, name: n[1], year: y[0], head: e.s.slice(0, y.index) });
  }
  if (items.length < 3) { items.forEach((i) => best.delete(i.key)); return; }
  pages.forEach((t, k) => {
    if (k + 1 > bib) return;
    let before = "";
    for (const r of runsOf(t)) {
      if (k + 1 === bib && /^(?:\d+\.?\s*)?(?:references|bibliography|参考文献|文献)/i.test(r.s)) break;
      for (const m of r.s.matchAll(/(?:1[89]|20)\d\d[a-z]?/g)) {
        const all = before + r.s, at = before.length + m.index, back = all.slice(Math.max(0, at - 90), at).replace(/^.*;/s, "");
        const hit = items.filter((i) => i.year === m[0] || i.year.replace(/[a-z]$/, "") === m[0]).map((i) => ({ i, d: back.lastIndexOf(i.name) })).filter((q) => q.d >= 0);
        if (!hit.length) continue;
        // 同じ姓と年が2つあれば、共著者の名前が合うほうを取る
        const second = (i) => { const w = back.slice(back.lastIndexOf(i.name) + i.name.length).match(/[A-ZÀ-Þ][\p{L}'’-]+/u); return w && i.head.includes(w[0]) ? 1 : 0; };
        hit.sort((a, b) => second(b.i) - second(a.i) || b.d - a.d);
        const from = at - back.length + hit[0].d - before.length;
        put(t, k + 1, r, hit[0].i.key, from >= 0 ? from : m.index, m.index + m[0].length);
      }
      before = (before + r.s + " ").slice(-90);
    }
  });
}

/** 押した所に、番号らしい文字があるか。{no:見えている文字, target:その番号が付いている側なら対応} を返す */
function numberAt(g, t, p, x, y) {
  const reach = (q) => x > q.x0 - 0.012 && x < q.x1 + 0.012 && y > q.y0 - 0.006 && y < q.y1 + 0.006;
  for (const r of runsOf(t)) {
    if (!reach(r)) continue;
    const marks = [new RegExp(EQ, "g"), /\[[^\[\]]{1,40}\]/g, ...KINDS.map(([, en, ja]) => new RegExp(`(?:\\b(?:${en})|(?:${ja}))\\s*${NUM}`, "gi"))];
    for (const re of marks) for (const m of r.s.matchAll(re)) {
      if (!rectsOf(t, r, m.index, m.index + m[0].length).some(reach)) continue;
      const own = g && m.index < 3 ? [...g.targets.values()].find((q) => q.run === r) : null;
      return { no: m[0].trim(), target: own || null };
    }
  }
  return null;
}

const groupOf = (kind) => (kind === "eq" || kind === "cite" || kind === "sec" ? kind : kind === "fig" || kind === "tab" ? "fig" : "thm");
/** PDFにもともとリンクが入っている種類は推測を使わない。real：ページ → もとからあるリンク */
function mergeGuess(g, real) {
  const n = {}, hit = {};
  for (const [p, l] of g.links) for (const q of l) {
    const k = groupOf(g.targets.get(q.dest.guess).kind), y = (q.y0 + q.y1) / 2;
    n[k] = (n[k] || 0) + 1;
    if ((real.get(p) || []).some((r) => q.x0 < r.x1 + 0.005 && q.x1 > r.x0 - 0.005 && y > r.y0 - 0.006 && y < r.y1 + 0.006)) hit[k] = (hit[k] || 0) + 1;
  }
  const use = (kind) => { const k = groupOf(kind); return n[k] > 0 && (hit[k] || 0) / n[k] < 0.2; };
  const cite = use("cite"), quiet = new Map(); // 引用の後ろの「Lemma 2.1」など。もとからのリンクがあるときは、同じ飛び先にする
  for (const [p, l] of g.notes) quiet.set(p, l.map((q) => {
    const m = q.mark, r = !cite && m && (real.get(m.p) || []).find((r) => m.x0 < r.x1 + 0.004 && m.x1 > r.x0 - 0.004 && (m.y0 + m.y1) / 2 > r.y0 - 0.006 && (m.y0 + m.y1) / 2 < r.y1 + 0.006);
    return { x0: q.x0, x1: q.x1, y0: q.y0, y1: q.y1, dest: r ? { real: r.dest, hint: q.dest.guess } : q.dest };
  }));
  return { quiet, targets: new Map([...g.targets].filter(([, t]) => use(t.kind))), links: new Map([...g.links].map(([p, l]) => [p, l.filter((q) => use(g.targets.get(q.dest.guess).kind))]).filter(([, l]) => l.length)) };
}
/** そのリンクと重なる推測の番号。リンクの飛び先がページの頭までしか分からないPDFで、場所と呼び名を補う */
function hintFor(g, p, l) {
  const y = (l.y0 + l.y1) / 2;
  let hit = null, w = 0;
  for (const q of g.links.get(p) || []) { const o = Math.min(q.x1, l.x1) - Math.max(q.x0, l.x0); if (y > q.y0 - 0.004 && y < q.y1 + 0.004 && o > w) { w = o; hit = q.dest.guess; } }
  return hit;
}
/** その場所を含む行の文。2段組では、となりの段の文を混ぜない */
function lineAt(t, f) {
  const y = (f.y0 + f.y1) / 2, x = (f.x0 + f.x1) / 2, row = runsOf(t).filter((r) => y > r.y0 && y < r.y1).sort((a, b) => a.x0 - b.x0);
  let i = row.findIndex((r) => x > r.x0 - 0.005 && x < r.x1 + 0.005), j = i;
  if (i < 0) return "";
  while (i > 0 && !row[i].start) i--;
  while (j + 1 < row.length && !row[j + 1].start) j++;
  return row.slice(i, j + 1).map((r) => r.s.trim()).join(" ");
}
const FROM_NAME = [["cite", /^(?:cite|bib|ref|b\d|cr\d)/i], ["eq", /^(?:equation|ams|eq|eqn|e\d|fd|disp)/i], ["fig", /^(?:figure|fig|f\d)/i], ["tab", /^(?:table|tab|tbl)/i], ["sec", /^(?:section|subsection|subsubsection|appendix|sec|chapter)/i], ["thm", /^(?:thm|theorem|lem|prop|cor|def|rem|ex|ass|hyp|conj|claim|prob|not)/i]];
const THMS = ["thm", "lem", "prop", "cor", "def", "rem", "ex", "ass", "conj", "claim", "prob"];
/** 行き先の切れたリンクが、どの番号を指していたか。飛び先の名前（equation.1.2 など）で種類を、リンクの所の文字で番号を決める。{key, no} */
function keyFor(g, p, l) {
  const t = g.pages[p - 1], name = typeof l.dest === "string" ? l.dest : "", y = (l.y0 + l.y1) / 2, x = (l.x0 + l.x1) / 2, hint = hintFor(g, p, l);
  const kind = (FROM_NAME.find((q) => q[1].test(name)) || [])[0], fits = (k) => !kind || groupOf(k) === groupOf(kind);
  if (hint && fits(g.targets.get(hint).kind)) return { key: hint, no: "" };
  const near = [];
  for (const r of t ? runsOf(t) : []) {
    if (y < r.y0 - 0.004 || y > r.y1 + 0.004 || l.x1 < r.x0 - 0.01 || l.x0 > r.x1 + 0.01) continue;
    for (const m of r.s.matchAll(/(?:\d{1,3}(?:\.\d{1,3}){0,3}|[A-Z]\.\d{1,3}(?:\.\d{1,3})?)[a-z]?(?![a-z\d])/g)) {
      const q = rectsOf(t, r, m.index, m.index + m[0].length)[0];
      if (!q) continue;
      const d = Math.abs((q.x0 + q.x1) / 2 - x);
      if (d < Math.max(0.014, (l.x1 - l.x0) / 2 + 0.006)) near.push({ d, no: m[0], before: r.s.slice(0, m.index) });
    }
  }
  near.sort((a, b) => a.d - b.d);
  for (const c of near) {
    const open = c.before.lastIndexOf("["), inCite = open >= 0 && !c.before.slice(open).includes("]");
    const word = KINDS.find(([, en, ja]) => new RegExp(`(?:\\b(?:${en})|(?:${ja}))[\\s\\d.,–-]*(?:and\\s*)?$`, "i").test(c.before));
    const try1 = kind === "thm" ? [...(word ? [word[0]] : []), ...THMS] : kind ? [kind] : inCite ? ["cite"] : word ? [word[0]] : ["eq"];
    for (const k of try1) if (g.targets.has(k + ":" + c.no)) return { key: k + ":" + c.no, no: c.no };
  }
  if (kind === "eq") { const n = name.replace(/^[^\d]*/, ""), last = n.split(".").pop(); for (const k of [n, last]) if (k && !near.length && g.targets.has("eq:" + k)) return { key: "eq:" + k, no: k }; }
  return { key: null, no: near.length ? near[0].no : "" };
}
/* 「(20)–(23)」のような範囲の、間の番号 */
const RNO = "(?:\\d{1,3}(?:\\.\\d{1,3}){0,3}|[A-Z]\\.\\d{1,3}(?:\\.\\d{1,3})?)[a-z]?['′]?";
const RANGE = new RegExp(`([(\\[]\\s*)?(${RNO})(\\s*[)\\]])?\\s*(–|—|-|‐|−|〜|~|\\bto\\b|\\bthrough\\b|から)\\s*([(\\[]\\s*)?(${RNO})(\\s*[)\\]])?`, "g");
const PLURAL = /(?:\b(?:equations|eqs?n?s?\.|formulas|formulae|estimates|inequalities|conditions|relations|identities|assumptions|hypotheses|properties|statements|systems?|problems?|bounds|between|from)|式|条件|評価|不等式|系|方程式|仮定)\s*$/i;
const partsOf = (no) => (no.replace(/′/g, "'").match(/[A-Z]|\d+|[a-z]|'/g) || []).map((q) => (/^\d/.test(q) ? [1, +q] : [/[A-Z]/.test(q) ? 2 : 0, q.charCodeAt(0)]));
/** 番号の大小。2.9 < 2.10 < 3.1 < A.1、1.1 < 1.1a < 1.1b */
function byNo(a, b) {
  const p = partsOf(a), q = partsOf(b);
  for (let i = 0; i < Math.max(p.length, q.length); i++) { if (!p[i]) return -1; if (!q[i]) return 1; const d = p[i][0] - q[i][0] || p[i][1] - q[i][1]; if (d) return d; }
  return 0;
}
/** 範囲で書かれた所と、その間にある番号の一覧。[{keys:[間の番号], p, x0,x1,y0,y1}]
    linkKind(p, 場所)：そこにあるリンクの種類（なければ空）。括弧も「補題」などの語もない「5–7」は、両端がリンクのときだけ範囲とみなす */
function rangesOf(g, linkKind) {
  const out = [], order = new Map(), wide = new Set();
  for (const [key, t] of g.targets) { if (!order.has(t.kind)) order.set(t.kind, []); order.get(t.kind).push({ key, no: t.no, p: t.p, x: t.x || 0, y: t.y }); }
  for (const [kind, l] of order) { // 文書に出てくる順。2段組は左の段から
    const lefts = l.filter((t) => t.x > 0.3 && t.x < 0.5).length, two = kind === "eq" ? lefts > l.length * 0.2 : l.filter((t) => t.x > 0.45).length > l.length * 0.15;
    if (two) wide.add(kind);
    const col = (t) => (two && t.x > 0.5 ? 1 : 0);
    l.sort((a, b) => a.p - b.p || col(a) - col(b) || a.y - b.y);
  }
  const between = (kind, a, b) => {
    const l = order.get(kind) || [], i = l.findIndex((t) => t.no === a), j = l.findIndex((t) => t.no === b);
    if (i < 0 || j < 0 || byNo(a, b) >= 0 || (kind !== "cite" && i >= j)) return null;
    if (kind === "cite" && !(/^\d+$/.test(a) && /^\d+$/.test(b))) return null;
    const m = (kind === "cite" ? l : l.slice(i + 1, j)).filter((t) => byNo(a, t.no) < 0 && byNo(t.no, b) < 0);
    return m.length && m.length <= 40 ? m.map((t) => t.key) : null;
  };
  let inBib = false;
  g.flow.forEach(({ p, r }, k) => {
    if (g.bib && p >= g.bib && /^(?:\d+\.?\s*)?(?:references|bibliography|literature cited|参考文献|引用文献|文献)\s*$/i.test(r.s.trim())) inBib = true;
    if (r.eqNo || !/\d/.test(r.s)) return;
    const v = g.ahead(k, 60), prev = k ? g.flow[k - 1].r.s.slice(-60) + " " : "";
    for (const m of v.s.matchAll(RANGE)) {
      if (m.index >= r.s.length) break;
      const [, o1, a0, c1, con, o2, b0, c2] = m, a = clean(a0), b = clean(b0), end = m.index + m[0].length;
      const ia = m.index + (o1 || "").length, ib = end - (c2 || "").length - b0.length, before = (prev + v.s.slice(0, m.index)).slice(-60), after = v.s.slice(end, end + 16);
      if (g.isOther(r, ia)) continue;
      if (!o1 && /[\d.A-Za-z]$/.test(before)) continue; // 番号の途中
      if (!c2 && /^(?:\d|\.\d|[A-Za-z])/.test(after)) continue;
      const sa = g.segsOf(v, ia, ia + a0.length), sb = g.segsOf(v, ib, ib + b0.length);
      if (!sa.length || !sb.length) continue;
      const ra = rectsOf(sa[0][0], sa[0][2], sa[0][3], sa[0][4])[0], rb = rectsOf(sb[0][0], sb[0][2], sb[0][3], sb[0][4])[0];
      if (!ra || !rb) continue;
      const la = linkKind(sa[0][1], ra), lb = linkKind(sb[0][1], rb), linked = la && la === lb ? la : "";
      const wm = KINDS.find(([kd, en, ja]) => kd !== "sec" && new RegExp(`(?:\\b(?:${en})|(?:${ja}))[\\s\\d.,]*(?:and\\s*)?$`, "i").test(before)), plural = wm && /(?:s\.?|corollaries|lemmata|hypotheses)[\s\d.,]*(?:and\s*)?$|[一-龥ァ-ヶ][\s\d.,]*$/i.test(before);
      const br = before.slice(before.lastIndexOf("[")), cite = (o1 || "").startsWith("[") || (before.includes("[") && !br.includes("]") && /^\[[\s\d,;–-]*$/.test(br));
      const round = (o1 || "").startsWith("(") && ((c1 && (o2 || "").startsWith("(") && c2) || (!c1 && !o2 && (c2 || "").trim() === ")")); // (20)–(23) か (20–23)
      let kind = cite ? "cite" : round ? (wm && wm[0] !== "eq" && !g.targets.has("eq:" + a) ? wm[0] : "eq") : linked || (wm && wm[0]) || (/\b(?:eqs?n?s?\.|equations?)[\s\d.,]*$/i.test(before) ? "eq" : "");
      if (kind === "thm" && linked) kind = [...(wm ? [wm[0]] : []), ...THMS].find((q) => g.targets.has(q + ":" + a) && g.targets.has(q + ":" + b)) || "";
      if (!kind || (inBib && !linked)) continue;
      if (/(?:\bpp?\.|pages?|vol\.|頁)\s*$/i.test(before) || /(?:subtract\w*|difference|minus|差)\W*(?:\w+\W+){0,3}$/i.test(before)) continue;
      if (con === "−" && kind === "eq" && !PLURAL.test(before)) continue; // 数式のマイナスは、式の引き算かもしれない
      if (con === "to" && !(kind === "eq" ? PLURAL.test(before) : plural)) continue; // 「apply (20) to (23)」と区別する
      if (con === "to" && /\b(?:appl|add|compar|substitut|insert|return|reduc|plug|pass|go|lead|switch)\w*\b[^.;]{0,30}$/i.test(before)) continue;
      if (con === "から" && !/^\s*(?:まで|の|、|,|\)|を(?!\s*(?:得|導|示))|および|と(?!\s*(?:な|分|わ)))/.test(after)) continue; // 「(20)から(23)が従う」と区別する
      const keys = between(kind, a, b);
      if (keys) out.push({ keys, a: kind + ":" + a, b: kind + ":" + b, p: sa[0][1], ...ra });
    }
  });
  return out;
}

/** もとの飛び先 t を、推測 h で補う。食い違うときは、もとの飛び先を信じる */
function refine(t, h) {
  if (!t || !h) return t;
  const d = Math.abs(h.y - t.y), same = h.p === t.p && (t.y < 0.09 ? d > 0.05 : d > 0.07 && d < 0.2), // ページの頭や、少しずれた所を指すリンク
     next = h.p === t.p + 1 && t.y > 0.6 && h.y < 0.35; // 次のページの頭に送られた定理など
  return same || next ? { ...t, p: h.p, x: h.x, y: h.y } : t;
}
/** その高さにある見出しや式番号の呼び名。もとからリンクのあるPDFで、窓の題に使う */
function nameAt(g, p, y) {
  let hit = null, far = 0.035;
  for (const q of g.targets.values()) { if (q.p !== p) continue; const d = Math.abs(q.y - y); if (d < far) { far = d; hit = q; } }
  return hit && hit.label;
}

const api = { rectsOf, byNo, clean, NAME, RNO, groupOf, guessRefs, mergeGuess, nameAt, runsOf, hintFor, refine, numberAt, keyFor, rangesOf, lineAt, kindOfName: (n) => (FROM_NAME.find((q) => q[1].test(n)) || [])[0] || "" };
if (typeof module !== "undefined") module.exports = api; else self.Guess = api;
}
