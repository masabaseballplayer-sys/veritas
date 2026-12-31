// 書き込みとPDFの行き来。
// 出すとき：元のPDFのバイト列には触らず、後ろに書き足す（増分更新）。線は注釈ではなく、ページの中身の曲線として描く。
//   注釈だと、見るアプリによっては粗い画像にして描かれ、拡大するとぼやけるため。
//   線はページごとに1つの部品（Form XObject）にまとめ、続きを書くための元の点を、その部品の PieceInfo に入れておく。
//   余白に書いた線のあるページは、用紙を右に広げ、広げた所を白く塗ってから線を描く。もとの用紙の大きさも部品に入れておき、読むときに戻す。
// 読むとき：その部品（前の版では /Ink 注釈）から線を取り出し、それを除いたPDFを元として持つ。
"use strict";
{
const APP = "RonbunKakunin";   // 部品の PieceInfo に書く、このアプリの名前
const TAIL = "%rk1-base ";     // 書き足した部分の目印。元の長さと確認用の数を続ける
const RGB = { r: [0.831, 0.149, 0.114], b: [0.122, 0.271, 0.847], k: [0.106, 0.114, 0.141], y: [1, 0.839, 0] };
const ALPHA = { y: 0.42 };
const P = () => (typeof PDFLib !== "undefined" ? PDFLib : require("pdf-lib"));
const num = (v) => String(Math.round(v * 1000) / 1000);

/* ---- 座標：ページの見えている範囲と回転。見えている幅を10000とした座標と、PDFの座標を行き来する ---- */
function rectOf(a, ctx) {
  const { PDFNumber } = P();
  if (!a || !a.size || a.size() !== 4) return null;
  const v = [0, 1, 2, 3].map((i) => { const n = ctx.lookup(a.get(i)); return n instanceof PDFNumber ? n.asNumber() : NaN; });
  if (v.some((n) => !isFinite(n))) return null;
  const r = [Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.max(v[0], v[2]), Math.max(v[1], v[3])];
  return r[2] > r[0] && r[3] > r[1] ? r : null;
}
function inherited(node, name) {
  const { PDFName, PDFDict } = P();
  for (let n = node, k = 0; n instanceof PDFDict && k < 60; n = n.lookup(PDFName.of("Parent")), k++) { const v = n.lookup(PDFName.of(name)); if (v) return v; }
  return null;
}
function geomOf(node, ctx) {
  const media = rectOf(inherited(node, "MediaBox"), ctx) || [0, 0, 612, 792], crop = rectOf(inherited(node, "CropBox"), ctx) || media;
  let v = [Math.max(media[0], crop[0]), Math.max(media[1], crop[1]), Math.min(media[2], crop[2]), Math.min(media[3], crop[3])];
  if (!(v[2] > v[0] && v[3] > v[1])) v = media;
  const q = inherited(node, "Rotate"), r = q && q.asNumber ? q.asNumber() : 0;
  return makeGeom(v, r % 90 ? 0 : ((r % 360) + 360) % 360);
}
function makeGeom([x0, y0, x1, y1], rot) {
  const w = rot % 180 ? y1 - y0 : x1 - x0, h = rot % 180 ? x1 - x0 : y1 - y0;
  return {
    w, h, rot, box: [x0, y0, x1, y1],
    toPdf(u, v) { const a = u * w, b = v * w; return rot === 90 ? [x0 + b, y0 + a] : rot === 180 ? [x1 - a, y0 + b] : rot === 270 ? [x1 - b, y1 - a] : [x0 + a, y1 - b]; },
    fromPdf(x, y) { const [a, b] = rot === 90 ? [y - y0, x - x0] : rot === 180 ? [x1 - x, y - y0] : rot === 270 ? [y1 - y, x1 - x] : [x - x0, y1 - y]; return [a / w, b / w]; },
  };
}

/* ---- 書き出し ---- */
/** 画面の線と同じ形（2次曲線）を、PDFの3次曲線で書く */
function pathOf(q, r) {
  const f = (p) => num(p[0]) + " " + num(p[1]);
  if (q.length === 1) { // 点は塗った丸
    const [x, y] = q[0], k = r * 0.5523;
    return `${f([x + r, y])} m ${f([x + r, y + k])} ${f([x + k, y + r])} ${f([x, y + r])} c ${f([x - k, y + r])} ${f([x - r, y + k])} ${f([x - r, y])} c ${f([x - r, y - k])} ${f([x - k, y - r])} ${f([x, y - r])} c ${f([x + k, y - r])} ${f([x + r, y - k])} ${f([x + r, y])} c f\n`;
  }
  let at = q[0], o = f(at) + " m\n";
  for (let i = 1; i < q.length - 1; i++) {
    const c = q[i], to = [(c[0] + q[i + 1][0]) / 2, (c[1] + q[i + 1][1]) / 2], t = (a, b) => [a[0] + ((b[0] - a[0]) * 2) / 3, a[1] + ((b[1] - a[1]) * 2) / 3];
    o += `${f(t(at, c))} ${f(t(to, c))} ${f(to)} c\n`;
    at = to;
  }
  return o + f(q[q.length - 1]) + " l S\n";
}
const pdfDate = (t) => { const d = new Date(t), z = (n) => String(n).padStart(2, "0"); return `D:${d.getUTCFullYear()}${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}Z`; };
/** 2つの点を角とする四角 */
const boxBy = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
const joined = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const alike = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.02);
/** 余白に書いた線があれば、右へ足す幅（ページの幅に対する割合）。なければ 0 */
function sideOf(list) {
  let r = 0;
  for (const s of list) { const q = INK.shape(s.p); if (INK.far(q)) for (const [x] of q) r = Math.max(r, x + s.w / INK.unit / 2); }
  return !r ? 0 : r < 1 + INK.side + 0.005 ? INK.side : r - 1 + 0.01;
}
/** 用紙を右（見えている向きの右）へ広げる。もとの大きさを返す */
function widen(ctx, node, geom, side) {
  const { PDFName, PDFNumber } = P(), N = (k) => PDFName.of(k), media = rectOf(inherited(node, "MediaBox"), ctx) || [0, 0, 612, 792];
  const view = joined(geom.box, boxBy(geom.toPdf(1, 0), geom.toPdf(1 + side, geom.h / geom.w))).map((v) => Math.round(v * 1000) / 1000), had = ["MediaBox", "CropBox"].map((k) => (node.get(N(k)) ? rectOf(node.lookup(N(k)), ctx) : null));
  const put = (k, r) => node.set(N(k), ctx.obj(r.map((v) => PDFNumber.of(v))));
  put("MediaBox", joined(media, view)); put("CropBox", view);
  return { side, view, had };
}
/** 1ページ分の線を描く部品と、元の点。wide：余白を足したときの控え */
function formOf(ctx, geom, list, wide) {
  const { PDFString } = P();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, body = "1 J 1 j\n", now = "";
  if (wide) { // 広げた所を白く塗り、論文との境に細い線を引く
    const r = boxBy(geom.toPdf(1, 0), geom.toPdf(1 + wide.side, geom.h / geom.w)), a = geom.toPdf(1, 0), b = geom.toPdf(1, geom.h / geom.w);
    [x0, y0, x1, y1] = [r[0] - 1, r[1] - 1, r[2] + 1, r[3] + 1];
    body += `q 1 g ${num(r[0])} ${num(r[1])} ${num(r[2] - r[0])} ${num(r[3] - r[1])} re f 0.8 G 0.5 w ${num(a[0])} ${num(a[1])} m ${num(b[0])} ${num(b[1])} l S Q\n`;
  }
  for (const s of list) {
    const q = INK.shape(s.p).map(([u, v]) => geom.toPdf(u, v)), w = (s.w / INK.unit) * geom.w, col = (RGB[s.c] || RGB.r).map(num).join(" "), pad = w / 2 + 1;
    for (const [x, y] of q) { x0 = Math.min(x0, x - pad); y0 = Math.min(y0, y - pad); x1 = Math.max(x1, x + pad); y1 = Math.max(y1, y + pad); }
    const set = `${ALPHA[s.c] ? "/Y" : "/N"} gs ${col} RG ${col} rg ${num(w)} w\n`;
    if (set !== now) body += now = set;
    body += pathOf(q, w / 2);
  }
  const data = ctx.register(ctx.flateStream(JSON.stringify({ v: 1, box: geom.box, rot: geom.rot, ...(wide ? { wide } : {}), ink: list.map((s, i) => { // d：済、g：前の線からあいた秒数（書き込みのまとまりを、開き直しても同じにするため）
    const g = i && s.t && list[i - 1].t ? Math.min(999, Math.max(0, Math.round((s.t - list[i - 1].t) / 1000))) : 0;
    return { c: s.c, w: s.w, p: s.p, ...(s.d ? { d: 1 } : {}), ...(g ? { g } : {}) };
  }) })));
  const gs = (a) => ({ Type: "ExtGState", CA: a, ca: a, BM: "Normal", SMask: "None" }), t = PDFString.of(pdfDate(Date.now()));
  const form = ctx.flateStream(body, {
    Type: "XObject", Subtype: "Form", BBox: [x0, y0, x1, y1].map((n) => Math.round(n * 1000) / 1000),
    Resources: { ExtGState: { N: gs(1), Y: gs(ALPHA.y) } },
    LastModified: t, PieceInfo: { [APP]: { LastModified: t, Private: data } },
  });
  return { ref: ctx.register(form), form, data };
}
/** ページの中身のうち、閉じ忘れの q と、余った Q の数。元の中身のあとで座標を最初の状態に戻すために使う */
function balanceOf(b) {
  const sp = new Uint8Array(256), W = (s) => { for (const c of s) sp[c.charCodeAt(0)] = 1; };
  W("\0\t\n\f\r ()<>[]{}/%");
  let deep = 0, low = 0, i = 0;
  const n = b.length;
  while (i < n) {
    const c = b[i];
    if (c === 37) { while (i < n && b[i] !== 10 && b[i] !== 13) i++; continue; }
    if (c === 40) { let d = 0; for (; i < n; i++) { if (b[i] === 92) i++; else if (b[i] === 40) d++; else if (b[i] === 41 && !--d) { i++; break; } } continue; }
    if (c === 60 && b[i + 1] !== 60) { while (i < n && b[i] !== 62) i++; i++; continue; }
    if (c === 47) { i++; while (i < n && !sp[b[i]]) i++; continue; }
    if (sp[c]) { i++; continue; }
    const a = i;
    while (i < n && !sp[b[i]]) i++;
    if (i - a === 1 && c === 113) deep++;
    else if (i - a === 1 && c === 81) low = Math.min(low, --deep);
    else if (i - a === 2 && c === 73 && b[a + 1] === 68) { // 埋め込みの画像。EI まで飛ばす
      for (i++; i < n; i++) if (b[i] === 69 && b[i + 1] === 73 && (i + 2 >= n || sp[b[i + 2]]) && sp[b[i - 1]]) { i += 2; break; }
    }
  }
  return { open: deep - low, extra: -low };
}
function contentOf(ctx, node) {
  const { PDFName, PDFArray, PDFStream, PDFRawStream, decodePDFRawStream } = P(), raw = node.get(PDFName.of("Contents")), c = raw && ctx.lookup(raw);
  const refs = c instanceof PDFArray ? Array.from({ length: c.size() }, (_, i) => c.get(i)) : c instanceof PDFStream ? [raw] : [];
  let bal = { open: 0, extra: 0 };
  try {
    const parts = refs.map((r) => ctx.lookup(r)).filter((s) => s instanceof PDFStream).map((s) => (s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getUnencodedContents()));
    const all = new Uint8Array(parts.reduce((n, q) => n + q.length + 1, 0));
    let o = 0;
    for (const q of parts) { all.set(q, o); o += q.length; all[o++] = 10; }
    bal = balanceOf(all);
  } catch (e) { console.warn("contents", e); }
  return { refs, ...bal };
}
/** 部品をページの中身の最後に描く。リソースはほかのページと共有のことがあるので、写しに足す */
function drawForm(ctx, page, formRef) {
  const { PDFName, PDFDict } = P(), node = page.node, N = (k) => PDFName.of(k), copy = (d) => { const o = ctx.obj({}); if (d instanceof PDFDict) for (const [k, v] of d.entries()) o.set(k, v); return o; };
  const res = copy(inherited(node, "Resources")), xo = copy(res.lookup(N("XObject")));
  let name = "RkInk", k = 0;
  while (xo.has(N(name))) name = "RkInk" + ++k;
  xo.set(N(name), formRef);
  res.set(N("XObject"), xo);
  node.set(N("Resources"), res);
  const { refs, open, extra } = contentOf(ctx, node), made = [];
  const put = (s) => { const o = ctx.stream(s), r = ctx.register(o); made.push([r, o]); return r; };
  node.set(N("Contents"), ctx.obj([put("q\n".repeat(1 + extra)), ...refs, put("\n" + "Q\n".repeat(1 + open) + `q /${name} Do Q\n`)]));
  return made;
}

