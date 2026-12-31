// 棚（論文の一覧）と読む画面。保存は store.js、PDFとの行き来は pdfio.js、渡すのは share.js に任せる。
"use strict";
{
const VERSION = "10"; // 直すたびに上げる。「番号」の窓に出る
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const UI_KEY = "ronbun-kakunin.ui.v1";
let ui = { open: null, finger: false, peek: 0.62, flat: true, show: "todo" };
try { ui = { ...ui, ...JSON.parse(localStorage.getItem(UI_KEY) || "{}") }; } catch (e) { /* 既定のまま */ }
if (!(ui.peek >= 0.2 && ui.peek <= 1)) ui.peek = 0.62;
const saveUi = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch (e) { /* 覚えないだけ */ } };
const newId = (h) => h + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const openDlg = (d) => (d.showModal ? d.showModal() : d.setAttribute("open", "")), closeDlg = (d) => (d.close ? d.close() : d.removeAttribute("open"));

let store = null, papers = [], cur = null, ink = new Map(), undo = [];

/* ---- 棚 ---- */
const day = (t) => { const d = new Date(t); return d.getMonth() + 1 + "/" + d.getDate(); };
function drawShelf() {
  papers.sort((a, b) => b.used - a.used);
  $("none").hidden = !!papers.length;
  $("papers").replaceChildren(...papers.map((p) => {
    const box = el("article", "paper"), b = el("button", "open"), s = el("span", "sheet"), e = el("button", "", "名前・消す"), out = el("button", "", "PDFで渡す"), row = el("div", "edit");
    if (p.thumb) { const i = el("img"); i.src = p.thumb; i.alt = ""; s.append(i); }
    if (p.inked) s.append(el("i", "", "書き込み " + p.inked + "ページ"));
    b.append(s, el("b", "", p.name), el("small", "", p.pages + "ページ・" + day(p.used)));
    b.onclick = () => openPaper(p.id);
    e.onclick = () => openEdit(p);
    out.onclick = () => handOver(p, null);
    row.append(out, e);
    box.append(b, row);
    return box;
  }));
}
function say(t, bad) { $("said").hidden = !t; $("said").textContent = t || ""; $("said").style.color = bad ? "var(--bad)" : ""; }

const baseName = (n) => n.replace(/\.pdf$/i, "").replace(/_書き込み$/, "").trim() || "名前のない論文";
async function thumbOf(doc) {
  try {
    const c = document.createElement("canvas"), page = await doc.getPage(1);
    await renderPage(page, c, 360, null, 1).promise;
    return c.toDataURL("image/jpeg", 0.75);
  } catch (e) { console.warn("thumb", e); return ""; }
}
let adding = false;
async function addFiles(files) {
  if (adding || !files.length) return;
  adding = true;
  $("pick").disabled = true;
  const good = [], bad = [];
  for (const f of files) {
    $("pickT").textContent = files.length > 1 ? `読み込んでいます ${good.length + bad.length + 1}/${files.length}` : "読み込んでいます";
    say("");
    try { good.push(await addOne(f)); } catch (e) { console.warn(e); bad.push(`「${f.name}」${whyNot(e)}`); }
  }
  adding = false;
  $("pick").disabled = false; $("pick").value = "";
  $("pickT").textContent = "PDFを足す";
  drawShelf();
  const w = good.filter((g) => g.lines);
  say([...bad, ...w.map((g) => `「${g.name}」に入っていた書き込みも読み込みました。続きを書けます。`), ...good.filter((g) => g.locked).map((g) => `「${g.name}」は保護されたPDFなので、読んで書き込めますが、書き込みを入れたPDFは作れません。`)].join(" "), bad.length);
  if (good.length === 1 && !bad.length && !good[0].locked) openPaper(good[0].id);
}
function whyNot(e) {
  if (e && e.name === "PasswordException") return "はパスワードが要るPDFなので、開けませんでした。";
  if (e && (e.name === "QuotaExceededError" || /quota/i.test(e.message || ""))) return "は、端末の空きが足りず保存できませんでした。";
  if (e && (e.name === "InvalidPDFException" || e.name === "MissingPDFException")) return "はPDFとして読めませんでした。";
  return "を足せませんでした。" + ((e && e.message) || "");
}
async function addOne(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let base = bytes, marks = new Map(), locked = false, margin;
  const doc = await openPdf(bytes); // 読めないPDFはここで止まる
  const thumb = await thumbOf(doc), pages = doc.numPages;
  doc.destroy();
  try { const r = await PdfIO.readPdf(bytes); base = r.base; marks = r.ink; locked = r.locked; if (r.margin) margin = true; }
  catch (e) { console.warn("read", e); locked = true; }
  const t0 = Date.now(), id = newId("p"), rows = new Map();
  let k = 0;
  let span = 1e6;
  for (const l of marks.values()) for (const s of l) span += (s.g || 0) * 1000 + 1;
  let at = t0 - span; // 書いた順と、線の間の時間を保つ
  for (const [p, l] of marks) rows.set(p, l.map(({ g, ...s }) => { k++; at += (g || 0) * 1000 + 1; return { ...s, id: newId("s"), t: at }; }));
  const paper = { id, name: baseName(file.name), pages, bytes: base.length, added: t0, used: t0, inked: rows.size, thumb, locked, ...(margin ? { margin } : {}) };
  await store.add(paper, base, rows);
  papers.push(paper);
  return { ...paper, lines: k };
}
$("pick").addEventListener("change", () => addFiles([...$("pick").files]));
for (const t of ["dragover", "dragleave", "drop"]) document.addEventListener(t, (e) => {
  e.preventDefault();
  document.body.classList.toggle("over", t === "dragover" && !cur);
  if (t === "drop" && !cur && e.dataTransfer) addFiles([...e.dataTransfer.files].filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf"));
});

let editing = null;
function openEdit(p) { editing = p; $("edName").value = p.name; $("edH").hidden = true; $("edDel").textContent = "棚から消す"; openDlg($("ed")); }
$("edOk").onclick = async () => {
  const n = $("edName").value.trim(), p = editing;
  closeDlg($("ed"));
  if (!p || !n || n === p.name) return;
  p.name = n; drawShelf();
  try { await store.patch(p.id, { name: n }); } catch (e) { say("名前を保存できませんでした。", true); }
};
$("edName").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); $("edOk").click(); } });
$("edX").onclick = () => closeDlg($("ed"));
$("edDel").onclick = async () => {
  if ($("edH").hidden) { $("edH").hidden = false; $("edDel").textContent = "もう一度押すと消えます"; return; }
  const p = editing;
  closeDlg($("ed"));
  try { await store.remove(p.id); papers = papers.filter((q) => q !== p); say("「" + p.name + "」を消しました。"); } catch (e) { say("消せませんでした。", true); }
  drawShelf();
};

