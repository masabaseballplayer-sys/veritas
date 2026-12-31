// 論文と書き込みの保存。この端末のブラウザの中（IndexedDB）だけに置く。使えないときは、開いているあいだだけ覚える。
"use strict";

const DB_NAME = "ronbun-kakunin";

async function makeStore() {
  let db = null;
  try {
    db = await new Promise((ok, ng) => {
      const q = indexedDB.open(DB_NAME, 1);
      q.onupgradeneeded = () => { const d = q.result; d.createObjectStore("papers", { keyPath: "id" }); d.createObjectStore("files"); d.createObjectStore("ink"); };
      q.onsuccess = () => ok(q.result);
      q.onerror = () => ng(q.error);
      q.onblocked = () => ng(new Error("blocked"));
    });
    db.onversionchange = () => db.close();
  } catch (e) { console.warn("store", e); }
  const mem = { papers: new Map(), files: new Map(), ink: new Map() };

  /** fn({get,put,del,all}) を1回の書き込みとして行う */
  function tx(names, mode, fn) {
    if (!db) {
      return fn({
        get: async (s, k) => structuredCloneSafe(mem[s].get(k)),
        put: async (s, v, k) => { mem[s].set(k == null ? v.id : k, structuredCloneSafe(v)); },
        del: async (s, k) => { mem[s].delete(k); },
        all: async (s, pre) => [...mem[s]].filter(([k]) => !pre || k.startsWith(pre)).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, v]) => structuredCloneSafe(v)),
      });
    }
    return new Promise((ok, ng) => {
      const t = db.transaction(names, mode), ask = (q) => new Promise((y, n) => { q.onsuccess = () => y(q.result); q.onerror = () => n(q.error); });
      let out;
      t.oncomplete = () => ok(out);
      t.onabort = t.onerror = () => ng(t.error || new Error("保存できませんでした"));
      Promise.resolve(fn({
        get: (s, k) => ask(t.objectStore(s).get(k)),
        put: (s, v, k) => ask(k == null ? t.objectStore(s).put(v) : t.objectStore(s).put(v, k)),
        del: (s, k) => ask(t.objectStore(s).delete(k)),
        all: (s, pre) => ask(pre ? t.objectStore(s).getAll(IDBKeyRange.bound(pre, pre + "\uffff")) : t.objectStore(s).getAll()),
      })).then((r) => { out = r; }, (e) => { ng(e); try { t.abort(); } catch (x) { /* もう終わっている */ } });
    });
  }
  const inkKey = (id, p) => id + "|" + String(p).padStart(5, "0");
  return {
    /** false なら、閉じると消える */
    get lasting() { return !!db; },
    list: () => tx(["papers"], "readonly", (t) => t.all("papers")),
    file: async (id) => { const b = await tx(["files"], "readonly", (t) => t.get("files", id)); return b ? new Uint8Array(b) : null; },
    async ink(id) { return new Map((await tx(["ink"], "readonly", (t) => t.all("ink", id + "|"))).map((r) => [r.p, r.s])); },
    /** 論文・PDF・書き込みをまとめて足す。途中で失敗したら何も残らない */
    add: (paper, bytes, ink) => tx(["papers", "files", "ink"], "readwrite", async (t) => {
      const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
      const w = [t.put("papers", paper), t.put("files", whole, paper.id)];
      for (const [p, s] of ink) w.push(t.put("ink", { p, s }, inkKey(paper.id, p)));
      await Promise.all(w);
    }),
    patch: (id, v) => tx(["papers"], "readwrite", async (t) => { const o = await t.get("papers", id); if (o) await t.put("papers", { ...o, ...v }); }),
    /** 線を足す・消す。別の画面で同時に書いていても、互いの線を消さないよう読んでから書く */
    patchInk: (id, p, add, del) => tx(["ink"], "readwrite", async (t) => {
      const k = inkKey(id, p), o = await t.get("ink", k), out = new Set(del), have = new Set();
      const s = ((o && o.s) || []).filter((q) => !out.has(q.id) && have.add(q.id));
      for (const q of add) if (!have.has(q.id)) s.push(q);
      s.sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
      if (s.length) await t.put("ink", { p, s }, k); else await t.del("ink", k);
    }),
    remove: (id) => tx(["papers", "files", "ink"], "readwrite", async (t) => {
      const pages = (await t.all("ink", id + "|")).map((r) => r.p);
      await Promise.all([t.del("papers", id), t.del("files", id), ...pages.map((p) => t.del("ink", inkKey(id, p)))]);
    }),
  };
}
function structuredCloneSafe(v) { return v instanceof ArrayBuffer ? v.slice(0) : v && typeof v === "object" ? JSON.parse(JSON.stringify(v)) : v; }
