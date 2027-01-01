// 圏外でも開けるように、アプリの中身を端末にしまっておく所。論文と書き込みには触らない（それは js/store.js）。
// 下の VER と FILES は build.py が書く。中身が1文字でも変わると VER が変わり、新しい版として配られる。
"use strict";
const VER = "11-217c693062";
const FILES = {
 "icons/icon2-180.png": "a2f70e1251c81ad88fdd3d1532723a67787bb18c2231b9a094727cca5540f572",
 "icons/icon2-192.png": "afb8ddb0017b3431af04d0f5da8bd31f857dbf4a066c9cf9c70895cb84865e45",
 "icons/icon2-512.png": "0db6bc2dab5f6cfddfc789aff514f69d7fa03404cf79083b53af3c9387c0a840",
 "img/man-read.png": "07a794ab025baec352a26b4efef143a9b741cfa805928f0ddcfde3a09d3336da",
 "img/man-refs.png": "809efffc743020d367e860e8afb843ab58953deef2857b023dcbb045c08d5924",
 "index.html": "7d21fddbe78a658006c04895a66e2a9c56fa52f797f71eac82dd22c67b812c0f",
 "js/app.js": "bb024270f7fc5b24ae66595fb907a080af63bafb7e4e360f4d24f0a1c5ed6c4a",
 "js/check.js": "b4f4c0889eff61119d1b07a84cca09281645bd14c8f7ab903da6f1ce2d54e130",
 "js/docs.js": "a0a8eb4d01e3a7649b2aaaabe7e97cd4a7d3af65cda07473a8f3bdba5dd78355",
 "js/guess.js": "502935ad9a35ee6b93284cd42523d9ddcd259d5fd394778d0e7a9285c3fc073d",
 "js/help.js": "ce418f6a1f2462435761faeadafc24afe7a9eabc7a340da8ede9d2a74548b0c1",
 "js/ink.js": "4c3a48b2c8ba1be721e8262752183f0dade1396e9a272bc243d154ff4816527f",
 "js/links.js": "7e0de0a58751f54cff8e9059a534cb83f2c0ba90b488ba27f46b9b4d248a56d8",
 "js/manual.js": "b3f4a81dfeb5fc06bb8b97ad1b3dac9ba07adc1bc360beab95d841682877c709",
 "js/notes.js": "2888cd78bde7d0bdb6bbe098834ec535e24404cb55159cb0772f7e6d80ff977f",
 "js/pdfio.js": "559b941702418673bd9251b8ecebed2c3df9e58639688d76d31c5f433ab52e6a",
 "js/share.js": "7c728a8a3ad1caa3735c048896c766c31bbaa8f31b53e14a8b076ea017978220",
 "js/stage.js": "18a2298344ecb3ff8560539944d88b84767dc093f4724d0aa285111f86881618",
 "js/store.js": "4ea77feb0b55fc4dd9a9b365382d72fe18d79d7e8f98b4ae1793ab7086fb98e4",
 "js/text.js": "37e7884847327f381c300f49ac0919b013e89425dbcfb6202f3fbfd8d64fe455",
 "js/web.js": "0bdb79c7f4f5ab359e5a415cc7f011733d145c6f850daa950e25c9804eedd14e",
 "lib/LICENSES.txt": "e2b956e3573d42f1079c3ff83c0b9f37960db2f92c59ae61775c6c0717065eb0",
 "lib/NOTICE.txt": "3f0cb0f51684d8b8a30a0d6acdcc7d36ae3a5b323609e356fdae7a024aebe2b4",
 "lib/pdf-data.js": "20014820cb8bc21d535e0b6000fbea685327732378cad9b0702ace4d6e5b0f7c",
 "lib/pdf-lib.min.js": "0f9a5cad07941f0826586c94e089d89b918c46e5c17cf2d5a3c6f666e3bc694f",
 "lib/pdf.min.js": "978fd1b2d134a98e98966186a97777bebf87d8e770dadab1ece3687e21a5aa6c",
 "lib/pdf.worker.min.js": "38cde5311957b86bc3669f93e7d2566de333a90055ed6635bef60d9bf00e96f2",
 "manifest.webmanifest": "6e6dfe349e82d04846d0db9a45a3df8124a151fc3053d957e891cc3807e3d7c3",
 "web.css": "962836631e0768bf9ba264b43b543eec10524908042df18fb504860f15a06473"
};
// 同じ github.io にあるほかのアプリと保存場所が共通なので、この名前で始まるものだけを扱う
const PRE = "veritas:", CACHE = PRE + VER;
const ROOT = self.registration.scope, urlOf = (f) => new URL(f, ROOT).href;

const hashOf = async (b) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", b)), (n) => n.toString(16).padStart(2, "0")).join("");

/** 1つのファイルを手に入れる。前の版と同じ中身なら使い回し、違えば取り寄せて、中身が合うか確かめる */
async function take(f, olds) {
  for (const c of olds) {
    const r = await c.match(urlOf(f));
    if (r && r.headers.get("x-sha") === FILES[f]) return r;
  }
  const r = await fetch(urlOf(f) + "?v=" + FILES[f].slice(0, 12), { cache: "no-store" });
  if (!r.ok) throw new Error(f + " " + r.status);
  const b = await r.arrayBuffer();
  if ((await hashOf(b)) !== FILES[f]) throw new Error("まだ古いものが配られています: " + f); // 次に確かめるときにやり直す
  return new Response(b, { headers: { "content-type": r.headers.get("content-type") || "application/octet-stream", "x-sha": FILES[f] } });
}
/** 足りないファイルだけを足す。全部そろったら終わる */
async function fill() {
  const c = await caches.open(CACHE), olds = [];
  for (const k of await caches.keys()) if (k.startsWith(PRE) && k !== CACHE) olds.push(await caches.open(k));
  for (const f of Object.keys(FILES)) if (!(await c.match(urlOf(f)))) await c.put(urlOf(f), await take(f, olds));
}

/** 取りこめなかったわけを、開いている画面に知らせる */
async function tellWhy(e) {
  for (const c of await self.clients.matchAll({ includeUncontrolled: true, type: "window" })) c.postMessage({ why: String((e && e.message) || e).slice(0, 120) });
  throw e;
}
self.addEventListener("install", (e) => e.waitUntil(fill().catch(tellWhy)));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith(PRE) && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("message", (e) => {
  if (e.data === "go") self.skipWaiting(); // 「更新する」が押された
  const port = e.ports && e.ports[0];
  if (e.data === "ready?" && port) e.waitUntil(fill().then(() => port.postMessage(true), () => port.postMessage(false)));
});
self.addEventListener("fetch", (e) => {
  const q = e.request, u = q.url.split(/[?#]/)[0];
  if (q.method !== "GET" || !u.startsWith(ROOT)) return;
  const f = u.slice(ROOT.length) || "index.html";
  if (Object.prototype.hasOwnProperty.call(FILES, f)) e.respondWith(caches.open(CACHE).then((c) => c.match(urlOf(f))).then((r) => r || fetch(q)));
  else if (q.mode === "navigate") e.respondWith(fetch(q).catch(() => caches.open(CACHE).then((c) => c.match(urlOf("index.html"))).then((r) => r || Response.error())));
});
