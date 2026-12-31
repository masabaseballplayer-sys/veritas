// Webアプリとしての部分：圏外の準備、更新、ホーム画面への案内。論文を読む・書く部分は app.js にある。
"use strict";
{
const $ = (id) => document.getElementById(id), sw = navigator.serviceWorker;
const say = (t) => { $("webState").textContent = t; };
const VER = document.documentElement.dataset.ver || "";

/* iPhone・iPad：ブラウザのままだと、しばらく開かないと保存が消される。ホーム画面に置いたものは別の棚になる */
if (navigator.standalone === false) $("webHome").hidden = false;
if (navigator.standalone === true) document.documentElement.classList.add("home");

/* 読む画面では、道具の所を2本指で広げても画面全体は拡大しない（論文の拡大は stage.js） */
document.addEventListener("gesturestart", (e) => { if (!$("read").hidden) e.preventDefault(); });

let reg = null, mine = false, why = "";
function offer() { $("webNew").hidden = false; say("新しい版があります"); }
/** しまってあるファイルが全部そろっているかを sw.js に聞く。足りなければ取り寄せてもらう */
function ready(w) {
  return new Promise((ok) => {
    const c = new MessageChannel(), t = setTimeout(() => ok(false), 60000);
    c.port1.onmessage = (e) => { clearTimeout(t); ok(e.data === true); };
    w.postMessage("ready?", [c.port2]);
  });
}
async function tell(head) {
  const w = sw.controller || (reg && reg.active);
  if (!w || !$("webNew").hidden) return;
  const ok = await ready(w);
  if ($("webNew").hidden) say((head || "") + (ok ? "圏外でも開けます" : "圏外で開く準備がまだです。電波のある所で開き直してください"));
}
/** 新しい版へ切り替える。書き込みは書くたびに保存してあるので、開き直しても消えない */
function goNew() {
  if (reg && reg.waiting) { mine = true; reg.waiting.postMessage("go"); setTimeout(() => location.reload(), 4000); } else location.reload();
}
/** 取りこみが終わるまで待つ。true＝終わった、false＝だめだった */
const settled = (w) => new Promise((ok) => {
  const f = () => { if (/^(installed|activating|activated)$/.test(w.state)) ok(true); else if (w.state === "redundant") ok(false); };
  w.addEventListener("statechange", f); f();
});
async function follow(w) {
  const first = !reg.active;
  if (!(await settled(w))) { if (first) say("圏外で開く準備ができませんでした。電波のある所で開き直してください" + why); return false; }
  if (!first) offer();
  return true;
}
async function checkNew() {
  if (!reg) return;
  $("webCheck").disabled = true;
  say("確かめています");
  try {
    await reg.update();
    const w = reg.installing;
    if (w) { say("新しい版を取りこんでいます"); if (!(await settled(w))) { say("新しい版を取りこめませんでした。数分待って、もう一度押してください" + why); return; } }
    if (reg.waiting) offer(); else await tell("最新の版です。");
  } catch (e) { say("いまは確かめられません。電波のある所で押してください"); }
  finally { $("webCheck").disabled = false; }
}
async function start() {
  if (!sw) { say("このブラウザでは、圏外では開けません"); return; }
  let had = !!sw.controller;
  sw.addEventListener("message", (e) => { if (e.data && e.data.why) why = "（" + e.data.why + "）"; });
  if (sw.startMessages) sw.startMessages();
  sw.addEventListener("controllerchange", () => {
    if (mine) { mine = false; location.reload(); } // 自分で「更新する」を押した
    else if (had) offer(); // ほかの画面で更新された。押すと開き直す
    else { had = true; tell(); }
  });
  try { reg = await sw.register("sw.js", { updateViaCache: "none" }); } catch (e) { console.warn("sw", e); say(had ? "圏外でも開けます" : "圏外で開く準備ができませんでした"); return; }
  $("webCheck").hidden = false;
  reg.addEventListener("updatefound", () => { if (reg.installing) follow(reg.installing); });
  // 前に取りこんだ新しい版が待っていたら、開いた直後の今のうちに切り替える（1回だけ試す）
  let tried = null;
  try { tried = sessionStorage.getItem("veritas.go"); if (reg.waiting) sessionStorage.setItem("veritas.go", VER); } catch (e) { tried = VER; }
  if (reg.waiting && had && tried !== VER) { goNew(); return; }
  if (reg.waiting) offer(); else if (reg.active) tell(); // はじめて開いたときは、取りこみが終わると controllerchange が来る
}
$("webGo").onclick = goNew;
$("webCheck").onclick = checkNew;
let last = Date.now();
document.addEventListener("visibilitychange", () => { // 開きっぱなしの端末でも、戻ってきたときに確かめる（1時間に1回まで）
  if (document.hidden || !reg || Date.now() - last < 36e5) return;
  last = Date.now();
  reg.update().catch(() => {});
});
start();
}