/* ---- 論文を開く ---- */
const stage = makeStage($("scroll"), {
  page(p) { $("pageSel").value = p; },
  stroke: (p, s) => { const q = { id: newId("s"), c: s.c, w: s.w, p: s.p, t: Date.now() }; change(p, [q], []); pushUndo({ p, del: [q] }); },
  erase: (p, list) => { change(p, [], list); pushUndo({ p, add: list }); },
  zoom(z, whole) { $("fit").hidden = Math.abs(z - 1) < 0.02 && whole > 0.97; $("fit").textContent = Math.abs(z - 1) < 0.02 ? "ページ全体" : "幅に合わせる"; },
  view: keepPlace,
  links: (page) => linksOf(page),
  link(dest, at) { tip(""); peekFrom = []; if (dest && dest.none != null) noWay(dest.none); else openPeek(dest, at); },
  blank(p, x, y, at) { closePeek(); aboutNumber(p, x, y, at); },
  refs(name, at) { peekFrom = []; openPeek({ list: name }, at); },
  margin() { setMargin(true); },
});
function cover(t) { $("cover").hidden = !t; $("coverText").textContent = t || ""; }
async function openPaper(id) {
  const p = papers.find((q) => q.id === id);
  if (!p) return;
  closePaper();
  cur = p; ui.open = id; saveUi();
  say("");
  $("shelf").hidden = true; $("read").hidden = false;
  $("title").textContent = p.name; $("bad").textContent = "";
  cover("開いています");
  try {
    const [bytes, rows] = await Promise.all([store.file(id), store.ink(id)]);
    if (cur !== p) return;
    if (!bytes) throw new Error("PDFがこの端末に残っていません。");
    const doc = await openPdf(bytes);
    if (cur !== p) { doc.destroy(); return; }
    ink = new Map([...rows].map(([n, l]) => [n, l.map(withPts)]));
    drawMargin();
    await stage.open(doc);
    if (cur !== p) return;
    cover("");
    stage.setInk(new Map(ink), [...ink.keys()]);
    drawPages(); drawList();
    if (p.spot) stage.toSpot(p.spot); else stage.go(1);
    p.used = Date.now();
    store.patch(id, { used: p.used }).catch(() => {});
    loadNumbers(doc);
  } catch (e) { console.error(e); if (cur === p) cover("この論文を開けませんでした。" + ((e && e.message) || "")); }
}
function closePaper() {
  if (cur && stage.ready) { clearTimeout(placeTimer); cur.spot = stage.spot(); store.patch(cur.id, { spot: cur.spot }).catch(() => {}); }
  const doc = stage.pdf();
  closePeek(); closeFind(); closeSheet(); closeWalk(); checked = null; tip(""); refs = guess = all = found = own = dead = where = null; jumpBack = []; drawBack();
  cur = null; ink = new Map(); undo = []; drawUndo();
  stage.close();
  if (doc) setTimeout(() => doc.destroy(), 0);
}
$("back").onclick = () => { closePaper(); ui.open = null; saveUi(); $("read").hidden = true; $("shelf").hidden = false; drawShelf(); };
let placeTimer = 0;
function keepPlace() {
  clearTimeout(placeTimer);
  placeTimer = setTimeout(() => { if (cur && stage.ready) { cur.spot = stage.spot(); store.patch(cur.id, { spot: cur.spot }).catch(() => {}); } }, 1200);
}
function drawPages() {
  $("pageSel").replaceChildren(...Array.from({ length: stage.pages }, (_, i) => { const o = el("option", "", "p." + (i + 1) + ((ink.get(i + 1) || []).length ? "　書き込みあり" : "")); o.value = i + 1; return o; }));
  $("pageSel").value = stage.page;
}
$("prev").onclick = () => stage.turn(-1);
$("next").onclick = () => stage.turn(1);
function drawFlat() { stage.setFlat(ui.flat); $("flow").setAttribute("aria-pressed", ui.flat); }
$("flow").onclick = () => { ui.flat = !ui.flat; saveUi(); drawFlat(); };
$("pageSel").onchange = () => stage.go(+$("pageSel").value);
$("fit").onclick = () => stage.fit();

/* ---- 書き込み ---- */
const withPts = (s) => ({ ...s, pts: s.pts || shapeOf(s.p) }), bare = ({ id, c, w, p, t, d }) => (d ? { id, c, w, p, t, d } : { id, c, w, p, t });
function change(p, add, del) {
  const gone = new Set(del.map((s) => s.id)), had = (ink.get(p) || []).length;
  const l = (ink.get(p) || []).filter((s) => !gone.has(s.id)).concat(add.map(withPts)).sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
  if (l.length) ink.set(p, l); else ink.delete(p);
  stage.setInk(new Map(ink), [p]);
  const me = cur;
  store.patchInk(me.id, p, add.map(bare), [...gone]).then(() => { if (cur === me) $("bad").textContent = ""; }, (e) => {
    console.error(e);
    if (cur === me) $("bad").textContent = "保存できていません。先に「PDFで渡す」で書き出してください";
  });
  if (!!had !== !!l.length) {
    me.inked = ink.size;
    store.patch(me.id, { inked: me.inked }).catch(() => {});
    drawPages();
  }
  drawList(); followInk();
}
/** 右の余白。論文ごとに覚える（p.margin：true＝出す、false＝しまう、なし＝使ったことがない） */
function drawMargin() { const on = !!(cur && cur.margin); stage.setMargin(on ? MARGIN : 0, !!cur && cur.margin != null); $("mgn").setAttribute("aria-pressed", on); }
function setMargin(on) {
  if (!cur || !!cur.margin === on) return;
  closePeek();
  cur.margin = on;
  store.patch(cur.id, { margin: on }).catch(() => {});
  drawMargin(); showWalk();
}
$("mgn").onclick = () => setMargin(!(cur && cur.margin));
function pushUndo(u) { undo.push(u); drawUndo(); }
function drawUndo() { $("undo").disabled = !undo.length; }
$("undo").onclick = () => { const u = undo.pop(); drawUndo(); if (u) change(u.p, u.add || [], u.del || []); };
function setErase(on) { stage.setTool({ erase: on }); $("erase").setAttribute("aria-pressed", on); }
for (const b of document.querySelectorAll(".dot")) b.onclick = () => {
  stage.setTool({ c: b.dataset.c }); setErase(false);
  for (const q of document.querySelectorAll(".dot")) q.setAttribute("aria-pressed", q === b);
};
$("erase").onclick = () => setErase($("erase").getAttribute("aria-pressed") !== "true");
function drawFinger() { stage.setTool({ finger: ui.finger }); $("finger").setAttribute("aria-pressed", ui.finger); }
$("finger").onclick = () => { ui.finger = !ui.finger; saveUi(); drawFinger(); };