const INK = {
  get side() { return typeof MARGIN !== "undefined" ? MARGIN : require("./ink.js").MARGIN; },
  far: (q) => (typeof inMargin !== "undefined" ? inMargin : require("./ink.js").inMargin)(q),
  get unit() { return typeof INK_UNIT !== "undefined" ? INK_UNIT : require("./ink.js").INK_UNIT; },
  pack: (q) => (typeof packPoints !== "undefined" ? packPoints : require("./ink.js").packPoints)(q),
  shape: (p) => (typeof shapeOf !== "undefined" ? shapeOf : require("./ink.js").shapeOf)(p),
  unpack: (p) => (typeof unpackPoints !== "undefined" ? unpackPoints : require("./ink.js").unpackPoints)(p),
};
const load = (bytes) => P().PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false, parseSpeed: P().ParseSpeeds.Fastest });

/** base：元のPDF、ink：ページ番号 → [{c,w,p,t,d}]。書き込みの入ったPDFを返す。
    margin：余白を使ったことのある論文か。使っていれば、余白に書いたページの用紙を広げる */
async function writePdf(base, ink, margin) {
  const todo = [...ink].filter(([, l]) => l.length);
  if (!todo.length) return base.slice();
  const doc = await load(base), ctx = doc.context, pages = doc.getPages(), changed = [];
  if (doc.isEncrypted) throw Object.assign(new Error("保護されたPDF"), { code: "locked" });
  bumpNumber(doc, base);
  for (const [p, list] of todo) {
    const page = pages[p - 1];
    if (!page) continue;
    const geom = geomOf(page.node, ctx), side = margin ? sideOf(list) : 0, f = formOf(ctx, geom, list, side ? widen(ctx, page.node, geom, side) : null), made = drawForm(ctx, page, f.ref);
    changed.push([f.data, ctx.lookup(f.data)], [f.ref, f.form], ...made, [page.ref, page.node]);
  }
  return finish(doc, base, changed);
}
async function finish(doc, base, changed) {
  return appendUpdate(doc.context, base, changed) || new Uint8Array(await doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false }));
}

