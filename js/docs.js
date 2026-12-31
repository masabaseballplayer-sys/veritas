// PDFを開くことと、描くこと。
"use strict";

const fromB64 = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
class LocalCMaps {
  async fetch({ name }) {
    const b = self.PDF_CMAPS && self.PDF_CMAPS[name];
    if (!b) throw new Error("文字の対応表がありません: " + name);
    return { cMapData: fromB64(b), compressionType: 1 };
  }
}
class LocalFonts {
  async fetch({ filename }) {
    const b = self.PDF_FONTS && self.PDF_FONTS[filename];
    if (!b) throw new Error("記号のフォントがありません: " + filename);
    return fromB64(b);
  }
}

/** bytes は写しを渡すので、呼んだ側の中身はそのまま残る */
function openPdf(bytes) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("lib/pdf.worker.min.js", document.baseURI).href;
  // isEvalSupported は必ず false（人からもらったPDFを開くため）
  return pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false, enableXfa: false, CMapReaderFactory: LocalCMaps, StandardFontDataFactory: LocalFonts, useWorkerFetch: false }).promise;
}

const MAX_CANVAS = 12e6; // iPadのcanvasの上限（約1600万画素）より小さくしておく

/** ページ全体、または box（0〜1の割合）で切り抜いた所を canvas に描く。描画の取り消しができるよう task を返す */
function renderPage(page, canvas, cssWidth, box, dpr) {
  const b = box || { x0: 0, y0: 0, x1: 1, y1: 1 };
  const base = page.getViewport({ scale: 1 });
  const wPt = base.width * (b.x1 - b.x0), hPt = base.height * (b.y1 - b.y0);
  let s = (cssWidth / wPt) * (dpr || Math.min(window.devicePixelRatio || 1, 3));
  s = Math.min(s, Math.sqrt(MAX_CANVAS / (wPt * hPt)));
  canvas.width = Math.max(1, Math.round(wPt * s));
  canvas.height = Math.max(1, Math.round(hPt * s));
  const viewport = page.getViewport({ scale: s, offsetX: -base.width * s * b.x0, offsetY: -base.height * s * b.y0 });
  return page.render({ canvasContext: canvas.getContext("2d", { alpha: false }), viewport, background: "#ffffff" });
}