/* ---- PDFで渡す ---- */
let made = null, outNo = 0;
const outName = (n, marks) => n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 80) + (marks.size ? "_書き込み" : "") + ".pdf";
$("share").onclick = () => { if (cur && stage.ready) handOver(cur, ink); };
/** 書き込みを入れたPDFを作って、渡す窓を出す。marks が null なら（棚から）、保存してある書き込みを使う */
async function handOver(p, marks) {
  const my = ++outNo, off = () => my !== outNo || !$("out").open;
  made = null;
  $("outT").textContent = p.name;
  $("outP").textContent = "PDFを作っています";
  $("outShare").hidden = $("outSave").hidden = $("outH").hidden = true;
  openDlg($("out"));
  await new Promise((r) => setTimeout(r, 30)); // 先に窓を見せる
  try {
    const [base, rows] = await Promise.all([store.file(p.id), marks || store.ink(p.id)]), l = [...rows.values()].filter((q) => q.length).length;
    if (off()) return;
    if (!base) throw new Error("PDFがこの端末に残っていません。");
    const used = p.margin != null, bytes = await PdfIO.writePdf(base, rows, used), wide = used ? [...rows.values()].filter((q) => q.some((s) => inMargin(s.pts || shapeOf(s.p)))).length : 0;
    if (l) await check(bytes, rows, p.pages);
    if (off()) return;
    made = { bytes, name: outName(p.name, rows) };
    $("outP").textContent = l ? `${l}ページの書き込みを入れました。${wide ? `余白に書いた${wide}ページは、紙を右に広げてあります。` : ""}` : "まだ書き込みがありません。元のPDFのまま渡せます。";
    $("outH").hidden = !l;
    const can = canShareFile(bytes, made.name);
    $("outShare").hidden = !can; $("outSave").hidden = false;
    $("outSave").className = can ? "" : "pri";
  } catch (e) {
    console.error(e);
    if (off()) return;
    $("outP").textContent = p.locked || (e && e.code === "locked") ? "このPDFは保護されているので、書き込みを入れたPDFを作れません。保護のないPDFを足してください。" : "PDFを作れませんでした。" + ((e && e.message) || "");
  }
}
/** できたPDFを開き直して、ページ数・線の数・元のPDFが合うか確かめてから渡す */
async function check(bytes, marks, pages) {
  const doc = await openPdf(bytes), n = doc.numPages;
  doc.destroy();
  if (n !== pages) throw new Error("ページ数が合いません。");
  const r = await PdfIO.readPdf(bytes);
  for (const [p, l] of marks) if ((r.ink.get(p) || []).length !== l.length) throw new Error("p." + p + "の書き込みが入りませんでした。");
}
$("outShare").onclick = async () => {
  if (!made) return;
  const r = await shareFile(made.bytes, made.name);
  if (r === "ok") closeDlg($("out"));
  else if (r === "ng") { $("outShare").hidden = true; $("outSave").className = "pri"; $("outP").textContent = "この画面では共有メニューを出せませんでした。保存してから送ってください。"; }
};
$("outSave").onclick = async () => {
  if (!made) return;
  const r = await saveFile(made.bytes, made.name);
  $("outP").textContent = r === "ok" ? "保存の画面に渡しました。" : r === "no" ? "保存をやめました。" : "この画面では保存できませんでした。もう一度押すか、ほかのブラウザで開いてください。";
};
$("outX").onclick = () => closeDlg($("out"));
$("out").addEventListener("close", () => { made = null; });

