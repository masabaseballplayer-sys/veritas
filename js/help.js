// 「使い方」：manual.js の説明書を、アプリの中で開く。論文を開いたまま上に重ねるだけなので、閉じると元の場所に戻る。
"use strict";
{
const $ = (id) => document.getElementById(id);
const el = (tag, text) => { const e = document.createElement(tag); if (text != null) e.textContent = text; return e; };
/** 文の中の **太字**、<アドレス>、\[ のような逃がしを読む。アドレスは押せない文字として出す */
function put(e, t) {
  const re = /\*\*(.+?)\*\*|<(https:[^>\s]+)>|\\([\\[\]_*<>|#-])/g;
  let at = 0, m;
  while ((m = re.exec(t))) {
    e.append(t.slice(at, m.index));
    if (m[1]) e.append(put(el("b"), m[1])); else if (m[2]) { const c = el("span", m[2]); c.className = "adr"; e.append(c); } else e.append(m[3]);
    at = re.lastIndex;
  }
  e.append(t.slice(at));
  return e;
}
const cells = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
/** 説明書の文 → 画面の部品。heads に見出しを集める */
function build(text, heads) {
  return text.trim().split(/\n\s*\n/).map((b) => {
    const l = b.split("\n"), h = /^(#{1,3}) (.+)$/.exec(b), pic = /^!\[(.*)\]\((.+)\)$/.exec(b);
    if (h) { const e = put(el("h" + h[1].length), h[2]); if (h[1].length > 1) { e.tabIndex = -1; heads.push({ e, deep: h[1].length > 2 }); } return e; }
    if (pic) { const e = el("img"); e.src = pic[2]; e.alt = pic[1]; return e; }
    if (l[0][0] === "|") {
      const t = el("table"), head = el("thead"), body = el("tbody");
      l.forEach((r, i) => { if (i === 1) return; const tr = el("tr"); for (const c of cells(r)) { const d = put(el(i ? "td" : "th"), c); if (!i) d.scope = "col"; tr.append(d); } (i ? body : head).append(tr); });
      t.append(head, body);
      return t;
    }
    if (/^(- |\d+\. )/.test(b)) { const e = el(b[0] === "-" ? "ul" : "ol"); for (const r of l) e.append(put(el("li"), r.replace(/^(- |\d+\. )/, ""))); return e; }
    const p = put(el("p"), b);
    if (b.startsWith("⚠️")) p.className = "care";
    return p;
  });
}
const dlg = $("man"), box = $("manB");
let place = 0;
function draw() {
  const heads = [], text = $("manText"), list = $("manList");
  text.replaceChildren(...build(MANUAL, heads));
  let under = "";
  for (const { e, deep } of heads) {
    if (!deep) under = e.textContent;
    if (deep && under !== "困ったとき") continue; // 小見出しは、困りごとだけを目次に出す
    const b = el("button", e.textContent);
    if (deep) b.className = "sub";
    b.onclick = () => { box.scrollTop += e.getBoundingClientRect().top - box.getBoundingClientRect().top - 10; e.focus({ preventScroll: true }); };
    list.append(b);
  }
}
function openMan() {
  if (!$("manText").firstChild) draw();
  if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
  box.scrollTop = place; // 前に読んでいた所から
  box.focus({ preventScroll: true });
}
box.addEventListener("scroll", () => { if (dlg.hasAttribute("open")) place = box.scrollTop; }, { passive: true });
$("helpS").onclick = $("helpR").onclick = openMan;
$("manTop").onclick = () => { box.scrollTop = 0; };
$("manX").onclick = () => { if (dlg.close) dlg.close(); else dlg.removeAttribute("open"); };
}
