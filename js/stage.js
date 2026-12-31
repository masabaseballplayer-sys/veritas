// PDFを縦に並べて見せる所。指＝スクロールと拡大、ペン＝書き込み。
"use strict";

function makeStage(el, on) {
  // on: {margin(), page(p), stroke(p, {c,w,p}), erase(p, [線]), zoom(z, whole), view(), links(page), link(dest, {top,bottom}), blank(p, x, y, {top,bottom}), refs(dest, {top,bottom})}
  const GAP = 12, PAD = 8, MAXZ = 4;
  const inner = el.firstElementChild;
  let pdf = null, pg = [], z = 1, pageW = 0, cur = 1, gen = 0;
  let tool = { c: "r", erase: false, finger: false };
  let ink = new Map(); // ページ -> [{id,c,w,pts}]
  const live = document.createElement("canvas");
  live.className = "live";
  const ring = document.createElement("div"); // 消しゴムの当たっている所
  ring.className = "ring";
  const RUB = 11; // 消しゴムの半径（px）

  /* 並べ方。flat：横に1ページずつ（見えるのは今のページだけ）。そうでなければ縦に続けて並べる */
  let flat = false, room = 0; // room：番号の窓に隠れないよう、下に足しておく余白
  let side = 0, tabs = false; // side：書くために右へ足す余白（ページの幅に対する割合）。tabs：しまってある余白の書き込みを知らせるか
  /** 倍率1のときの、論文のページの幅。余白を足したら、余白まで入れて幅いっぱいにする */
  const baseW = () => Math.min(el.clientWidth - Math.max(0, bar - barNow()) - PAD * 2, 1200 * (1 + side)) / (1 + side);
  /** スクロールバーの幅。場所を取るバー（パソコン）は、いま出ていなくても空けておく。出入りのたびにページの大きさが変わると、並べ直しが続いてしまう */
  let bar = 0;
  const barNow = () => Math.max(0, el.offsetWidth - el.clientWidth);
  const wideW = () => pageW * (1 + side);
  /** ページ全体が収まる倍率（幅いっぱいが1） */
  const wholeZ = () => Math.min(1, Math.max(0.1, (el.clientHeight - PAD * 2) / (baseW() * ((pg[cur - 1] || pg[0] || { ratio: 1.41 }).ratio))));
  const minZ = () => Math.min(0.35, wholeZ() * 0.8);
  const okZ = (v) => Math.min(MAXZ, Math.max(minZ(), v));
  const total = () => Math.max(el.clientWidth, wideW() + PAD * 2);
  const leftOf = () => (total() - wideW()) / 2;
  /** 論文のページが真ん中に来る、横の位置 */
  const middleX = () => Math.max(0, leftOf() + pageW / 2 - el.clientWidth / 2);
  const flatTop = (g) => Math.max(PAD, (el.clientHeight - g.h) / 2);
  function layout(keepPos) {
    if (!pdf || !el.clientWidth) return;
    const at = keepPos && pageW ? anchor() : null;
    stopFlip();
    const w0 = el.clientWidth;
    arrange();
    if (el.clientWidth !== w0) arrange(); // 並べたことでスクロールバーが出た・消えたときは、その幅に合わせてもう1度
    pan();
    if (at) restore(at);
    on.zoom(z, wholeZ());
    paint();
    on.view();
  }
  function arrange() {
    bar = barNow() || bar;
    z = okZ(z);
    pageW = baseW() * z;
    let y = PAD;
    for (const g of pg) {
      g.h = pageW * g.ratio;
      g.top = flat ? flatTop(g) : y;
      place(g, leftOf(), g.top);
      g.el.hidden = flat && g.n !== cur;
      y += g.h + GAP;
    }
    inner.style.width = total() + "px";
    inner.style.height = (flat ? Math.max(el.clientHeight, pg[cur - 1].h + PAD * 2) : y) + room + "px";
    inner.style.setProperty("--k", Math.min(1, pageW / 640));
  }
  function place(g, x, y) { g.el.style.cssText = `left:${x}px;top:${y}px;width:${pageW}px;height:${g.h}px`; }
  /** 指の動きのうち、ブラウザに任せる向き。横に送るときは、横の動きをこちらで受け取る */
  function pan() { el.style.touchAction = tool.finger ? "none" : flat && wideW() + PAD * 2 <= el.clientWidth + 1 ? "pan-y" : ""; }
  function anchor(cx = el.clientWidth / 2, cy = el.clientHeight * 0.3) {
    const x = el.scrollLeft + cx, y = el.scrollTop + cy;
    const g = flat ? pg[cur - 1] : pg.find((q) => y < q.top + q.h + GAP) || pg[pg.length - 1];
    return { g, fx: (x - leftOf()) / pageW, fy: (y - g.top) / g.h, cx, cy };
  }
  function restore(a) {
    if (flat && a.g.n !== cur) show(a.g.n);
    el.scrollLeft = leftOf() + a.fx * pageW - a.cx;
    el.scrollTop = a.g.top + a.fy * a.g.h - a.cy;
  }
  /** 横のとき：n ページ目だけを見せる */
  function show(n) {
    cur = n;
    for (const g of pg) g.el.hidden = g.n !== cur;
    const g = pg[cur - 1];
    g.top = flatTop(g);
    place(g, leftOf(), g.top);
    inner.style.height = Math.max(el.clientHeight, g.h + PAD * 2) + room + "px";
    el.scrollTop = 0;
    el.scrollLeft = startX();
    on.page(cur); paint(); on.view();
  }
  /** めくった先の、横の見始めの位置。少しだけ拡大しているときは真ん中（余白を切って読んでいるとみなす） */
  const startX = () => (z < 1.35 ? middleX() : 0);

  /* 横にめくる */
  let flip = null; // {n:となりのページ, dir, timer}
  const calmMove = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function peekNext(dir) { // となりのページを、画面のすぐ横に置く
    if (flip && flip.dir === dir) return;
    if (flip) pg[flip.n - 1].el.hidden = true;
    const g = pg[cur - 1 + dir];
    flip = g ? { n: g.n, dir } : null;
    if (!g) return;
    draw(g);
    place(g, el.scrollLeft + dir * el.clientWidth + leftOf() - startX(), el.scrollTop + flatTop(g));
    holdSize();
    g.el.hidden = false;
  }
  /** めくる間はスクロールを止める。いつも出ているスクロールバーが消えて幅が変わると、並べ直しが走ってめくりが取り消されるので、その幅は枠で埋めておく */
  function holdSize() {
    if (el.style.overflow === "hidden") return;
    const w = barNow(), h = el.offsetHeight - el.clientHeight;
    if (w > 0) el.style.borderRight = w + "px solid transparent";
    if (h > 0) el.style.borderBottom = h + "px solid transparent";
    el.style.overflow = "hidden";
  }
  function freeSize() { el.style.overflow = el.style.borderRight = el.style.borderBottom = ""; }
  function slide(dx, ms) { inner.style.transition = ms ? `transform ${ms}ms ease-out` : ""; inner.style.transform = dx ? `translateX(${dx}px)` : ""; }
  /** 途中のめくりを終わらせる。go が true なら、となりのページへ進んだことにする */
  function stopFlip(go) {
    if (!flip) { return; }
    const f = flip;
    clearTimeout(f.timer);
    flip = null;
    slide(0);
    if (go) show(f.n); else pg[f.n - 1].el.hidden = f.n !== cur;
    freeSize(); // 並べ終えてから。先に戻すと、となりに置いたページの分のスクロールバーが一瞬出て、位置がずれる
  }
  function turn(dir) { // 1ページめくる
    if (flip && flip.timer) stopFlip(flip.go);
    if (!pg[cur - 1 + dir]) { settle(); return; }
    peekNext(dir);
    flip.go = true;
    if (calmMove()) { stopFlip(true); return; }
    inner.getBoundingClientRect(); // 今の位置から動かす
    slide(-dir * el.clientWidth, 220);
    flip.timer = setTimeout(() => stopFlip(true), 230);
  }
  function settle() { // めくらずに戻す
    if (!flip) { slide(0, 160); setTimeout(() => { if (!flip && !pinch) slide(0); }, 170); return; }
    slide(0, 160);
    flip.go = false;
    flip.timer = setTimeout(() => stopFlip(false), 170);
  }

  /* 見えているページだけ描く */
  let raf = 0;
  const paintSoon = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); };
  function paint() {
    if (!pdf || !el.clientWidth || pinch) return;
    if (flat) {
      for (const g of pg) if (Math.abs(g.n - cur) > 2) release(g);
      for (const d of [0, 1, -1]) if (pg[cur - 1 + d]) draw(pg[cur - 1 + d]);
      return;
    }
    const a = el.scrollTop, b = a + el.clientHeight;
    let c = cur;
    for (const g of pg) {
      const near = g.top < b + el.clientHeight * 0.6 && g.top + g.h > a - el.clientHeight * 0.6;
      const far = g.top > b + el.clientHeight * 2 || g.top + g.h < a - el.clientHeight * 2;
      if (near) draw(g); else if (far) release(g);
      if (g.top <= a + el.clientHeight * 0.4) c = g.n;
    }
    if (c !== cur) { cur = c; on.page(cur); }
  }
  function release(g) {
    if (g.task) g.task.cancel();
    g.task = null; g.w = 0;
    for (const k of ["pdf", "ink"]) if (g[k]) { g[k].width = g[k].height = 0; g[k].remove(); g[k] = null; }
  }
  async function draw(g) {
    if (Math.abs((g.w || 0) - pageW) < 1) return;
    g.w = pageW;
    const my = gen, w = pageW;
    if (g.task) g.task.cancel();
    try {
      const page = await pdf.getPage(g.n);
      if (my !== gen || g.w !== w) return;
      const c = document.createElement("canvas");
      c.className = "pdf";
      g.task = renderPage(page, c, w);
      await g.task.promise;
      if (my !== gen || g.w !== w) return;
      if (g.pdf) g.pdf.remove();
      g.pdf = c;
      g.el.prepend(c);
      g.task = null;
      drawInk(g);
      loadLinks(g);
    } catch (e) {
      if (e && e.name === "RenderingCancelledException") return;
      g.w = 0;
      console.error("page", g.n, e);
    }
  }

  async function loadLinks(g) {
    if (g.links) return;
    const mine = (g.links = []), my = gen;
    try { const l = await on.links(await pdf.getPage(g.n)); if (my === gen && g.links === mine) g.links = l; } catch (e) { if (g.links === mine) g.links = null; }
  }

  /* 手書き */
  function fitCanvas(c, g) {
    const s = Math.min(window.devicePixelRatio || 1, 2), k = Math.min(s, Math.sqrt(MAX_CANVAS / (wideW() * g.h)));
    const w = Math.round(wideW() * k), h = Math.round(g.h * k), x = c.getContext("2d");
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } // 作り直しは重いので、同じ大きさなら使い回す
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, w, h);
    c.style.width = side ? (1 + side) * 100 + "%" : "";
    const u = c.width / (1 + side); // 余白があっても、1 = 論文のページの幅
    x.setTransform(u, 0, 0, u, 0, 0);
    return x;
  }
  function drawInk(g) {
    const list = ink.get(g.n) || [];
    drawTab(g, list);
    if (!g.w) return;
    if (!list.length) { if (g.ink) { g.ink.width = 0; g.ink.remove(); g.ink = null; } return; }
    if (!g.ink) { g.ink = document.createElement("canvas"); g.ink.className = "ink"; g.pdf ? g.pdf.after(g.ink) : g.el.prepend(g.ink); }
    const x = fitCanvas(g.ink, g);
    for (const s of list) drawStroke(x, s.pts, s.c, s.w);
  }

  /** 余白をしまっているページに、余白の書き込みがあることを知らせる印 */
  function drawTab(g, list) {
    const on1 = tabs && !side && list.some((s) => inMargin(s.pts));
    if (!on1) { if (g.tab) { g.tab.remove(); g.tab = null; } return; }
    if (g.tab) return;
    g.tab = document.createElement("button");
    g.tab.className = "mt"; g.tab.textContent = "余白に書き込み";
    g.tab.setAttribute("aria-label", "余白を出して、書き込みを見る");
    g.el.append(g.tab);
  }
  function drawSide(g) {
    if (side && !g.side) { g.side = document.createElement("div"); g.side.className = "mg"; g.el.prepend(g.side); }
    if (!side && g.side) { g.side.remove(); g.side = null; }
    if (side) g.side.style.width = side * 100 + "%";
  }

  /** 押した所に式番号などがあれば、その窓を出してもらう */
  function tryLink(g, cx, cy, reach) {
    if (!g.links || !g.links.length) return false;
    const q = g.el.getBoundingClientRect(), l = hitLink(g.links, (cx - q.left) / q.width, (cy - q.top) / q.height, reach / q.width, reach / q.height);
    if (!l) return false;
    on.link(l.dest, { top: q.top + l.y0 * q.height, bottom: q.top + l.y1 * q.height });
    return true;
  }

  /** 番号のない所を押した。押した場所も伝える */
  function blankAt(g, cx, cy) { const q = g.el.getBoundingClientRect(); on.blank(g.n, (cx - q.left) / q.width, (cy - q.top) / q.height, { top: cy - 8, bottom: cy + 8 }); }

  let pen = null, penAt = 0, holdTop = 0;
  const xy = (g, e) => { const r = g.r; if (pen && !(Number.isInteger(e.clientX) && Number.isInteger(e.clientY))) pen.fine = true; return [Math.min(side ? 1 + side : 1.005, (e.clientX - r.left) / r.width), (e.clientY - r.top) / r.width]; }; // 見えていない余白には書かせない
  const draws = (e) => e.pointerType === "pen" || (tool.finger && e.isPrimary && e.button === 0);
  function down(e, g) {
    if (e.target.closest("button")) return;
    if (e.pointerType === "pen") dropSwipe();
    if (!draws(e) && !pinch && e.isPrimary && e.button === 0) g.tap = { x: e.clientX, y: e.clientY, t: Date.now() };
    if (pen || pinch || !draws(e) || (e.pointerType === "pen" && e.button > 0 && e.button !== 5)) return;
    e.preventDefault();
    g.r = g.el.getBoundingClientRect();
    pen = { id: e.pointerId, g, touch: e.pointerType !== "pen", pts: [xy(g, e)], t0: Date.now(), cx: e.clientX, cy: e.clientY, far: 0, erase: tool.erase || e.button === 5 || (e.buttons & 32) > 0, gone: new Set(), fine: !(Number.isInteger(e.clientX) && Number.isInteger(e.clientY)) };
    holdTop = el.scrollTop;
    try { g.el.setPointerCapture(e.pointerId); } catch (x) { /* なくても書ける */ }
    if (pen.erase) { rub(pen.pts); ringAt(); } else { pen.x = fitCanvas(live, g); if (live.parentNode !== g.el) g.el.append(live); liveSoon(); }
  }
  function move(e) {
    if (!pen || e.pointerId !== pen.id) return;
    e.preventDefault();
    const was = pen.pts[pen.pts.length - 1], add = pathTo(was, e, (q) => xy(pen.g, q), pen.g.r.width);
    pen.pts.push(...add);
    pen.far = Math.max(pen.far, Math.hypot(e.clientX - pen.cx, e.clientY - pen.cy));
    if (pen.erase) { rub(trail(was, add, RUB / pen.g.r.width)); ringAt(); } else liveSoon();
  }
  function ringAt() {
    const [x, y] = pen.pts[pen.pts.length - 1], w = pen.g.r.width;
    ring.style.transform = `translate(${x * w - RUB}px,${y * w - RUB}px)`;
    if (ring.parentNode !== pen.g.el) pen.g.el.append(ring);
  }
  function wipe() { live.getContext("2d").clearRect(0, 0, 2, 9); ring.remove(); }
  let lr = 0;
  function liveSoon() {
    if (lr) return;
    lr = requestAnimationFrame(() => {
      lr = 0;
      if (!pen || pen.erase) return;
      pen.x.clearRect(0, 0, 2, 9);
      drawStroke(pen.x, pen.pts, tool.c, tool.c === "y" ? 150 : 24);
    });
  }
  function rub(pts) {
    const r = RUB / pen.g.r.width, list = ink.get(pen.g.n) || [];
    const hit = list.filter((s) => pts.some(([x, y]) => hitStroke(s.pts, x, y, r + s.w / INK_UNIT / 2)));
    if (!hit.length) return;
    hit.forEach((s) => pen.gone.add(s));
    ink.set(pen.g.n, list.filter((s) => !pen.gone.has(s)));
    drawInk(pen.g);
  }
  function up(e) {
    if (!pen || e.pointerId !== pen.id) return;
    const p = pen;
    pen = null;
    if (!p.touch) penAt = Date.now();
    if (p.erase) { ring.remove(); if (p.gone.size) on.erase(p.g.n, [...p.gone]); return; }
    // ペンで番号の上をちょんと押したときは、点を書かずに窓を出す
    if (!p.cancel && e.type === "pointerup" && p.far < 5 && Date.now() - p.t0 < 350 && tryLink(p.g, p.cx, p.cy, 5)) { wipe(); return; }
    if (!p.cancel) on.stroke(p.g.n, { c: tool.c, w: tool.c === "y" ? 150 : 24, p: packPoints(p.fine ? p.pts : calm(p.pts, p.g.r.width)) });
    wipe(); // 下書きの板は外さず、中身だけ消す（外して付け直すと、前の線が一瞬残って見えることがある）
  }
  function dropStroke() { // 指で書き始めたあと2本目の指が来たら、線ではなく拡大とみなす
    if (pen && pen.touch) { pen = null; wipe(); }
  }

  /* 指：2本で拡大。ペンのあいだはスクロールさせない */
  let pinch = null, swipe = null;
  /** 横にめくる指の動きをやめる */
  function dropSwipe() { if (swipe && swipe.on) settle(); swipe = null; }
  const mid = (t) => {
    const r = el.getBoundingClientRect();
    return { x: (t[0].clientX + t[1].clientX) / 2 - r.left, y: (t[0].clientY + t[1].clientY) / 2 - r.top, d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1 };
  };
  el.addEventListener("touchstart", (e) => {
    if (e.target.closest && e.target.closest("button")) return;
    const stylus = [...e.changedTouches].some((t) => t.touchType === "stylus");
    if (stylus || (pen && !pen.touch) || Date.now() - penAt < 350) { dropSwipe(); e.preventDefault(); return; }
    if (flip && flip.timer) stopFlip(flip.go);
    const t = [...e.touches].filter((q) => q.touchType !== "stylus");
    if (t.length === 2) {
      e.preventDefault();
      dropStroke(); dropSwipe();
      if (flip) stopFlip(false);
      slide(0);
      const m = mid(t);
      pinch = { m, k: 1, a: anchor(m.x, m.y), sl: el.scrollLeft, st: el.scrollTop, now: m };
    } else if (tool.finger) e.preventDefault();
    else if (flat && t.length === 1) swipe = { x: t[0].clientX, y: t[0].clientY, t: Date.now(), l: el.scrollLeft <= 1, r: el.scrollLeft >= el.scrollWidth - el.clientWidth - 1, on: false, dx: 0 };
  }, { passive: false });
  el.addEventListener("touchmove", (e) => {
    if (pinch) {
      const t = [...e.touches];
      if (e.cancelable) e.preventDefault();
      if (t.length < 2) return;
      const m = mid(t);
      pinch.k = Math.min(MAXZ / z, Math.max(minZ() / z, m.d / pinch.m.d));
      pinch.now = m;
      const ox = pinch.sl + pinch.m.x, oy = pinch.st + pinch.m.y;
      inner.style.transform = `translate(${m.x - pinch.m.x + ox * (1 - pinch.k)}px,${m.y - pinch.m.y + oy * (1 - pinch.k)}px) scale(${pinch.k})`;
    } else if (pen) { if (e.cancelable) e.preventDefault(); }
    else if (swipe) {
      const q = e.touches[0], dx = q.clientX - swipe.x, dy = q.clientY - swipe.y;
      if (!swipe.on) { // 最初の動きで、横にめくるのか、ページの中を動かすのかを決める
        if (Math.hypot(dx, dy) < 4) return;
        if (Math.abs(dx) < Math.abs(dy) * 1.2 || !(dx < 0 ? swipe.r : swipe.l) || !e.cancelable) { swipe = null; return; }
        swipe.on = true;
      }
      if (e.cancelable) e.preventDefault();
      swipe.dx = dx;
      const dir = dx < 0 ? 1 : -1;
      peekNext(dir);
      slide(flip ? dx : dx * 0.25);
    }
  }, { passive: false });
  const endSwipe = (e) => {
    const s = swipe;
    swipe = null;
    if (!s || !s.on) return;
    const v = Math.abs(s.dx) / Math.max(1, Date.now() - s.t), dir = s.dx < 0 ? 1 : -1;
    if (e.type === "touchend" && flip && (Math.abs(s.dx) > el.clientWidth * 0.18 || (Math.abs(s.dx) > 24 && v > 0.35))) turn(dir); else settle();
  };
  el.addEventListener("touchend", endSwipe);
  el.addEventListener("touchcancel", endSwipe);
  const endPinch = (e) => {
    if (!pinch || e.touches.length > 1) return;
    const p = pinch;
    pinch = null;
    inner.style.transform = "";
    const mx = p.now.x - p.m.x, my = p.now.y - p.m.y, dir = mx < 0 ? 1 : -1; // 2本指をそろえて横に動かしたら、めくる
    if (flat && Math.abs(p.k - 1) < 0.12 && Math.abs(mx) > 60 && Math.abs(mx) > Math.abs(my) * 1.5 && (dir > 0 ? p.sl >= el.scrollWidth - el.clientWidth - 1 : p.sl <= 1)) { turn(dir); return; }
    z = okZ(z * p.k);
    layout();
    restore({ ...p.a, cx: p.now.x, cy: p.now.y });
    paint();
  };
  el.addEventListener("touchend", endPinch);
  el.addEventListener("touchcancel", endPinch);
  for (const g of ["gesturestart", "gesturechange"]) el.addEventListener(g, (e) => e.preventDefault());
  el.addEventListener("wheel", (e) => { // パソコン：Ctrl（ピンチ）＋ホイールで拡大
    if (!e.ctrlKey) return;
    e.preventDefault();
    const r = el.getBoundingClientRect(), a = anchor(e.clientX - r.left, e.clientY - r.top);
    z = okZ(z * Math.exp(-e.deltaY / 200));
    layout(); restore(a); paint();
  }, { passive: false });
  el.addEventListener("scroll", () => {
    if (pen && !pen.touch && Math.abs(el.scrollTop - holdTop) > 1) el.scrollTop = holdTop;
    paintSoon();
    on.view();
  });

  /** 続けて2回たたいたら、幅いっぱいとページ全体を行き来する */
  let lastTap = null;
  function twice(e, a) {
    const b = lastTap;
    lastTap = e.pointerType === "touch" ? { x: a.x, y: a.y, t: Date.now() } : null;
    if (!b || !lastTap || lastTap.t - b.t > 350 || Math.hypot(b.x - a.x, b.y - a.y) > 30) return false;
    lastTap = null;
    const r = el.getBoundingClientRect();
    swapZoom(a.x - r.left, a.y - r.top);
    return true;
  }
  function swapZoom(cx, cy) {
    const a = anchor(cx, cy);
    z = Math.abs(z - 1) < 0.02 ? wholeZ() : 1;
    layout(); restore(a); paint();
  }

  function addPage(n, ratio) {
    const d = document.createElement("div"), g = { n, ratio, el: d };
    d.className = "pg";
    d.addEventListener("pointerdown", (e) => down(e, g));
    d.addEventListener("pointermove", move);
    d.addEventListener("pointerup", (e) => {
      const a = g.tap;
      g.tap = null;
      if (a && !pinch && Math.hypot(e.clientX - a.x, e.clientY - a.y) < 10 && Date.now() - a.t < 600 && !tryLink(g, a.x, a.y, 12) && !twice(e, a)) blankAt(g, a.x, a.y);
      up(e);
    });
    d.addEventListener("pointercancel", (e) => { g.tap = null; if (pen && pen.touch) pen.cancel = true; up(e); });
    d.addEventListener("click", (e) => { const f = e.target.closest(".rf");
      if (e.target.closest(".mt")) on.margin();
      if (f) { const q = f.getBoundingClientRect(); on.refs(f.dataset.d, { top: q.top, bottom: q.bottom }); }
    });
    inner.append(d);
    drawSide(g);
    pg.push(g);
  }
  /** 一覧から来たときの、その場所の印。{p, x0, y0, x1, y1}（横は幅、縦は高さに対する割合） */
  let spotEl = null;
  function drawSpot(b) {
    if (spotEl) { spotEl.remove(); spotEl = null; }
    const g = b && pg[b.p - 1];
    if (!g) return;
    spotEl = document.createElement("div");
    spotEl.className = "at";
    spotEl.style.cssText = `left:${b.x0 * 100}%;top:${b.y0 * 100}%;width:${(b.x1 - b.x0) * 100}%;height:${(b.y1 - b.y0) * 100}%`;
    g.el.append(spotEl);
  }
  /* 使っている所の数（右の余白）と、検索で見つかった所 */
  function drawRefs(m) {
    for (const g of pg) {
      g.el.querySelectorAll(".rf").forEach((q) => q.remove());
      let low = -1;
      for (const t of (m.get(g.n) || []).sort((a, b) => a.y - b.y)) {
        const b = document.createElement("button"), y = Math.max(t.y, low);
        b.className = "rf"; b.dataset.d = t.name; b.textContent = "←" + t.from.length;
        b.setAttribute("aria-label", "ここを使っている所 " + t.from.length + "か所");
        b.style.top = y * 100 + "%";
        low = y + 0.024;
        g.el.append(b);
      }
    }
  }
  function drawHits(list, now) {
    for (const g of pg) g.el.querySelectorAll(".hit").forEach((q) => q.remove());
    for (const h of list) {
      const g = pg[h.p - 1];
      if (g) for (const q of h.rects) {
        const d = document.createElement("div");
        d.className = "hit" + (h === now ? " now" : "");
        d.style.cssText = `left:${q.x0 * 100}%;top:${q.y0 * 100}%;width:${(q.x1 - q.x0) * 100}%;height:${(q.y1 - q.y0) * 100}%`;
        g.el.append(d);
      }
    }
  }
  /* 文字から推測した番号には、点線の下線を付ける */
  function drawGuess(m) {
    for (const g of pg) {
      g.links = null;
      g.el.querySelectorAll(".gs").forEach((q) => q.remove());
      for (const l of m.get(g.n) || []) {
        const d = document.createElement("div");
        d.className = "gs";
        d.style.cssText = `left:${l.x0 * 100}%;top:${l.y1 * 100}%;width:${(l.x1 - l.x0) * 100}%`;
        g.el.append(d);
      }
    }
    pg.forEach((g) => { if (g.pdf) loadLinks(g); });
  }
  if (typeof ResizeObserver !== "undefined") {
    let lastW = 0, lastH = 0;
    const sizeWatch = new ResizeObserver(() => { if (el.clientWidth !== lastW || (flat && el.clientHeight !== lastH)) { lastW = el.clientWidth; lastH = el.clientHeight; if (flip && flip.go) stopFlip(true); layout(true); } else paintSoon(); });
    sizeWatch.observe(el);
  }

  return {
    async open(doc) {
      this.close();
      const my = ++gen, ratios = [];
      for (let i = 1; i <= doc.numPages; i++) { const v = (await doc.getPage(i)).getViewport({ scale: 1 }); ratios.push(v.height / v.width); }
      if (my !== gen) return;
      pdf = doc;
      ratios.forEach((r, i) => addPage(i + 1, r));
      layout();
    },
    close() { stopFlip(); drawSpot(null); swipe = null; room = 0; gen++; pg.forEach(release); pg = []; inner.replaceChildren(); pdf = null; z = 1; cur = 1; pageW = 0; ink = new Map(); el.scrollTop = 0; },
    get ready() { return !!pdf; },
    get page() { return cur; },
    get pages() { return pg.length; },
    pdf: () => pdf,
    spot() { const a = anchor(); return { p: a.g.n, fx: a.fx, fy: a.fy, z }; },
    toSpot(s) { const g = pg[s.p - 1]; if (g) { if (s.z && s.z !== z) { z = okZ(s.z); layout(); } restore({ g, fx: s.fx, fy: s.fy, cx: el.clientWidth / 2, cy: el.clientHeight * 0.3 }); paint(); } },
    setSpot: drawSpot,
    /** 右の余白を出す・しまう。used：余白を使ったことのある論文か */
    setMargin(v, used) {
      tabs = !!used;
      if (v === side) { pg.forEach((g) => drawTab(g, ink.get(g.n) || [])); return; }
      const a = pdf && pageW ? anchor() : null, was = pageW, one = Math.abs(z - 1) < 0.02, all = a && Math.abs(z - wholeZ()) < 0.02;
      side = v;
      pg.forEach(drawSide);
      if (!a) return;
      z = one ? 1 : all ? wholeZ() : was / baseW(); // 拡大して読んでいるときは、字の大きさを変えない
      layout(); restore(a); paint();
      pg.forEach(drawInk);
    },
    get margin() { return side; },
    ratio: (p) => (pg[p - 1] ? pg[p - 1].ratio : 1.41),
    /** その場所が見えるように動かす。b は setSpot と同じ形 */
    reveal(b) {
      if (!this.go(b.p, Math.max(0.001, b.y0))) return;
      const l = leftOf() + b.x0 * pageW, r = leftOf() + b.x1 * pageW;
      if (l < el.scrollLeft + 8 || r > el.scrollLeft + el.clientWidth - 8) el.scrollLeft = Math.min(l - 24, (l + r) / 2 - el.clientWidth / 2);
    },
    setRefs: drawRefs,
    setHits: drawHits,
    setGuess: drawGuess,
    relayout: () => layout(true),
    /** 本文を縦に少しだけ動かす */
    nudge(d) { if (Math.abs(d) >= 1) { if (d > 0) this.setRoom(Math.max(0, Math.ceil(el.scrollTop + d + el.clientHeight - (inner.offsetHeight || parseFloat(inner.style.height)) + room))); el.scrollTop += d; paint(); } },
    /** 下に余白を足す（窓が開いているあいだだけ）。0で戻す */
    setRoom(n) { if (n === room || !pdf) return; const h = parseFloat(inner.style.height) - room; room = n; inner.style.height = h + room + "px"; },
    /** 上へ動かせる量 */
    get above() { return el.scrollTop; },
    get flat() { return flat; },
    /** 横に1ページずつ／縦に続けて */
    setFlat(v) { if (v === flat) return; const a = pdf && pageW ? anchor() : null; stopFlip(); swipe = null; if (a) cur = a.g.n; flat = v; layout(); if (a) { restore(a); on.page(cur); paint(); } else pan(); },
    /** 前・次のボタン */
    turn(dir) { if (flat) turn(dir); else this.go(cur + dir); },
    go(p, y = 0) {
      const g = pg[Math.min(pg.length, Math.max(1, p)) - 1];
      if (!g || !pageW) return false;
      stopFlip();
      if (flat && g.n !== cur) show(g.n);
      el.scrollTop = g.top + y * g.h - (y ? el.clientHeight * 0.28 : PAD);
      if (wideW() > el.clientWidth) el.scrollLeft = middleX();
      paint();
      return true;
    },
    /** 幅いっぱいでなければ幅いっぱいに、幅いっぱいならページ全体に */
    fit() { swapZoom(); },
    setTool(t) { tool = { ...tool, ...t }; pan(); },
    setInk(m, changed) {
      ink = m;
      if (pen && pen.erase) ink.set(pen.g.n, (ink.get(pen.g.n) || []).filter((s) => ![...pen.gone].some((q) => q.id === s.id)));
      for (const p of changed) if (pg[p - 1]) { if (pg[p - 1].pdf) drawInk(pg[p - 1]); else drawTab(pg[p - 1], ink.get(p) || []); }
    },
  };
}