/* ---- 番号：もとからあるリンクと、ない場合の推測 ---- */
let ranges = [], checked = null;
let refs = null, guess = null, all = null, own = null, dead = null, where = null, shift = 0;
/** own：行き先の分かるリンク、dead：行き先の切れたリンクのうち、文字からも補えなかったもの */
async function linksOf(page) {
  const p = page.pageNumber;
  if (!own) return readLinks(page); // まだ調べている途中
  const l = (own.get(p) || []).map((q) => { const hint = all && Guess.hintFor(all, p, q); return hint ? { ...q, dest: { real: q.dest, hint } } : q; });
  return l.concat((guess && guess.links.get(p)) || [], (guess && guess.quiet.get(p)) || [], (dead && dead.get(p)) || []);
}
/** もとからのリンクの飛び先。表紙を足すなどでページがずれているPDFでは、ずれを直す */
async function whereIs(dest) { const t = where && (await where(dest)); return t && shift ? { ...t, p: Math.min(stage.pages, Math.max(1, t.p + shift)) } : t; }
/** 飛び先を文字からの推測と比べる。ずれの大きさと、信じてよいかを返す */
async function judge(g, live) {
  const by = new Map(), rows = [];
  let n = 0, near = 0;
  for (const [p, l] of live) for (const q of l) {
    const h = g.targets.get(Guess.hintFor(g, p, q));
    if (!h || h.score < 3 || !/^(eq|cite)$/.test(h.kind)) continue;
    const t = await where(q.dest);
    if (!t) continue;
    const d = h.p - t.p;
    n++; if (Math.abs(d) <= 1) near++;
    by.set(d, (by.get(d) || 0) + 1);
    rows.push({ d, p: t.p, y: Math.abs(h.y - t.y) < 0.1 });
  }
  const [d, c] = [...by].sort((a, b) => b[1] - a[1])[0] || [0, 0];
  const same = rows.filter((r) => r.d === d), real = new Set(same.map((r) => r.p)).size > 1 || same.filter((r) => r.y).length >= c * 0.6; // 全部が同じ所を指すだけの壊れ方と区別する
  if (n >= 5 && d && c >= n * 0.7 && real) return { shift: d, ok: true };
  return { shift: 0, ok: n < 5 || near >= n * 0.4 };
}
async function loadNumbers(pdf) {
  refs = guess = all = own = dead = checked = null; shift = 0; ranges = [];
  const alive = () => pdf === stage.pdf(), st = (found = { busy: true, own: 0, cut: 0, kinds: {}, errs: [], chars: 0, lost: 0 });
  where = makeDests(pdf);
  drawNums();
  const live = new Map(), cut = new Map(), sort = (m, p, q) => { if (!m.has(p)) m.set(p, []); m.get(p).push(q); };
  for (let p = 1; p <= pdf.numPages; p++) {
    try { for (const q of await readLinks(await pdf.getPage(p))) sort((await where(q.dest)) ? live : cut, p, q); } catch (e) { console.warn("links", p, e); if (st.errs.length < 3) st.errs.push("p." + p + "のリンク：" + ((e && e.message) || e)); }
    if (!alive()) return;
  }
  const count = (m) => [...m.values()].reduce((n, l) => n + l.length, 0);
  st.own = count(live); st.cut = count(cut);
  let m = new Map();
  try {
    const g = await Guess.guessRefs(pdf, alive);
    if (!g || !alive()) return;
    all = g; st.chars = g.chars; st.lost = g.lost; st.sample = g.seen + "か所（行き先の候補 " + g.targets.size + "）";
    const v = await judge(g, live);
    if (!alive()) return;
    shift = v.shift; st.shift = v.shift;
    if (!v.ok) { for (const [p, l] of live) for (const q of l) sort(cut, p, q); live.clear(); st.cut += st.own; st.own = 0; st.wrong = true; } // どれも違う所を指している
    const u = Guess.mergeGuess(g, live), none = new Map();
    for (const [p, l] of cut) for (const q of l) { // 行き先の切れたリンクを、文字から補う
      const f = Guess.keyFor(g, p, q), t = f.key && g.targets.get(f.key), y = (q.y0 + q.y1) / 2;
      if (!t) { sort(none, p, { ...q, dest: { none: f.no } }); continue; }
      if (!u.targets.has(f.key)) u.targets.set(f.key, t);
      if ((u.links.get(p) || []).some((r) => r.dest.guess === f.key && r.x0 < q.x1 && r.x1 > q.x0 && y > r.y0 - 0.004 && y < r.y1 + 0.004)) continue;
      sort(u.links, p, { x0: q.x0, x1: q.x1, y0: q.y0, y1: q.y1, dest: { guess: f.key } });
      t.from.push({ p, x0: q.x0, x1: q.x1, y0: q.y0, y1: q.y1 });
    }
    guess = u; dead = none; st.none = count(none);
  } catch (e) { console.warn("guess", e); if (alive()) st.errs.push("推測：" + ((e && e.message) || e)); }
  if (!alive()) return;
  if (!guess) dead = new Map([...cut].map(([p, l]) => [p, l.map((q) => ({ ...q, dest: { none: "" } }))]));
  own = live;
  try {
    m = (await readRefs(live, whereIs, alive)) || m;
    if (!alive()) return;
    if (all) for (const t of m.values()) { // 飛び先がページの頭だけのリンクを、推測で補う
      const f = t.from[0], h = f && all.targets.get(Guess.hintFor(all, f.p, f));
      if (h) { const q = Guess.refine(t, h); t.p = q.p; t.y = q.y; t.title = h.label; }
    }
  } catch (e) { console.warn("refs", e); st.errs.push("リンク：" + ((e && e.message) || e)); }
  if (guess) for (const t of guess.targets.values()) if (t.from.length) st.kinds[t.kind] = (st.kinds[t.kind] || 0) + t.from.length;
  refs = new Map([...m, ...(guess ? guess.targets : [])]);
  if (all) try { addRanges(all, live); } catch (e) { console.warn("ranges", e); }
  showCounts(refs);
  stage.setGuess(guess ? guess.links : new Map());
  if (all) try {
    const names = st.own ? Object.keys((await pdf.getDestinations()) || {}) : [];
    const c = await Check.checkNumbers(all, { live, dead, ranges, names, where, trust: !st.wrong && !st.shift });
    if (!alive()) return;
    checked = c;
  } catch (e) { console.warn("check", e); st.errs.push("点検：" + ((e && e.message) || e)); }
  if (!alive()) return;
  st.busy = false;
  drawNums();
  if (!(st.own + guessed())) tip(st.errs.length ? "番号を調べられませんでした。上の「番号なし」を押すと理由が出ます。" : !st.chars ? "このPDFは文字を読み取れないので、番号の窓と検索は使えません（ページが画像になっているようです）。" : "このPDFでは番号を見つけられませんでした。上の「番号なし」に、分かったことを出しています。");
}
/** 「(20)–(23)」の間の番号も、使っている所に数える */
function addRanges(g, live) {
  const at = (l, p, r) => (l.get(p) || []).find((q) => (r.x0 + r.x1) / 2 > q.x0 - 0.006 && (r.x0 + r.x1) / 2 < q.x1 + 0.006 && (r.y0 + r.y1) / 2 > q.y0 - 0.004 && (r.y0 + r.y1) / 2 < q.y1 + 0.004);
  const linkKind = (p, r) => {
    const q = at(live, p, r), k = q && typeof q.dest === "string" ? Guess.kindOfName(q.dest) : "", h = guess && at(guess.links, p, r);
    return k || (h ? g.targets.get(h.dest.guess).kind : "");
  };
  const list = (ranges = Guess.rangesOf(g, linkKind)), real = new Map(); // real：推測の番号 → もとからのリンクの飛び先の名前
  for (const t of refs.values()) if (t.score == null) for (const f of t.from.slice(0, 3)) { const h = Guess.hintFor(g, f.p, f); if (h && !real.has(h)) real.set(h, t.name); }
  const made = new Map();
  for (const r of list) for (const key of r.keys) {
    const t0 = refs.get(key) || refs.get(real.get(key)) || made.get(key) || { ...g.targets.get(key), from: [] };
    if (!refs.has(t0.name)) made.set(key, t0);
    if (!t0.from.some((f) => f.p === r.p && Math.abs(f.x0 - r.x0) < 0.002 && Math.abs(f.y0 - r.y0) < 0.002)) t0.from.push({ p: r.p, x0: r.x0, x1: r.x1, y0: r.y0, y1: r.y1, range: true });
    t0.from.sort((a, b) => a.p - b.p || a.y0 - b.y0 || a.x0 - b.x0);
  }
  for (const t of made.values()) refs.set(t.name, t);
}
/* 番号をいくつ見つけたか。0件や失敗のときも、だまっていない */
let found = null;
const guessed = () => (found ? Object.values(found.kinds).reduce((a, b) => a + b, 0) : 0);
function drawNums() {
  const n = found ? found.own + guessed() : 0;
  $("nums").textContent = !found || found.busy ? "番号を調べています" : n ? "番号 " + n : "番号なし";
  if ($("info").open) drawInfo();
  const c = checked ? checked.reduce((k, s) => k + (s.soft ? 0 : s.items.length), 0) : 0;
  $("chkN").textContent = c || "";
  if (sheet === "chk") drawCheck();
}
const GROUP = [["式", ["eq"]], ["定理・補題など", ["thm", "lem", "prop", "cor", "def", "rem", "ex", "ass", "conj", "claim", "prob"]], ["図・表", ["fig", "tab"]], ["節", ["sec"]], ["引用", ["cite"]]];
function drawInfo() {
  if (!found) return;
  const row = (t, v) => { const p = el("p", "", t); p.append(el("b", "", v)); return p; }, out = [row("PDFに入っているリンク", found.own + "か所")];
  if (found.cut) { out.push(row(found.wrong ? "行き先の合わないリンク" : "行き先の切れたリンク", found.cut + "か所")); if (!found.busy) out.push(row("うち文字から補えたもの", found.cut - (found.none == null ? found.cut : found.none) + "か所")); }
  if (found.shift) out.push(row("ページのずれを直した", (found.shift > 0 ? "+" : "") + found.shift + "ページ"));
  for (const [t, ks] of GROUP) { const n = ks.reduce((a, k) => a + (found.kinds[k] || 0), 0); if (n) out.push(row("推測した" + t, n + "か所")); }
  if (found.lost) out.push(row("文字を読めなかったページ", found.lost + "ページ"));
  out.push(row("読み取れた文字", found.chars + "字"));
  if (found.sample) out.push(row("番号らしい文字", found.sample));
  for (const e of found.errs) out.push(row("失敗", String(e).slice(0, 120)));
  $("infoL").replaceChildren(...out);
  const v = (navigator.userAgent.match(/(?:OS |Version\/)(\d+[._]\d+)/) || [])[1];
  $("infoH").textContent = (found.busy ? "まだ調べています。長い論文では少し時間がかかります。" : found.own + guessed() ? "番号のところを押すと、対応する所が窓で開きます。点線の下線は、文字から推測した番号です。" : found.errs.length ? "番号を調べる途中で失敗しました。この画面の内容を作者に伝えてください。" : !found.chars ? "このPDFからは文字を読み取れませんでした（画像だけのPDFかもしれません）。番号の窓と検索は使えません。" : "番号を見つけられませんでした。TeXなら、hyperrefを入れて作ったPDFだと確実に動きます。") + "（版 " + VERSION + (v ? "、OS " + v.replace("_", ".") : "") + "）";
}
$("nums").onclick = () => { drawInfo(); openDlg($("info")); };
$("infoX").onclick = () => closeDlg($("info"));
function showCounts(m) {
  const by = new Map();
  for (const t of m.values()) { if (!t.from.length) continue; if (!by.has(t.p)) by.set(t.p, []); by.get(t.p).push(t); }
  stage.setRefs(by);
}
const KIND = { equation: "式", AMS: "式", cite: "文献", figure: "図", table: "表", chapter: "章", section: "節", subsection: "節", appendix: "付録", part: "部", Hfootnote: "脚注" };
const kindOf = (name) => KIND[String(name).split(".")[0].replace("*", "")] || "";
const labelOf = (t) => t.label || t.title || (all && Guess.nameAt(all, t.p, t.y)) || kindOf(t.name);