/* ---- 増分更新：元のバイト列の後ろに、変わったものだけを書き足す ---- */
const ascii = new TextDecoder("latin1");
const latin = (b, i, j) => ascii.decode(b.subarray(Math.max(0, i), Math.min(b.length, j)));
function lastXref(b) {
  const tail = latin(b, b.length - 2048, b.length), m = [...tail.matchAll(/startxref\s+(\d+)/g)].pop();
  if (!m || latin(b, 0, 5) !== "%PDF-") return null;
  const at = +m[1], head = latin(b, at, at + 40);
  return /^\s*xref\b/.test(head) ? { at, table: true } : /^\s*\d+\s+\d+\s+obj\b/.test(head) ? { at, table: false } : null;
}
/** 元のPDFが宣言している番号の上限（/Size）より後ろから、新しい番号を使う */
function bumpNumber(doc, base) {
  let top = doc.context.largestObjectNumber;
  for (const m of latin(base, 0, base.length).matchAll(/\/Size\s+(\d+)/g)) top = Math.max(top, Math.min(+m[1] - 1, 8388000));
  doc.context.largestObjectNumber = top;
}
function hash(b, n) { let h = 2166136261; for (let i = 0; i < n; i++) h = Math.imul(h ^ b[i], 16777619); return (h >>> 0).toString(16); }
function appendUpdate(ctx, base, changed) {
  const { PDFHexString, PDFArray } = P(), x = lastXref(base), T = ctx.trailerInfo;
  if (!x || !T.Root) return null;
  const parts = [], enc = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255), where = new Map();
  let size = base.length;
  const put = (b) => { parts.push(b); size += b.length; };
  put(enc(`\n${TAIL}${base.length} ${hash(base, base.length)}\n`));
  for (const [ref, obj] of changed) {
    where.set(ref.objectNumber, [size, ref.generationNumber]);
    put(enc(`${ref.objectNumber} ${ref.generationNumber} obj\n`));
    const b = new Uint8Array(obj.sizeInBytes());
    obj.copyBytesInto(b, 0);
    put(b); put(enc("\nendobj\n"));
  }
  const rnd = PDFHexString.of(Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("").toUpperCase());
  let id = T.ID && ctx.lookup(T.ID);
  id = id instanceof PDFArray && id.size() ? `/ID [${ctx.lookup(id.get(0))} ${rnd}]` : `/ID [${rnd} ${rnd}]`;
  const rest = `/Root ${T.Root}${T.Info ? ` /Info ${T.Info}` : ""} ${id} /Prev ${x.at}`, at = size;
  if (!x.table) where.set(ctx.largestObjectNumber + 1, [at, 0]);
  const nums = [...where.keys()].sort((a, b) => a - b), runs = [];
  for (const k of nums) { const r = runs[runs.length - 1]; if (r && r[0] + r[1] === k) r[1]++; else runs.push([k, 1]); }
  if (x.table) {
    let s = "xref\n", k = 0;
    for (const [a, c] of runs) { s += `${a} ${c}\n`; for (let i = 0; i < c; i++) { const [o, g] = where.get(nums[k++]); s += `${String(o).padStart(10, "0")} ${String(g).padStart(5, "0")} n \n`; } }
    put(enc(`${s}trailer\n<< /Size ${ctx.largestObjectNumber + 1} ${rest} >>\n`));
  } else {
    const b = new Uint8Array(nums.length * 7), v = new DataView(b.buffer);
    nums.forEach((k, i) => { const [o, g] = where.get(k); b[i * 7] = 1; v.setUint32(i * 7 + 1, o); v.setUint16(i * 7 + 5, g); });
    const no = ctx.largestObjectNumber + 1;
    put(enc(`${no} 0 obj\n<< /Type /XRef /Size ${no + 1} /W [1 4 2] /Index [${runs.flat().join(" ")}] ${rest} /Length ${b.length} >>\nstream\n`));
    put(b); put(enc("\nendstream\nendobj\n"));
  }
  put(enc(`startxref\n${at}\n%%EOF\n`));
  const out = new Uint8Array(size);
  out.set(base, 0);
  let o = base.length;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/* ---- 読み込み ---- */
