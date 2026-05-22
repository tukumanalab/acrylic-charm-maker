import { removeBackground } from 'https://esm.sh/@imgly/background-removal@1.4.5';
import { jsPDF } from 'https://esm.sh/jspdf@2.5.1';

const $id = id => document.getElementById(id);

const app = (() => {
  const ui = {
    dropZone:      $id('dropZone'),
    fileInput:     $id('fileInput'),
    progressWrap:  $id('progressWrap'),
    progressBar:   $id('progressBar'),
    progressLabel: $id('progressLabel'),
    previews:      $id('previews'),
    originalImg:   $id('originalImg'),
    resultImg:     $id('resultImg'),
    downloadPdf:   $id('downloadPdf'),
    downloadSvg:   $id('downloadSvg'),
    pngSpacer:     $id('pngSpacer'),
    origSpacer:    $id('origSpacer'),
    svgWrap:       $id('svgWrap'),
    resetBtn:      $id('resetBtn'),
    errorMsg:      $id('errorMsg'),
    smoothControl: $id('smoothControl'),
    smoothSlider:  $id('smoothSlider'),
    smoothVal:     $id('smoothVal'),
  };

  const state = {
    resultDataUrl: null,
    svgLayout: null,
    keychain: null,
    currentSmooth: parseInt(ui.smoothSlider.value, 10),
    lastTabPos: null,
    cachedDataUrl: null,
    cachedImg: null,
    cachedW: 0,
    cachedH: 0,
    rebuildTimer: null,
  };

  let svgDownloadUrl = null;

  const init = () => {
    bindFileSelection();
    bindSlider();
    bindDownloads();
    bindSvgInteraction();
    bindReset();
  };

  function bindSlider() {
    ui.smoothSlider.addEventListener('input', () => {
      state.currentSmooth = parseInt(ui.smoothSlider.value, 10);
      ui.smoothVal.textContent = state.currentSmooth;
      clearTimeout(state.rebuildTimer);
      state.rebuildTimer = setTimeout(() => rebuildBody(), 80);
    });
  }

  function bindDownloads() {
    ui.downloadPdf.addEventListener('click', async () => {
      if (!state.resultDataUrl || !state.keychain) return;
      const { imgW, imgH, TAB_SPACE, MARGIN, vbW, vbH } = state.keychain;

      // SVG の viewBox と同じ座標系で PDF を生成（1/4 スケール、1px=0.75pt）
      const K      = (72 / 96) / 4;
      const pgW_pt = Math.round(vbW * K);
      const pgH_pt = Math.round(vbH * K);
      const imgX_pt = Math.round(MARGIN    * K);
      const imgY_pt = Math.round(TAB_SPACE * K);
      const imgW_pt = Math.round(imgW      * K);
      const imgH_pt = Math.round(imgH      * K);

      const canvas = new OffscreenCanvas(imgW_pt, imgH_pt);
      canvas.getContext('2d').drawImage(state.cachedImg, 0, 0, imgW_pt, imgH_pt);
      const scaledUrl = await blobToDataUrl(await canvas.convertToBlob({ type: 'image/png' }));

      const orientation = pgW_pt >= pgH_pt ? 'landscape' : 'portrait';
      const doc = new jsPDF({ unit: 'pt', format: [pgW_pt, pgH_pt], orientation });
      doc.addImage(scaledUrl, 'PNG', imgX_pt, imgY_pt, imgW_pt, imgH_pt);
      doc.save('keychain.pdf');
    });
  }

  function bindSvgInteraction() {
    ui.svgWrap.addEventListener('click', event => {
      if (!state.keychain) return;
      const svgEl = ui.svgWrap.querySelector('svg');
      if (!svgEl) return;
      const rect = svgEl.getBoundingClientRect();
      const { vbW } = state.keychain;
      const vbX = (event.clientX - rect.left) * vbW / rect.width;
      const vbY = (event.clientY - rect.top)  * vbW / rect.width;

      state.lastTabPos = { vbX, vbY };
      const { svg, svgDownload } = buildTabSVG(vbX, vbY, state.keychain);
      updateSvgWrap(svg, '✓ クリックで位置を変更できます');
      enableSvgDownload(svgDownload);
    });
  }

  function bindFileSelection() {
    ui.dropZone.addEventListener('dragover', e => {
      e.preventDefault();
      ui.dropZone.classList.add('dragover');
    });
    ui.dropZone.addEventListener('dragleave', () => ui.dropZone.classList.remove('dragover'));
    ui.dropZone.addEventListener('drop', e => {
      e.preventDefault();
      ui.dropZone.classList.remove('dragover');
      if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
    });
    ui.fileInput.addEventListener('change', () => {
      if (ui.fileInput.files[0]) handleFile(ui.fileInput.files[0]);
    });
  }

  function bindReset() {
    ui.resetBtn.addEventListener('click', reset);
  }

  async function handleFile(file) {
    if (!file.type.startsWith('image/')) {
      showError('画像ファイルを選択してください。');
      return;
    }

    ui.originalImg.src = URL.createObjectURL(file);
    ui.dropZone.style.display = 'none';
    ui.progressWrap.classList.add('visible');
    ui.errorMsg.classList.remove('visible');
    setProgress(0, '画像を確認中...');

    try {
      const alreadyTransparent = await hasTransparency(file);
      let blob;
      if (alreadyTransparent) {
        setProgress(80, '背景透過済みの画像を検出 — 枠線を生成中...');
        blob = file;
      } else {
        setProgress(0, 'モデルを読み込み中...');
        blob = await removeBackground(file, {
          progress: (key, cur, total) => {
            const p = total > 0 ? Math.round(cur / total * 100) : 0;
            if (key.includes('fetch') || key.includes('load')) {
              setProgress(p * 0.6, `モデルを読み込み中... ${p}%`);
            } else {
              setProgress(60 + p * 0.35, `背景を除去中... ${p}%`);
            }
          },
          output: { format: 'image/png', quality: 1 },
        });
      }

      setProgress(96, 'SVG を生成中...');

      const dataUrl = await blobToDataUrl(blob);
      const { w, h } = await getImageSize(dataUrl);

      const dispImg = await loadImage(dataUrl);
      state.cachedImg = dispImg;
      const dispCanvas = new OffscreenCanvas(Math.round(w / 3), Math.round(h / 3));
      dispCanvas.getContext('2d').drawImage(dispImg, 0, 0, dispCanvas.width, dispCanvas.height);
      const dispBlob = await dispCanvas.convertToBlob({ type: 'image/png' });
      ui.resultImg.src = URL.createObjectURL(dispBlob);
      state.resultDataUrl = dataUrl;

      state.cachedDataUrl = dataUrl;
      state.cachedW = w;
      state.cachedH = h;
      state.lastTabPos = null;

      await rebuildBody();

      setProgress(100, '完了！');
      ui.progressWrap.classList.remove('visible');
      ui.previews.classList.add('visible');
      ui.smoothControl.style.display = 'block';
      ui.resetBtn.style.display = 'block';
    } catch (err) {
      console.error(err);
      showError('処理中にエラーが発生しました。別の画像をお試しください。');
      ui.dropZone.style.display = '';
      ui.progressWrap.classList.remove('visible');
    }
  }

  async function rebuildBody() {
    if (!state.cachedDataUrl) return;
    const { previewSVG, tabSpaceH, keychain } = await buildBodySVG(state.cachedDataUrl, state.cachedW, state.cachedH);
    state.keychain = keychain;
    state.svgLayout = { imgW: state.cachedW, imgH: state.cachedH, tabSpaceH };

    const spacerPct = `${(tabSpaceH / (state.cachedW + 2 * keychain.MARGIN)) * 100}%`;
    ui.pngSpacer.style.paddingTop = spacerPct;
    ui.origSpacer.style.paddingTop = spacerPct;

    if (state.lastTabPos) {
      const { svg, svgDownload } = buildTabSVG(state.lastTabPos.vbX, state.lastTabPos.vbY, keychain);
      updateSvgWrap(svg, '✓ クリックで位置を変更できます');
      enableSvgDownload(svgDownload);
    } else {
      ui.svgWrap.classList.add('clickable');
      updateSvgWrap(previewSVG, 'クリックしてキーリング穴の位置を指定してください');
      disableSvgDownload();
    }
  }

  function reset() {
    ui.previews.classList.remove('visible');
    ui.progressWrap.classList.remove('visible');
    ui.errorMsg.classList.remove('visible');
    ui.resetBtn.style.display = 'none';
    ui.dropZone.style.display = '';
    ui.fileInput.value = '';
    ui.progressBar.style.width = '0%';
    ui.svgWrap.innerHTML = '';
    ui.svgWrap.classList.remove('clickable');
    ui.pngSpacer.style.paddingTop = '0';
    ui.origSpacer.style.paddingTop = '0';
    state.resultDataUrl = null;
    state.svgLayout = null;
    state.keychain = null;
    state.lastTabPos = null;
    state.cachedDataUrl = null;
    state.cachedImg = null;
    clearTimeout(state.rebuildTimer);
    state.rebuildTimer = null;
    disableSvgDownload();
    ui.smoothControl.style.display = 'none';
    state.currentSmooth = 12;
    ui.smoothSlider.value = '12';
    ui.smoothVal.textContent = '12';
  }

  function updateSvgWrap(svgMarkup, promptText) {
    ui.svgWrap.innerHTML = svgMarkup;
    if (promptText) {
      const p = document.createElement('div');
      p.className = 'tab-prompt';
      p.textContent = promptText;
      ui.svgWrap.appendChild(p);
    }
  }

  function enableSvgDownload(svgText) {
    if (svgDownloadUrl) URL.revokeObjectURL(svgDownloadUrl);
    svgDownloadUrl = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
    ui.downloadSvg.href = svgDownloadUrl;
    ui.downloadSvg.style.opacity = '';
    ui.downloadSvg.style.pointerEvents = '';
  }

  function disableSvgDownload() {
    if (svgDownloadUrl) {
      URL.revokeObjectURL(svgDownloadUrl);
      svgDownloadUrl = null;
    }
    ui.downloadSvg.removeAttribute('href');
    ui.downloadSvg.style.opacity = '0.4';
    ui.downloadSvg.style.pointerEvents = 'none';
  }

  /**
   * 画像に透過ピクセルが含まれるか判定する。
   * 縮小版で高速チェック（全ピクセルの 1% 以上が alpha < 128 なら透過済みと判断）。
   */
  async function hasTransparency(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImage(url);
      const W = Math.min(img.naturalWidth,  300);
      const H = Math.min(img.naturalHeight, 300);
      const cv = new OffscreenCanvas(W, H);
      cv.getContext('2d').drawImage(img, 0, 0, W, H);
      const { data } = cv.getContext('2d').getImageData(0, 0, W, H);
      let transparent = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] < 128) transparent++;
      return transparent / (W * H) > 0.01;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // ═══════════════════════════════════════════════════════════════
  //  Keychain SVG builders
  // ═══════════════════════════════════════════════════════════════

  async function buildBodySVG(dataUrl, imgW, imgH) {
    const TRACE_MAX    = 500;
    const SMOOTH_PX    = state.currentSmooth;
    const MARGIN       = SMOOTH_PX + 50;
    const ALPHA_THRESH = 30;
    const LAPLACIAN_N  = 30;
    const RDP_EPS      = 6.0;
    const R_TAB        = 36;
    const R_HOLE       = 14;
    const NECK_W       = 8;
    const TAB_SPACE    = R_TAB + 60;

    const scale  = Math.min(1, TRACE_MAX / Math.max(imgW, imgH));
    const tw     = Math.round(imgW * scale);
    const th     = Math.round(imgH * scale);
    const sp     = Math.max(2, Math.round(SMOOTH_PX * scale));
    const rtab_t = Math.max(3, Math.round(R_TAB * scale));
    const BORDER = sp + rtab_t + 6;
    const pw     = tw + 2 * BORDER;
    const ph     = th + 2 * BORDER;

    const img = state.cachedImg || await loadImage(dataUrl);
    const cv  = new OffscreenCanvas(tw, th);
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, tw, th);
    const { data } = ctx.getImageData(0, 0, tw, th);

    const raw = new Uint8Array(tw * th);
    for (let i = 0; i < tw * th; i++) raw[i] = data[i * 4 + 3] > ALPHA_THRESH ? 1 : 0;

    const padded = new Uint8Array(pw * ph);
    for (let y = 0; y < th; y++)
      for (let x = 0; x < tw; x++)
        padded[(y + BORDER) * pw + (x + BORDER)] = raw[y * tw + x];

    const erodeR   = Math.max(2, Math.round(4 * scale));
    const bodyMask = erodeBox(dilateBox(padded, pw, ph, sp + erodeR), pw, ph, erodeR);

    const neckW_t = Math.max(2, Math.round(NECK_W * scale));
    const keychain = {
      bodyMask, pw, ph, scale, BORDER, rtab_t, neckW_t,
      R_TAB, R_HOLE, LAPLACIAN_N, RDP_EPS,
      dataUrl, imgW, imgH, TAB_SPACE, MARGIN,
      vbW: imgW + 2 * MARGIN, vbH: imgH + TAB_SPACE + MARGIN,
    };

    const segments = marchingSquares(bodyMask, pw, ph);
    const paths    = stitchSegments(segments);
    const contour  = paths.reduce((a, b) => b.length > a.length ? b : a, []);

    const imgY   = TAB_SPACE;
    const svgPts = contour.map(([px, py]) => [
      (px - BORDER) / scale + MARGIN,
      (py - BORDER) / scale + imgY,
    ]);

    const smoothed   = laplacianSmooth(svgPts, LAPLACIAN_N);
    const simplified = rdp(smoothed, RDP_EPS);
    const d          = toSVGPath(simplified);

    const vbW  = imgW + 2 * MARGIN;
    const vbH  = imgH + TAB_SPACE + MARGIN;
    const svgW = Math.round(vbW / 4);
    const svgH = Math.round(vbH / 4);
    const CUT  = '#FF0000';

    const previewSVG = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
width="${svgW}" height="${svgH}" viewBox="0 0 ${vbW} ${vbH}">
<defs>
  <pattern id="ck" width="10" height="10" patternUnits="userSpaceOnUse">
    <rect width="10" height="10" fill="#fff"/>
    <rect width="5" height="5" fill="#ddd"/>
    <rect x="5" y="5" width="5" height="5" fill="#ddd"/>
  </pattern>
  <clipPath id="cc"><path d="${d}"/></clipPath>
</defs>
<rect width="${vbW}" height="${vbH}" fill="url(#ck)"/>
<image x="${MARGIN}" y="${imgY}" width="${imgW}" height="${imgH}"
  href="${dataUrl}" clip-path="url(#cc)" preserveAspectRatio="none"/>
<path d="${d}" fill="none" stroke="${CUT}" stroke-width="1.5"/>
</svg>`;

    return { previewSVG, tabSpaceH: TAB_SPACE, keychain };
  }

  function buildTabSVG(vbX, vbY, keychain) {
    const { bodyMask, pw, ph, scale, BORDER, rtab_t, neckW_t,
            R_TAB, R_HOLE, LAPLACIAN_N, RDP_EPS,
            dataUrl, imgW, imgH, TAB_SPACE, MARGIN } = keychain;

    const holeOffsetPx = R_HOLE - 4;
    const tabCX_p = Math.max(rtab_t, Math.min(pw - 1 - rtab_t,
                      Math.round((vbX - MARGIN) * scale) + BORDER));
    const tabCY_p = Math.max(rtab_t, Math.min(ph - BORDER - 1,
                      Math.round((vbY + holeOffsetPx - TAB_SPACE) * scale) + BORDER));

    const tabCX_svg = (tabCX_p - BORDER) / scale + MARGIN;
    const tabCY_svg = (tabCY_p - BORDER) / scale + TAB_SPACE;
    const holeCY_svg = tabCY_svg - holeOffsetPx;

    const maskCopy = bodyMask.slice();

    const r2 = rtab_t * rtab_t;
    for (let y = Math.max(0, tabCY_p - rtab_t); y <= tabCY_p; y++)
      for (let x = Math.max(0, tabCX_p - rtab_t); x <= Math.min(pw - 1, tabCX_p + rtab_t); x++)
        if ((x - tabCX_p) ** 2 + (y - tabCY_p) ** 2 <= r2) maskCopy[y * pw + x] = 1;

    const maxStripY = ph - BORDER - 1;
    for (const cx of [tabCX_p - rtab_t, tabCX_p + rtab_t]) {
      for (let x = Math.max(0, cx - neckW_t); x <= Math.min(pw - 1, cx + neckW_t); x++) {
        for (let y = tabCY_p; y <= maxStripY; y++) {
          maskCopy[y * pw + x] = 1;
          if (y + 1 <= maxStripY && bodyMask[(y + 1) * pw + x]) break;
        }
      }
    }

    const segments = marchingSquares(maskCopy, pw, ph);
    const paths    = stitchSegments(segments);
    const contour  = paths.reduce((a, b) => b.length > a.length ? b : a, []);

    const imgY   = TAB_SPACE;
    const svgPts = contour.map(([px, py]) => [
      (px - BORDER) / scale + MARGIN,
      (py - BORDER) / scale + imgY,
    ]);

    const smoothed   = laplacianSmooth(svgPts, LAPLACIAN_N);
    const simplified = rdp(smoothed, RDP_EPS);

    const snapped = simplified.map(([x, y]) => {
      const dx = x - tabCX_svg, dy = y - tabCY_svg;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (y < tabCY_svg && Math.abs(dist - R_TAB) < R_TAB * 0.5) {
        const angle = Math.atan2(dy, dx);
        return [tabCX_svg + R_TAB * Math.cos(angle), tabCY_svg + R_TAB * Math.sin(angle)];
      }
      return [x, y];
    });

    const vbW  = imgW + 2 * MARGIN;
    const vbH  = imgH + TAB_SPACE + MARGIN;
    const svgW = Math.round(vbW / 4);
    const svgH = Math.round(vbH / 4);
    const CUT  = '#FF0000';
    const d    = toSVGPath(snapped);
    const cx_  = Math.round(tabCX_svg);
    const cy_  = Math.round(holeCY_svg);

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
width="${svgW}" height="${svgH}" viewBox="0 0 ${vbW} ${vbH}">
<defs>
  <pattern id="ck" width="10" height="10" patternUnits="userSpaceOnUse">
    <rect width="10" height="10" fill="#fff"/>
    <rect width="5" height="5" fill="#ddd"/>
    <rect x="5" y="5" width="5" height="5" fill="#ddd"/>
  </pattern>
  <clipPath id="cc"><path d="${d}"/></clipPath>
</defs>
<rect width="${vbW}" height="${vbH}" fill="url(#ck)"/>
<image x="${MARGIN}" y="${imgY}" width="${imgW}" height="${imgH}"
  href="${dataUrl}" clip-path="url(#cc)" preserveAspectRatio="none"/>
<path d="${d}" fill="none" stroke="${CUT}" stroke-width="1.5"/>
<circle cx="${cx_}" cy="${cy_}" r="${R_HOLE}" fill="white" stroke="${CUT}" stroke-width="1.5"/>
</svg>`;

    const svgMmW = (svgW * 25.4 / 96).toFixed(2);
    const svgMmH = (svgH * 25.4 / 96).toFixed(2);
    const svgDownload = `<svg xmlns="http://www.w3.org/2000/svg"
width="${svgMmW}mm" height="${svgMmH}mm" viewBox="0 0 ${vbW} ${vbH}">
<path d="${d}" fill="none" stroke="${CUT}" stroke-width="1.5"/>
<circle cx="${cx_}" cy="${cy_}" r="${R_HOLE}" fill="none" stroke="${CUT}" stroke-width="1.5"/>
</svg>`;

    return { svg, svgDownload };
  }

  function laplacianSmooth(pts, iters) {
    const n = pts.length;
    let p = pts.slice();
    for (let it = 0; it < iters; it++) {
      p = p.map((_, i) => {
        const a = p[(i - 1 + n) % n];
        const b = p[i];
        const c = p[(i + 1) % n];
        return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3];
      });
    }
    return p;
  }

  function dilateBox(alpha, w, h, r) {
    const tmp = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const sum = new Int32Array(w + 1);
      for (let x = 0; x < w; x++) sum[x + 1] = sum[x] + alpha[y * w + x];
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        tmp[y * w + x] = sum[x1] - sum[x0] > 0 ? 1 : 0;
      }
    }
    const out = new Uint8Array(w * h);
    for (let x = 0; x < w; x++) {
      const sum = new Int32Array(h + 1);
      for (let y = 0; y < h; y++) sum[y + 1] = sum[y] + tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
        out[y * w + x] = sum[y1] - sum[y0] > 0 ? 1 : 0;
      }
    }
    return out;
  }

  function erodeBox(alpha, w, h, r) {
    const tmp = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const sum = new Int32Array(w + 1);
      for (let x = 0; x < w; x++) sum[x + 1] = sum[x] + alpha[y * w + x];
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        tmp[y * w + x] = (sum[x1] - sum[x0]) === (x1 - x0) ? 1 : 0;
      }
    }
    const out = new Uint8Array(w * h);
    for (let x = 0; x < w; x++) {
      const sum = new Int32Array(h + 1);
      for (let y = 0; y < h; y++) sum[y + 1] = sum[y] + tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
        out[y * w + x] = (sum[y1] - sum[y0]) === (y1 - y0) ? 1 : 0;
      }
    }
    return out;
  }

  function marchingSquares(grid, w, h) {
    const segs = [];
    for (let y = 0; y < h - 1; y++) {
      for (let x = 0; x < w - 1; x++) {
        const tl = grid[y * w + x],        tr = grid[y * w + x + 1];
        const bl = grid[(y+1) * w + x],    br = grid[(y+1) * w + x + 1];
        const c = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);

        const T = [x + .5, y],     R = [x + 1, y + .5];
        const B = [x + .5, y + 1], L = [x,     y + .5];

        switch (c) {
          case  1: segs.push([B, L]); break;
          case  2: segs.push([R, B]); break;
          case  3: segs.push([L, R]); break;
          case  4: segs.push([T, R]); break;
          case  5: segs.push([T, R], [L, B]); break;
          case  6: segs.push([T, B]); break;
          case  7: segs.push([T, L]); break;
          case  8: segs.push([L, T]); break;
          case  9: segs.push([B, T]); break;
          case 10: segs.push([L, T], [R, B]); break;
          case 11: segs.push([T, R]); break;
          case 12: segs.push([L, R]); break;
          case 13: segs.push([B, R]); break;
          case 14: segs.push([L, B]); break;
        }
      }
    }
    return segs;
  }

  function stitchSegments(segs) {
    if (!segs.length) return [];
    const key = ([x, y]) => `${x * 2},${y * 2}`;

    const endMap = new Map();
    segs.forEach(([a, b], i) => {
      for (const k of [key(a), key(b)]) {
        if (!endMap.has(k)) endMap.set(k, []);
        endMap.get(k).push(i);
      }
    });

    const used = new Uint8Array(segs.length);
    const paths = [];

    for (let si = 0; si < segs.length; si++) {
      if (used[si]) continue;
      used[si] = 1;
      const path = [segs[si][0], segs[si][1]];

      for (let ext = true; ext;) {
        ext = false;
        const k = key(path[path.length - 1]);
        for (const ni of (endMap.get(k) || [])) {
          if (used[ni]) continue;
          used[ni] = 1;
          path.push(key(segs[ni][0]) === k ? segs[ni][1] : segs[ni][0]);
          ext = true; break;
        }
      }

      for (let ext = true; ext;) {
        ext = false;
        const k = key(path[0]);
        for (const ni of (endMap.get(k) || [])) {
          if (used[ni]) continue;
          used[ni] = 1;
          path.unshift(key(segs[ni][0]) === k ? segs[ni][1] : segs[ni][0]);
          ext = true; break;
        }
      }

      if (path.length >= 3) paths.push(path);
    }
    return paths;
  }

  function rdp(pts, eps) {
    if (pts.length <= 2) return pts;
    const [x1, y1] = pts[0], [x2, y2] = pts[pts.length - 1];
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
    let maxD = 0, maxI = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const [px, py] = pts[i];
      const d = len === 0
        ? Math.hypot(px - x1, py - y1)
        : Math.abs(dy * (px - x1) - dx * (py - y1)) / len;
      if (d > maxD) { maxD = d; maxI = i; }
    }
    if (maxD > eps) {
      const L = rdp(pts.slice(0, maxI + 1), eps);
      const R = rdp(pts.slice(maxI), eps);
      return [...L.slice(0, -1), ...R];
    }
    return [pts[0], pts[pts.length - 1]];
  }

  function toSVGPath(pts) {
    if (pts.length < 2) return '';
    const f = n => Math.round(n * 10) / 10;
    const n = pts.length;
    const p = i => pts[((i % n) + n) % n];

    let d = `M${f(p(0)[0])},${f(p(0)[1])}`;
    for (let i = 0; i < n; i++) {
      const [x0, y0] = p(i - 1);
      const [x1, y1] = p(i);
      const [x2, y2] = p(i + 1);
      const [x3, y3] = p(i + 2);

      let cp1x = x1 + (x2 - x0) / 6;
      let cp1y = y1 + (y2 - y0) / 6;
      let cp2x = x2 - (x3 - x1) / 6;
      let cp2y = y2 - (y3 - y1) / 6;

      const maxArm = Math.hypot(x2 - x1, y2 - y1) * 0.4;
      const arm1 = Math.hypot(cp1x - x1, cp1y - y1);
      if (arm1 > maxArm) {
        cp1x = x1 + (cp1x - x1) / arm1 * maxArm;
        cp1y = y1 + (cp1y - y1) / arm1 * maxArm;
      }
      const arm2 = Math.hypot(cp2x - x2, cp2y - y2);
      if (arm2 > maxArm) {
        cp2x = x2 + (cp2x - x2) / arm2 * maxArm;
        cp2y = y2 + (cp2y - y2) / arm2 * maxArm;
      }

      d += ` C${f(cp1x)},${f(cp1y)} ${f(cp2x)},${f(cp2y)} ${f(x2)},${f(y2)}`;
    }
    return d + ' Z';
  }

  const loadImage = src => new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });

  const blobToDataUrl = blob => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });

  const getImageSize = src => new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = rej;
    img.src = src;
  });

  const setProgress = (p, l) => {
    ui.progressBar.style.width = p + '%';
    ui.progressLabel.textContent = l;
  };

  const showError = msg => {
    ui.errorMsg.textContent = msg;
    ui.errorMsg.classList.add('visible');
  };

  return { init };
})();

app.init();