/* ---- 番号を押したときの窓 ---- */
let peek = null, peekFrom = [], peekNo = 0, peekTask = null, jumpBack = [];
/** 窓の高さ。表示欄に対する割合を、端末に覚えておく */
const peekH = (f, H) => Math.round(Math.max(Math.min(170, H * 0.6), Math.min(H - 16, H * f)));
function placePeek() {
  const box = $("peek"), sc = $("scroll");
  $("peekPrev").hidden = !peekFrom.length;
  box.hidden = false;
  const H = sc.clientHeight, h = peekH(ui.peek, H);
  if (peek.low == null) { // 開いたときに1度だけ、上と下のどちらに寄せるか決める。押した行が隠れるなら、本文を少しずらす
    const top0 = sc.getBoundingClientRect().top, a = peek.at || { top: top0, bottom: top0 }, t = a.top - top0, b = a.bottom - top0, room = Math.max(44, H - h - 20);
    const down = Math.max(0, b - room), up = Math.max(0, H - room - t); // 下に寄せるとき・上に寄せるときに、本文を動かす量
    peek.low = down <= up || stage.above < up; // 上に動かす余地がなければ、下に寄せる
    if (peek.at) peekSpot = stage.spot(); // 「元の場所に戻る」は、ずらす前の場所へ
    if (peek.at) stage.nudge(peek.low ? down : -up);
  }
  box.classList.toggle("low", peek.low);
  sizePeek(h);
  return h;
}
function sizePeek(h) {
  const sc = $("scroll");
  $("peek").style.height = h + "px";
  $("peek").style.top = sc.offsetTop + (peek.low ? sc.clientHeight - h - 8 : 8) + "px";
}
{ // 窓の端のつまみ
  const g = $("peekGrip");
  let from = null;
  const drag = (e) => {
    if (!from || e.pointerId !== from.id || !peek) return;
    e.preventDefault();
    const H = $("scroll").clientHeight, h = from.h + (peek.low ? from.y - e.clientY : e.clientY - from.y);
    ui.peek = Math.max(0.2, Math.min(1, h / H));
    sizePeek(peekH(ui.peek, H));
  };
  g.addEventListener("pointerdown", (e) => {
    if (!peek || from || (e.pointerType === "mouse" && e.button)) return;
    e.preventDefault(); e.stopPropagation();
    from = { id: e.pointerId, y: e.clientY, h: parseFloat($("peek").style.height) };
    try { g.setPointerCapture(e.pointerId); } catch (x) { /* なくても動く */ }
  });
  g.addEventListener("pointermove", drag);
  const end = (e) => { if (from && e.pointerId === from.id) { from = null; saveUi(); } };
  g.addEventListener("pointerup", end);
  g.addEventListener("pointercancel", end);
  g.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false }); // 後ろの画面を動かさない
  g.addEventListener("keydown", (e) => {
    const d = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
    if (!d || !peek) return;
    e.preventDefault();
    ui.peek = Math.max(0.2, Math.min(1, ui.peek + 0.05 * d * (peek.low ? 1 : -1)));
    sizePeek(peekH(ui.peek, $("scroll").clientHeight)); saveUi();
  });
}
let peekW = 0, peekSpot = null;
addEventListener("resize", () => { // 端末の向きを変えたとき
  if (!peek) return;
  const l = peek.low;
  setTimeout(() => { if (!peek) return; peek.low = l; sizePeek(peekH(ui.peek, $("scroll").clientHeight)); if (!peek.dest.list && $("peekBody").clientWidth !== peekW) openPeek(peek.dest); }, 250);
});
function showRefs(dest, at) {
  const t = refs && refs.get(dest.list), my = peekNo, pdf = stage.pdf();
  if (!t) return;
  if (peekTask) { peekTask.cancel(); peekTask = null; }
  peek = { p: t.p, y: t.y, name: t.name, dest, at, low: at ? null : peek ? peek.low : null };
  $("peekT").textContent = (labelOf(t) || "ここ") + "（p." + t.p + "）を使っている所 " + t.from.length + "か所";
  $("peekGuess").hidden = t.score == null;
  $("peekUse").hidden = $("peekGo").hidden = true; $("peekIn").hidden = true; $("peekList").hidden = false;
  placePeek();
  $("peekBody").scrollTop = 0;
  $("peekList").replaceChildren(...t.from.map((f) => {
    const b = el("button"), s = el("span", "", " ");
    b.append(el("b", "", "p." + f.p));
    if (f.range) b.append(el("i", "", "範囲の中"));
    b.append(s);
    b.onclick = () => { peekFrom.push(dest); openPeek({ spot: { p: f.p, y: Math.max(0, f.y0 - 0.004) } }); };
    pageText(pdf, f.p).then((x) => { // その行の文を添える
      if (my !== peekNo) return;
      s.textContent = Guess.lineAt(x, f);
    }, () => {});
    return b;
  }));
}
$("peekUse").onclick = () => { if (peek) { peekFrom.push(peek.dest); openPeek({ list: peek.name }); } };
async function realDest(pdf, dest) {
  if (!dest.hint) return whereIs(dest);
  const h = all && all.targets.get(dest.hint), t = await whereIs(dest.real);
  if (!t) return h ? { p: h.p, y: h.y, x: h.x, name: "", title: h.label } : null; // 飛び先の壊れたリンクは推測で開く
  const q = Guess.refine(t, h);
  return { ...q, title: h && h.p === q.p && Math.abs(h.y - q.y) < 0.09 ? h.label : "" };
}
function noWay(no) { closePeek(); tip((no ? "「" + no + "」" : "この番号") + "は、PDFの中のリンクの行き先が切れていて、文字からも見つけられませんでした。"); }
async function openPeek(dest, at) {
  const my = ++peekNo, pdf = stage.pdf();
  let t = null;
  if (dest && dest.list) return showRefs(dest, at);
  try { t = !pdf || !dest ? null : dest.spot ? { ...dest.spot, name: "" } : dest.guess ? all && all.targets.get(dest.guess) : await realDest(pdf, dest); } catch (e) { console.error(e); }
  if (my !== peekNo || pdf !== stage.pdf()) return;
  if (!t) return found && !found.busy ? noWay("") : tip("番号を調べているところです。もう少し待ってから押してください。");
  peek = { p: t.p, y: t.y, name: t.name, dest, at, low: at ? null : peek ? peek.low : null };
  const sc = $("peekBody"), rf = refs && refs.get(t.name);
  $("peekT").textContent = (dest.spot ? "使っている所" : labelOf(t) || "対応する所") + "（p." + t.p + "）";
  $("peekGuess").hidden = !dest.guess;
  $("peekUse").hidden = !rf; $("peekUse").textContent = "使っている所 " + (rf ? rf.from.length : "");
  $("peekGo").hidden = false; $("peekIn").hidden = false; $("peekList").hidden = true;
  const h = placePeek();
  const cv = $("peekCv"), mark = $("peekMark"), w = (peekW = sc.clientWidth) || 600, M = w < 700 ? 0.07 : 0; // 広い窓では本文と同じ大きさ。狭い画面では左右の余白を切って、字を大きく出す
  if (peekTask) { peekTask.cancel(); peekTask = null; }
  try {
    const page = await pdf.getPage(t.p);
    if (my !== peekNo) return;
    const v = page.getViewport({ scale: 1 }), full = (w / (1 - 2 * M)) * (v.height / v.width);
    cv.style.height = full + "px";
    peek.links = await linksOf(page);
    if (my !== peekNo) return;
    peekTask = renderPage(page, cv, w, { x0: M, x1: 1 - M, y0: 0, y1: 1 });
    peek.M = M;
    mark.style.top = t.y * full + "px";
    mark.style.left = t.x > 0.3 ? ((t.x - M) / (1 - 2 * M)) * w - 9 + "px" : "0"; // 2段組の右の段
    const see = sc.clientHeight || h - 46;
    sc.scrollTop = t.y * full - see * (/^(figure|table|fig:|tab:)/.test(t.name) ? 0.72 : 0.24); // 図は番号が下に付くので、上を多めに見せる
    await peekTask.promise;
    peekTask = null;
    if (my !== peekNo) return;
    const x = cv.getContext("2d"), k = cv.width / (1 - 2 * M); // 書き込みも重ねる
    x.save();
    x.setTransform(k, 0, 0, k, -M * k, 0);
    for (const s of ink.get(t.p) || []) drawStroke(x, s.pts, s.c, s.w);
    x.restore();
  } catch (e) { if (!e || e.name !== "RenderingCancelledException") console.error(e); }
}
function closePeek() {
  peekNo++;
  if (peekTask) { peekTask.cancel(); peekTask = null; }
  if (!peek) return;
  peek = null; peekFrom = []; peekSpot = null;
  stage.setRoom(0);
  $("peek").hidden = true;
  $("peekCv").width = $("peekCv").height = 0;
}
$("peekX").onclick = closePeek;
$("peekPrev").onclick = () => { const d = peekFrom.pop(); if (d) openPeek(d); };
$("peekGo").onclick = () => {
  if (!peek) return;
  const t = peek;
  jumpBack.push(peekSpot || stage.spot()); drawBack();
  closePeek();
  stage.go(t.p, Math.max(0.001, t.y));
};
$("peekCv").onclick = (e) => { // 窓の中の番号も押せる
  if (!peek || !peek.links) return;
  const r = $("peekCv").getBoundingClientRect(), x = peek.M + ((e.clientX - r.left) / r.width) * (1 - 2 * peek.M), y = (e.clientY - r.top) / r.height;
  const l = hitLink(peek.links, x, y, 12 / r.width, 12 / r.height);
  if (l && l.dest.none != null) tip("この番号の行き先は見つけられませんでした。"); else if (l) { peekFrom.push(peek.dest); openPeek(l.dest); }
};
function drawBack() { $("jumpBack").hidden = !jumpBack.length; }
$("jumpBack").onclick = () => { const s = jumpBack.pop(); drawBack(); closePeek(); if (s) stage.toSpot(s); };

