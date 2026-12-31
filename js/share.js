// できたPDFを渡す所。共有メニューが使えればそれを、だめなら保存を使う。置き場所が変わってもここだけ直せばよい。
"use strict";

const fileOf = (bytes, name) => new File([bytes], name, { type: "application/pdf" });

/** 共有メニューに出せるか */
function canShareFile(bytes, name) {
  try { return !!(navigator.share && navigator.canShare && navigator.canShare({ files: [fileOf(bytes, name)] })); } catch (e) { return false; }
}
/** 押した直後に呼ぶ。"ok"＝渡した、"no"＝やめた、"ng"＝この画面では使えない */
async function shareFile(bytes, name) {
  try { await navigator.share({ files: [fileOf(bytes, name)] }); return "ok"; } catch (e) { return e && e.name === "AbortError" ? "no" : "ng"; }
}
let saver = null, asking = null; // claude.ai の中で動いているときの保存の窓口
if (window.claude && window.claude.use) asking = window.claude.use("downloads").then((d) => { saver = d; }, () => {});
async function saveFile(bytes, name) {
  if (window.claude && window.claude.use) {
    if (!saver) await Promise.race([asking, new Promise((r) => setTimeout(r, 4000))]);
    if (!saver) return "ng";
    try { await saver.save({ filename: name, data: new Blob([bytes], { type: "application/pdf" }) }); return "ok"; }
    catch (e) { return e && e.code === "declined" ? "no" : "ng"; }
  }
  const u = URL.createObjectURL(fileOf(bytes, name)), a = document.createElement("a");
  a.href = u; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
  return "ok";
}