/** このアプリで書き足した部分だけを切り落とせるなら、元のPDFを返す。ほかのアプリがさらに書き足していたら null */
function cutTail(b) {
  for (let i = b.length - TAIL.length; i > 0; i--) {
    if (b[i] !== 37 || b[i + 1] !== 114 || latin(b, i, i + TAIL.length) !== TAIL) continue;
    const m = latin(b, i, i + 60).match(/^%rk1-base (\d+) ([0-9a-f]+)\n/), n = m && +m[1];
    if (!m || n !== i - 1 || hash(b, n) !== m[2]) return null;
    const t = latin(b, i, b.length);
    return t.indexOf("%%EOF") === t.lastIndexOf("%%EOF") && /%%EOF\s*$/.test(t) ? b.slice(0, n) : null;
  }
  return null;
}
/** 部品に入れてある線と、広げた用紙の控え。別のアプリでページが回されたり切られたりしていたら、今の座標に直す */
function inkIn(ctx, form, geom0) {
  const { PDFName, PDFDict, PDFRawStream, decodePDFRawStream } = P(), at = (d, k) => (d instanceof PDFDict ? d.lookup(PDFName.of(k)) : null);
  const s = at(at(at(form.dict, "PieceInfo"), APP), "Private");
  if (!(s instanceof PDFRawStream)) return null;
  try {
    const d = JSON.parse(new TextDecoder().decode(decodePDFRawStream(s).decode())), num4 = (a, n) => Array.isArray(a) && a.length >= n && a.every((v) => typeof v === "number" && isFinite(v));
    if (d.v !== 1 || !num4(d.box, 4) || !Array.isArray(d.ink)) return null;
    const w0 = d.wide, wide = w0 && num4(w0.view, 4) && Array.isArray(w0.had) && w0.had.length === 2 && w0.had.every((r) => r === null || num4(r, 4)) && alike(geom0.box, w0.view) ? w0 : null; // 広げたままの用紙なら、もとの大きさで考える
    const geom = wide ? makeGeom(d.box, geom0.rot) : geom0;
    const was = makeGeom(d.box, d.rot), same = d.rot === geom.rot && d.box.every((v, i) => Math.abs(v - geom.box[i]) < 0.01), k = was.w / geom.w;
    const more = (q) => ({ ...(q.d ? { d: 1 } : {}), ...(q.g > 0 && q.g < 1000 ? { g: q.g } : {}) });
    const list = d.ink.filter((q) => q && RGB[q.c] && q.w > 0 && q.w < 10000 && num4(q.p, 2)).map((q) => (same ? { c: q.c, w: q.w, p: q.p, ...more(q) } : { c: q.c, w: Math.max(1, Math.round(q.w * k)), p: INK.pack(INK.unpack(q.p).map(([u, v]) => geom.fromPdf(...was.toPdf(u, v)))), ...more(q) }));
    return { list, wide, side: !!w0 };
  } catch (e) { console.warn("ink", e); return null; }
}
/** PDFから、このアプリの書き込みを取り出す。{base, ink: Map(ページ → [{c,w,p,d,g}]), pages, locked, margin：余白に書いたPDFか} */
async function readPdf(bytes) {
  const { PDFName, PDFArray, PDFDict, PDFString, PDFHexString, PDFNumber, PDFRef, PDFStream } = P();
  const doc = await load(bytes), ctx = doc.context, pages = doc.getPages(), ink = new Map(), changed = [];
  const N = (k) => PDFName.of(k), blank = new Set();
  let margin = false;
  pages.forEach((page, i) => { // 部品の形。別のアプリが保存し直していても、部品を空にすれば線だけが消える
    const res = inherited(page.node, "Resources"), xo = res instanceof PDFDict && res.lookup(N("XObject")), out = [];
    if (!(xo instanceof PDFDict)) return;
    for (const [, ref] of xo.entries()) {
      const f = ctx.lookup(ref);
      if (!(ref instanceof PDFRef) || !(f instanceof PDFStream)) continue;
      const l = inkIn(ctx, f, geomOf(page.node, ctx));
      if (!l) continue;
      out.push(...l.list);
      margin = margin || l.side;
      if (l.wide) { // 広げた用紙を、もとの大きさに戻す
        ["MediaBox", "CropBox"].forEach((k, j) => { const r = l.wide.had[j]; if (r) page.node.set(N(k), ctx.obj(r.map((v) => PDFNumber.of(v)))); else page.node.delete(N(k)); });
        changed.push([page.ref, page.node]);
      }
      if (!blank.has(ref.toString())) { blank.add(ref.toString()); const e = ctx.stream("", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 1, 1] }); ctx.assign(ref, e); changed.push([ref, e]); }
    }
    if (out.length) ink.set(i + 1, out);
  });
  pages.forEach((page, i) => { // 前の版の、注釈の形
    const had = page.node.lookup(N("Annots"));
    if (!(had instanceof PDFArray)) return;
    const geom = geomOf(page.node, ctx), keep = PDFArray.withContext(ctx), mine = [], gone = new Set();
    for (let k = 0; k < had.size(); k++) {
      const raw = had.get(k), d = ctx.lookup(raw), nm = d instanceof PDFDict && d.lookup(N("NM"));
      const m = nm && (nm instanceof PDFString || nm instanceof PDFHexString) && d.lookup(N("Subtype")) === N("Ink") && nm.decodeText().match(/^rk1:([rbky]):(\d{1,4}):/);
      const lists = m && d.lookup(N("InkList"));
      if (!(lists instanceof PDFArray)) { keep.push(raw); continue; }
      const pop = d.get(N("Popup"));
      if (pop instanceof PDFRef) gone.add(pop.toString());
      for (let j = 0; j < lists.size(); j++) {
        const l = ctx.lookup(lists.get(j)), q = [];
        if (!(l instanceof PDFArray)) continue;
        for (let a = 0; a + 1 < l.size(); a += 2) { const x = ctx.lookup(l.get(a)), y = ctx.lookup(l.get(a + 1)); if (x instanceof PDFNumber && y instanceof PDFNumber) q.push(geom.fromPdf(x.asNumber(), y.asNumber())); }
        if (q.length) mine.push({ c: m[1], w: +m[2], p: INK.pack(q) });
      }
    }
    if (!mine.length) return;
    ink.set(i + 1, (ink.get(i + 1) || []).concat(mine));
    const rest = PDFArray.withContext(ctx);
    for (let k = 0; k < keep.size(); k++) if (!gone.has(String(keep.get(k)))) rest.push(keep.get(k));
    page.node.set(N("Annots"), rest);
    changed.push([page.ref, page.node]);
  });
  let base = bytes;
  if (ink.size && !doc.isEncrypted) base = cutTail(bytes) || (bumpNumber(doc, bytes), await finish(doc, bytes, changed));
  return { base, ink, pages: pages.length, locked: doc.isEncrypted, margin };
}

const api = { writePdf, readPdf, makeGeom, cutTail, balanceOf };
if (typeof module !== "undefined") module.exports = api; else self.PdfIO = api;
}