/* ---- 番号を押したのに行き先がないとき、だまっていない ---- */
let tipTimer = 0;
function tip(t) {
  clearTimeout(tipTimer);
  $("tip").textContent = t || ""; $("tip").hidden = !t;
  if (t) tipTimer = setTimeout(() => tip(""), 6000);
}
async function aboutNumber(p, x, y, at) {
  tip("");
  const pdf = stage.pdf(), st = found;
  if (!pdf || !st) return;
  let n = null;
  try { n = Guess.numberAt(all, await pageText(pdf, p), p, x, y); } catch (e) { console.warn("tap", e); return; }
  if (!n || pdf !== stage.pdf() || peek) return;
  if (st.busy) return tip("番号を調べているところです。もう少し待ってから押してください。");
  if (n.target) { // 式や定理そのものの番号：使っている所を出す
    let hit = refs && refs.get(n.target.name), far = 0.04;
    if (!hit && refs) for (const t of refs.values()) { const d = Math.abs(t.y - n.target.y); if (t.p === p && t.from.length && d < far) { far = d; hit = t; } }
    if (hit && hit.from.length) { peekFrom = []; return openPeek({ list: hit.name }, at); }
    return tip(n.target.label + " を使っている所は見つかりませんでした。");
  }
  tip("「" + n.no + "」の行き先を見つけられませんでした。" + (st.errs.length ? "番号を調べる途中で失敗しています（上の「" + $("nums").textContent + "」）。" : ""));
}

/* ---- 小さな絵：見えている間だけ描く（たくさん並べても、端末のメモリーを使いすぎないように） ---- */
const pics = new Map(); // 絵を入れる箱 → {p, box, list, dim}。box は幅を1とした単位
let picBusy = false;
const seen = new Set(), eye = typeof IntersectionObserver === "function" ? new IntersectionObserver((l) => {
  for (const e of l) if (e.isIntersecting) seen.add(e.target); else { seen.delete(e.target); const c = e.target.firstElementChild; if (c) { c.width = c.height = 0; c.remove(); } }
  drawPics();
}, { root: $("sheetB"), rootMargin: "300px 0px" }) : null;
function addPic(tag, v) {
  const e = el(tag, "pic");
  e.style.aspectRatio = (v.box.x1 - v.box.x0) / (v.box.y1 - v.box.y0);
  pics.set(e, v);
  if (eye) eye.observe(e); else seen.add(e);
  return e;
}
function clearPics() { for (const e of pics.keys()) { if (eye) eye.unobserve(e); const c = e.firstElementChild; if (c) c.width = c.height = 0; } pics.clear(); seen.clear(); }
async function drawPics() {
  if (picBusy) return;
  picBusy = true;
  try {
    for (;;) {
      const e = [...seen].find((q) => pics.has(q) && !q.firstElementChild), v = e && pics.get(e), pdf = stage.pdf();
      if (!e || !pdf) break;
      const c = el("canvas"), w = e.clientWidth || 320, r = stage.ratio(v.p), b = v.box;
      e.append(c);
      try {
        const page = await pdf.getPage(v.p);
        await renderPage(page, c, w, { x0: b.x0, x1: b.x1, y0: b.y0 / r, y1: b.y1 / r }, Math.min(window.devicePixelRatio || 1, 2)).promise;
        if (!c.width) continue; // 描いている間に外れた
        const x = c.getContext("2d"), k = c.width / (b.x1 - b.x0);
        x.save();
        x.setTransform(k, 0, 0, k, -b.x0 * k, -b.y0 * k);
        if (b.x1 > 1) { x.fillStyle = "#fff"; x.fillRect(1, b.y0, b.x1 - 1, b.y1 - b.y0); x.fillStyle = "#ccd3cf"; x.fillRect(1, b.y0, 1.2 / k, b.y1 - b.y0); }
        for (const s of ink.get(v.p) || []) { x.globalAlpha = v.ids && !v.ids.has(s.id) ? 0.25 : 1; drawStroke(x, s.pts, s.c, s.w); }
        x.restore();
      } catch (err) { console.warn("pic", err); }
    }
  } finally { picBusy = false; }
}

/* ---- 一覧の画面（番号の点検と、書き込み） ---- */
let sheet = ""; // "chk"＝番号の点検、"ink"＝書き込み
function openSheet(k) { closePeek(); closeFind(); closeWalk(); tip(""); sheet = k; $("sheet").hidden = false; $("sheetB").scrollTop = 0; if (k === "chk") drawCheck(); else drawNotes(); }
function closeSheet() { sheet = ""; $("sheet").hidden = true; clearPics(); $("sheetB").replaceChildren(); }
$("sheetX").onclick = closeSheet;
$("chk").onclick = () => { if (stage.ready) sheet === "chk" ? closeSheet() : openSheet("chk"); };
$("lst").onclick = () => { if (stage.ready) sheet === "ink" ? closeSheet() : openSheet("ink"); };
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheet) closeSheet(); });
const empty = (a, b) => { const e = el("div", "empty"); e.append(el("b", "", a), b || ""); return e; };

/* 番号の点検 */
const SURE = { link: ["リンクで確認", ""], text: ["推測", "g"], raw: ["", ""] };
function drawCheck() {
  const B = $("sheetB"), top = B.scrollTop;
  clearPics();
  $("sheetF").replaceChildren(); $("sheetF").hidden = true;
  $("sheetT").textContent = "番号の点検";
  if (!found || found.busy) return B.replaceChildren(empty("番号を調べています", "終わると、ここに出ます。"));
  if (!checked) return B.replaceChildren(!found.chars && all ? empty("このPDFは点検できません", "文字を読み取れないPDFです（ページが画像になっているようです）。") : empty("点検できませんでした", "番号を調べる途中で失敗しました。下の帯の「" + $("nums").textContent + "」に、理由を出しています。"));
  if (!found.chars) return B.replaceChildren(empty("このPDFは点検できません", "文字を読み取れないPDFです（ページが画像になっているようです）。"));
  const out = [], fine = [], none = [];
  for (const s of checked) {
    if (!s.items.length) { if (!s.unit) fine.push(s.title); else if (s.all) fine.push(s.title + "（" + s.unit + " " + s.all + "個を確認）"); else if (s.id !== "thm") none.push(s.unit); continue; }
    const box = el(s.soft ? "details" : "section", "chk"), h = el(s.soft ? "summary" : "h3", "", s.title);
    h.append(el("small", "", s.items.length + "件" + (s.unit ? "／" + s.unit + " " + s.all + "個" : "") + (s.soft ? "。引かれなくてふつうのものも入ります" : "")));
    box.append(h);
    if (s.unit && !found.own && s.all >= 8 && s.items.length > s.all * 0.6) box.append(el("p", "hint", "半分以上が候補になっています。文字の読み取りがうまくいっていないのかもしれません。"));
    s.items.forEach((q, i) => {
      const b = el("button", "row"), t = el("span"), g = SURE[q.sure];
      t.append(el("strong", "", q.title));
      if (!s.unit) t.append(el("em", "", q.note));
      const line = s.id === "raw" || s.id === "lost" ? Guess.lineAt(all.pages[q.p - 1], q) : s.id === "cite" || s.id === "fig" || s.id === "thm" ? q.text : "";
      if (line) t.append(el("q", "", line));
      b.append(el("b", "", "p." + q.p), t, g[0] ? el("i", g[1], g[0]) : "");
      if (s.pic || (s.id === "twice" && /^eq/.test(q.key))) b.append(addPic("span", { p: q.p, box: strip(q) }));
      b.onclick = () => startWalk({ kind: "chk", items: (s.soft ? [s] : checked.filter((c) => !c.soft)).flatMap((c) => c.items.map((it) => ({ ...it, group: c.title }))), at: q });
      box.append(b);
    });
    out.push(box);
  }
  const head = el("p", "hint", out.length ? "どれも確認の候補です。文字から推測している所があり、間違いや見落としもあります。「リンクで確認」は、PDFの中のリンクでも裏付けが取れたものです。押すと、その場所へ移ります。" : "");
  const tail = el("p", "", (fine.length ? "候補が見つからなかったもの：" + fine.join("、") + "。" : "") + (none.length ? "読み取れなかったか、論文にないもの：" + none.join("、") + "。" : ""));
  tail.id = "fine";
  B.replaceChildren(...(out.length ? [head, ...out] : [empty("確認の候補は見つかりませんでした", "文字から調べているので、見落としはありえます。")]), tail);
  B.scrollTop = top;
  drawPics();
}
/** 式の行の絵。2段組なら、その段だけ */
function strip(q) {
  const r = stage.ratio(q.p), y = ((q.y0 + q.y1) / 2) * r, two = !!all && twoCols(q.p), x0 = two && q.x0 > 0.5 ? 0.47 : 0.04, x1 = two && q.x1 < 0.53 ? 0.53 : 0.96, h = 0.05;
  return { x0, x1, y0: Math.max(0, Math.min(r - 2 * h, y - h)), y1: Math.min(r, Math.max(2 * h, y + h)) };
}
const cols = new WeakMap();
/** 2段組のページか：真ん中をまたぐ長い行がほとんどない */
function twoCols(p) {
  const t = all.pages[p - 1];
  if (!cols.has(t)) { const l = Guess.runsOf(t).filter((r) => r.s.length > 20); cols.set(t, l.length > 12 && l.filter((r) => r.x0 < 0.45 && r.x1 > 0.56).length < l.length * 0.25); }
  return cols.get(t);
}

/* 書き込みの一覧 */
const grouped = new WeakMap(); // 1ページ分の線 → まとまり
function notesOf() {
  const out = [];
  for (const p of [...ink.keys()].sort((a, b) => a - b)) {
    const l = ink.get(p);
    if (!grouped.has(l)) grouped.set(l, Notes.groupInk(l).map((g) => ({ ...g, p })));
    out.push(...grouped.get(l));
  }
  return out;
}
const SHOW = [["todo", "まだ"], ["all", "すべて"], ["done", "済"]], fits = (g, f) => f === "all" || (f === "done") === g.done;
function drawList() {
  const l = cur ? notesOf() : [], n = l.filter((g) => !g.done).length;
  $("lstN").textContent = n || "";
  $("lst").setAttribute("aria-label", l.length ? "書き込みの一覧。まだのもの " + n + "、全部で " + l.length : "書き込みの一覧");
  if (sheet === "ink") drawTabs(l);
}
function drawTabs(l) {
  $("sheetF").replaceChildren(...SHOW.map(([k, t]) => { const b = el("button", "", t + " " + l.filter((g) => fits(g, k)).length); b.setAttribute("aria-pressed", ui.show === k); b.onclick = () => { ui.show = k; saveUi(); $("sheetB").scrollTop = 0; drawNotes(); }; return b; }));
}
function drawDone(b, on) { b.setAttribute("aria-pressed", on); b.textContent = on ? "済" : "済にする"; }
/** まとまりの線の全部に「済」を付ける・外す */
function setDone(g, on) {
  const ids = new Set(g.ids), l = (ink.get(g.p) || []).filter((s) => ids.has(s.id));
  if (l.length) change(g.p, l.map(({ d, ...s }) => (on ? { ...s, d: 1 } : s)), l);
}
/** 今の一覧の中で、g の線を含むまとまり */
const sameNote = (g) => notesOf().find((q) => q.p === g.p && q.ids.some((i) => g.ids.includes(i)));
function drawNotes() {
  const l = notesOf(), show = l.filter((g) => fits(g, ui.show)), B = $("sheetB");
  clearPics();
  $("sheetT").textContent = "書き込み"; $("sheetF").hidden = !l.length;
  drawTabs(l);
  if (!l.length) return B.replaceChildren(empty("まだ書き込みがありません", "ペンで書くと、ここに並びます。"));
  if (!show.length) return B.replaceChildren(empty(ui.show === "done" ? "「済」の書き込みはまだありません" : "全部「済」になりました", ui.show === "done" ? "直し終わった書き込みに「済」を付けると、ここに並びます。" : "「すべて」で、もう一度見られます。"));
  const box = el("div", "notes");
  box.append(...show.map((g) => {
    const c = el("article", "note" + (g.done ? " ok" : "")), f = el("div", "foot"), d = el("button", "done"), side = Math.max(1, Math.min(1 + MARGIN, g.x1 > PAST ? 1 + MARGIN : 1));
    const pic = addPic("button", { p: g.p, box: Notes.frameOf(g, stage.ratio(g.p), side, 0.42), ids: new Set(g.ids) });
    pic.setAttribute("aria-label", "p." + g.p + "の書き込みへ移る");
    pic.onclick = () => startWalk({ kind: "ink", at: sameNote(g) || g }); // 一覧で「済」にしたあとでも、今の状態で開く
    drawDone(d, g.done);
    d.onclick = () => { const q = sameNote(g), on = d.getAttribute("aria-pressed") !== "true"; if (!q) return; setDone(q, on); drawDone(d, on); c.classList.toggle("ok", on); }; // しぼりこみ中でも、その場に残す（押し間違えたらすぐ戻せる）
    f.append(el("span", "", "p." + g.p + (g.x0 > 1 ? "　余白" : "")), d);
    c.append(pic, f);
    return c;
  }));
  B.replaceChildren(box);
  drawPics();
}

/* 一覧から移った先で、前へ・次へと順に見る */
let walk = null; // {kind, items, at}
const before = (a, b) => a.p - b.p || a.y0 - b.y0 || a.x0 - b.x0;
function startWalk(w) {
  jumpBack.push(stage.spot()); drawBack();
  closeSheet();
  walk = w;
  if (w.kind === "ink" && w.at.x1 > PAST && cur && !cur.margin) setMargin(true); // しまってある余白の書き込みなら、余白を出す
  showWalk(true);
}
function closeWalk() { walk = null; $("walk").hidden = true; stage.setSpot(null); }
function showWalk(move) {
  if (!walk) return;
  const a = walk.at, r = stage.ratio(a.p), b = walk.kind === "ink" ? { p: a.p, x0: a.x0, x1: a.x1, y0: a.y0 / r, y1: a.y1 / r } : a;
  $("walk").hidden = false;
  $("walkD").hidden = walk.kind !== "ink";
  if (walk.kind === "ink") {
    const l = notesOf().filter((g) => fits(g, ui.show)), i = l.findIndex((g) => g.ids[0] === a.ids[0]);
    $("walkA").textContent = "書き込み　p." + a.p;
    $("walkB").textContent = (SHOW.find((q) => q[0] === ui.show)[1]) + "　" + (i < 0 ? l.length + "件" : i + 1 + "/" + l.length);
    drawDone($("walkD"), a.done);
    $("walkPrev").disabled = $("walkNext").disabled = !l.some((g) => g.ids[0] !== a.ids[0]);
  } else {
    const i = walk.items.findIndex((q) => q.p === a.p && q.y0 === a.y0 && q.x0 === a.x0 && q.title === a.title);
    walk.i = i;
    $("walkA").textContent = a.title + "　p." + a.p;
    $("walkB").textContent = i + 1 + "/" + walk.items.length + "　" + (walk.items[i] || a).group;
    $("walkPrev").disabled = $("walkNext").disabled = walk.items.length < 2;
  }
  if (move) stage.reveal(b);
  stage.setSpot(b);
}
function step(dir) {
  if (!walk) return;
  if (walk.kind === "chk") walk.at = walk.items[(walk.i + dir + walk.items.length) % walk.items.length];
  else {
    const l = notesOf().filter((g) => fits(g, ui.show) && g.ids[0] !== walk.at.ids[0]);
    if (!l.length) return;
    const k = dir > 0 ? l.findIndex((g) => before(g, walk.at) > 0) : l.length - 1 - [...l].reverse().findIndex((g) => before(g, walk.at) < 0);
    walk.at = l[dir > 0 ? (k < 0 ? 0 : k) : k >= l.length ? l.length - 1 : k];
    if (walk.at.x1 > PAST && !cur.margin) setMargin(true);
  }
  showWalk(true);
}
/** 書き足したり消したりしたら、枠と「済」を今の状態に合わせる */
function followInk() {
  if (!walk || walk.kind !== "ink") return;
  const g = sameNote(walk.at);
  if (!g) return closeWalk();
  walk.at = g;
  showWalk();
}
$("walkPrev").onclick = () => step(-1);
$("walkNext").onclick = () => step(1);
$("walkX").onclick = closeWalk;
$("walkL").onclick = () => { const k = walk && walk.kind; if (k) openSheet(k); };
$("walkD").onclick = () => { const g = walk && sameNote(walk.at); if (g) setDone(g, !g.done); };

/* ---- 文字の検索 ---- */
let hits = [], hitAt = -1, findNo = 0, findTimer = 0;
function openFind() { closeWalk(); $("find").hidden = false; $("findOpen").setAttribute("aria-pressed", true); $("findQ").focus(); $("findQ").select(); if ($("findQ").value) runFind(); }
function closeFind() { findNo++; clearTimeout(findTimer); hits = []; hitAt = -1; stage.setHits([]); $("findN").textContent = ""; $("find").hidden = true; $("findOpen").setAttribute("aria-pressed", false); }
async function runFind() {
  const my = ++findNo, pdf = stage.pdf(), q = fold($("findQ").value), found = [], from = stage.page;
  hits = []; hitAt = -1; stage.setHits([]);
  $("findN").textContent = "";
  if (!pdf || !q) return;
  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      const t = await pageText(pdf, p);
      if (my !== findNo) return;
      found.push(...findIn(t, p, q));
      if (p % 10 === 0) $("findN").textContent = "さがしています " + p + "/" + pdf.numPages;
    }
  } catch (e) { console.error(e); if (my === findNo) $("findN").textContent = "さがせませんでした"; return; }
  hits = found;
  if (!hits.length) { $("findN").textContent = "見つかりません"; return; }
  const k = hits.findIndex((h) => h.p >= from);
  goHit(k < 0 ? 0 : k);
}
function goHit(k) {
  if (!hits.length) return;
  hitAt = (k + hits.length) % hits.length;
  const h = hits[hitAt];
  $("findN").textContent = hitAt + 1 + "/" + hits.length + "　p." + h.p;
  stage.setHits(hits, h);
  stage.go(h.p, Math.max(0.001, h.y));
}
$("findOpen").onclick = () => ($("find").hidden ? openFind() : closeFind());
$("findX").onclick = closeFind;
$("findQ").addEventListener("input", (e) => { clearTimeout(findTimer); if (!e.isComposing) findTimer = setTimeout(runFind, 400); });
$("findQ").addEventListener("compositionend", () => { clearTimeout(findTimer); findTimer = setTimeout(runFind, 400); });
$("findQ").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); if (hits.length) goHit(hitAt + 1); else { clearTimeout(findTimer); runFind(); } } });
$("findPrev").onclick = () => goHit(hitAt - 1);
$("findNext").onclick = () => goHit(hitAt + 1);

/* ---- はじめ ---- */
drawFinger();
if (typeof ui.flat !== "boolean") ui.flat = true;
drawFlat();
addEventListener("pagehide", () => { if (cur && stage.ready) store.patch(cur.id, { spot: stage.spot() }).catch(() => {}); });
(async () => {
  store = await makeStore();
  if (!store.lasting) { $("note").hidden = false; $("note").textContent = "この画面では端末に保存できません。閉じると論文と書き込みが消えるので、閉じる前に「PDFで渡す」で書き出してください。"; }
  else if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  try { papers = await store.list(); } catch (e) { console.error(e); say("保存した論文を読めませんでした。", true); }
  drawShelf();
  if (ui.open && papers.some((p) => p.id === ui.open)) openPaper(ui.open);
})();
}
