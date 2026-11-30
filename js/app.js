/* SP Screenshot Studio — main app (browser only).
   All image work happens locally in the browser. Nothing is uploaded,
   and screenshots are never written to localStorage. */
(function () {
  'use strict';
  var S = window.ScreenshotStudio;
  var $ = function (id) { return document.getElementById(id); };

  /* ---------- state ---------- */
  var state = {
    img: null, imgName: '', imgType: 'image/png',
    crop: null,                 // {x,y,w,h} in original-image coords
    annotations: [],
    undoStack: [], redoStack: [],
    tool: 'arrow', color: '#e4572e', width: 4, labelText: '',
    cropRatio: 0, cropDraft: null,   // draft in current-crop space
    frame: 'none', frameColor: '#1e2a28',
    bg: 'transparent', format: 'png', quality: 0.92, scale: 1,
    history: []                 // in-memory only: {name, dataUrl, time}
  };
  var drawing = null;           // {start, current, points}
  var lastMetrics = null, lastScale = 1;

  /* ---------- helpers ---------- */
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function notice(msg, ok) {
    var n = $('notice');
    n.textContent = msg;
    n.classList.toggle('ok', !!ok);
    n.hidden = false;
  }
  function clearNotice() { $('notice').hidden = true; }
  function fmtBytes(n) {
    if (n < 1024) { return n + ' B'; }
    if (n < 1024 * 1024) { return (n / 1024).toFixed(1) + ' KB'; }
    return (n / (1024 * 1024)).toFixed(2) + ' MB';
  }
  function snapshot() {
    state.undoStack.push(JSON.parse(JSON.stringify({ annotations: state.annotations, crop: state.crop })));
    if (state.undoStack.length > 50) { state.undoStack.shift(); }
    state.redoStack.length = 0;
    updateUndoButtons();
  }
  function restore(snap) {
    state.annotations = JSON.parse(JSON.stringify(snap.annotations));
    state.crop = JSON.parse(JSON.stringify(snap.crop));
    state.cropDraft = null;
  }
  function undo() {
    if (!state.undoStack.length) { return; }
    state.redoStack.push(JSON.parse(JSON.stringify({ annotations: state.annotations, crop: state.crop })));
    restore(state.undoStack.pop());
    updateUndoButtons(); render();
  }
  function redo() {
    if (!state.redoStack.length) { return; }
    state.undoStack.push(JSON.parse(JSON.stringify({ annotations: state.annotations, crop: state.crop })));
    restore(state.redoStack.pop());
    updateUndoButtons(); render();
  }
  function updateUndoButtons() {
    $('undoBtn').disabled = !state.undoStack.length;
    $('redoBtn').disabled = !state.redoStack.length;
  }

  /* ---------- settings (localStorage — settings only, never images) ---------- */
  var SETTINGS_KEY = 'sp-screenshot-settings-v1';
  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        color: state.color, width: state.width, frame: state.frame,
        frameColor: state.frameColor, bg: state.bg, format: state.format,
        quality: state.quality, scale: state.scale
      }));
    } catch (e) { /* storage unavailable — settings just won't persist */ }
  }
  function loadSettings() {
    try {
      var s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
      if (!s) { return; }
      if (s.color) { state.color = s.color; }
      if (s.width) { state.width = s.width; }
      if (s.frame) { state.frame = s.frame; }
      if (s.frameColor) { state.frameColor = s.frameColor; }
      if (s.bg) { state.bg = s.bg; }
      if (s.format) { state.format = s.format; }
      if (s.quality) { state.quality = s.quality; }
      if (s.scale) { state.scale = s.scale; }
    } catch (e) { /* ignore corrupt settings */ }
  }

  /* ---------- loading images ---------- */
  function loadImageDataUrl(dataUrl, name, type) {
    var img = new Image();
    img.onload = function () {
      state.img = img;
      state.imgName = name || 'screenshot.png';
      state.imgType = type || 'image/png';
      state.crop = { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
      state.annotations = [];
      state.undoStack.length = 0;
      state.redoStack.length = 0;
      state.cropDraft = null;
      updateUndoButtons();
      $('stageEmpty').hidden = true;
      $('stageCanvas').hidden = false;
      $('editorPanel').hidden = false;
      $('exportPanel').hidden = false;
      $('historyPanel').hidden = false;
      addHistory(dataUrl, state.imgName);
      updateMeta();
      render();
      clearNotice();
      toast('Image loaded — annotate, crop or frame it below.');
    };
    img.onerror = function () { notice('That file could not be read as an image. Try a JPEG, PNG or WebP file.'); };
    img.src = dataUrl;
  }
  function handleFiles(files) {
    if (!files || !files.length) { return; }
    var f = files[0];
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) {
      notice('Please choose a JPEG, PNG or WebP image. Other file types are not supported.');
      return;
    }
    if (f.size > 20 * 1024 * 1024) {
      notice('That file is over 20 MB. Please use a smaller screenshot.');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () { loadImageDataUrl(reader.result, f.name, f.type); };
    reader.onerror = function () { notice('The file could not be read. Please try again.'); };
    reader.readAsDataURL(f);
  }
  function loadDemo() {
    var c = document.createElement('canvas');
    c.width = 1200; c.height = 800;
    S.drawDemoScreenshot(c.getContext('2d'), 1200, 800);
    loadImageDataUrl(c.toDataURL('image/png'), 'demo-website.png', 'image/png');
    notice('Demo screenshot loaded — this picture was drawn by the tool as a demo, it is not a capture of a real website.', true);
  }

  /* ---------- history (in-memory only) ---------- */
  function addHistory(dataUrl, name) {
    state.history.unshift({ name: name, dataUrl: dataUrl, time: new Date() });
    if (state.history.length > 6) { state.history.length = 6; }
    renderHistory();
  }
  function renderHistory() {
    var list = $('historyList');
    list.innerHTML = '';
    if (!state.history.length) {
      list.innerHTML = '<p class="muted">No screenshots yet in this tab. Load one above, or try the demo.</p>';
      return;
    }
    state.history.forEach(function (item) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'history-item';
      b.title = 'Load ' + item.name;
      var im = document.createElement('img');
      im.src = item.dataUrl;
      im.alt = '';
      var sp = document.createElement('span');
      sp.textContent = item.name;
      b.appendChild(im); b.appendChild(sp);
      b.addEventListener('click', function () { loadImageDataUrl(item.dataUrl, item.name, 'image/png'); });
      list.appendChild(b);
    });
  }

  /* ---------- rendering ---------- */
  function bgColor() {
    return { transparent: null, white: '#ffffff', dark: '#1e2a28', paper: '#f7f4ec' }[state.bg] || null;
  }
  function render() {
    var canvas = $('stageCanvas');
    if (!state.img || !state.crop) { return; }
    var stage = $('stage');
    var maxW = Math.min(stage.clientWidth - 32, 1000);
    var maxH = 620;
    var full = S.frameMetrics(state.crop.w, state.crop.h, state.frame, 1);
    var scale = S.fitScale(full.canvasW, full.canvasH, maxW, maxH);
    var m = S.frameMetrics(state.crop.w, state.crop.h, state.frame, scale);
    lastMetrics = m; lastScale = scale;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(m.canvasW * dpr);
    canvas.height = Math.round(m.canvasH * dpr);
    canvas.style.width = m.canvasW + 'px';
    canvas.style.height = m.canvasH + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawScene(ctx, m, scale, false);
    updateMeta();
  }
  // Draw the whole scene: background, frame, cropped image, annotations, crop draft.
  function drawScene(ctx, m, scale, forExport) {
    var bg = bgColor();
    if (bg || (forExport && state.format === 'jpeg')) {
      ctx.fillStyle = bg || '#ffffff';
      ctx.fillRect(0, 0, m.canvasW, m.canvasH);
    }
    if (state.frame !== 'none') {
      S.drawFrame(ctx, m, state.frameColor, state.imgName);
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(m.imgX, m.imgY, m.imgW, m.imgH);
    ctx.clip();
    ctx.drawImage(state.img, state.crop.x, state.crop.y, state.crop.w, state.crop.h, m.imgX, m.imgY, m.imgW, m.imgH);
    ctx.translate(m.imgX, m.imgY);
    ctx.scale(scale, scale);
    ctx.translate(-state.crop.x, -state.crop.y);
    state.annotations.forEach(function (a) { S.drawAnnotation(ctx, a); });
    if (drawing && drawing.draft) { S.drawAnnotation(ctx, drawing.draft); }
    ctx.restore();
    if (state.cropDraft) { drawCropOverlay(ctx, m, scale); }
  }
  function drawCropOverlay(ctx, m, scale) {
    var d = state.cropDraft;
    ctx.save();
    ctx.fillStyle = 'rgba(20, 30, 28, 0.45)';
    ctx.fillRect(m.imgX, m.imgY, m.imgW, m.imgH);
    // Redraw the selected area of the image on top of the dim layer.
    ctx.drawImage(state.img,
      state.crop.x + d.x, state.crop.y + d.y, d.w, d.h,
      m.imgX + d.x * scale, m.imgY + d.y * scale, d.w * scale, d.h * scale);
    ctx.strokeStyle = '#e4572e';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(m.imgX + d.x * scale, m.imgY + d.y * scale, d.w * scale, d.h * scale);
    ctx.setLineDash([]);
    // Rule-of-thirds guides
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 1;
    for (var i = 1; i <= 2; i++) {
      ctx.beginPath(); ctx.moveTo(m.imgX + d.x * scale + d.w * scale * i / 3, m.imgY + d.y * scale);
      ctx.lineTo(m.imgX + d.x * scale + d.w * scale * i / 3, m.imgY + (d.y + d.h) * scale); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(m.imgX + d.x * scale, m.imgY + d.y * scale + d.h * scale * i / 3);
      ctx.lineTo(m.imgX + (d.x + d.w) * scale, m.imgY + d.y * scale + d.h * scale * i / 3); ctx.stroke();
    }
    ctx.restore();
  }
  function updateMeta() {
    if (!state.img || !state.crop) { return; }
    $('metaName').textContent = state.imgName;
    $('metaSize').textContent = state.img.naturalWidth + ' × ' + state.img.naturalHeight + ' px';
    $('metaCrop').textContent = state.crop.w + ' × ' + state.crop.h + ' px';
    $('metaAnn').textContent = String(state.annotations.length);
    $('metaFrame').textContent = S.FRAMES[state.frame].label;
  }

  /* ---------- pointer handling ---------- */
  function canvasPoint(e) {
    var canvas = $('stageCanvas');
    var rect = canvas.getBoundingClientRect();
    var m = lastMetrics;
    var kx = m.canvasW / rect.width;
    var ky = m.canvasH / rect.height;
    var dx = (e.clientX - rect.left) * kx;
    var dy = (e.clientY - rect.top) * ky;
    return {
      x: (dx - m.imgX) / lastScale + state.crop.x,
      y: (dy - m.imgY) / lastScale + state.crop.y
    };
  }
  function pointInImage(p) {
    return p.x >= state.crop.x && p.y >= state.crop.y &&
      p.x <= state.crop.x + state.crop.w && p.y <= state.crop.y + state.crop.h;
  }
  function onPointerDown(e) {
    if (!state.img) { return; }
    var p = canvasPoint(e);
    if (!pointInImage(p)) { return; }
    e.preventDefault();
    $('stageCanvas').setPointerCapture(e.pointerId);
    if (state.tool === 'text') {
      var text = state.labelText.trim();
      if (!text) { notice('Type a label in the “Label text” box first, then click where it should go.'); return; }
      snapshot();
      state.annotations.push({ type: 'text', x: Math.round(p.x), y: Math.round(p.y), text: text, color: state.color, fontSize: Math.max(18, Math.round(state.width * 7)) });
      render();
      return;
    }
    drawing = { start: p, current: p, points: state.tool === 'free' ? [p] : null, draft: null };
    if (state.tool === 'crop') {
      $('cropBar').classList.add('show');
    }
  }
  function onPointerMove(e) {
    if (!drawing) { return; }
    var p = canvasPoint(e);
    // Clamp to the image area.
    p.x = Math.max(state.crop.x, Math.min(state.crop.x + state.crop.w, p.x));
    p.y = Math.max(state.crop.y, Math.min(state.crop.y + state.crop.h, p.y));
    drawing.current = p;
    if (state.tool === 'free') {
      drawing.points.push(p);
      drawing.draft = { type: 'free', points: drawing.points.slice(), color: state.color, width: state.width };
    } else if (state.tool === 'crop') {
      var r = S.constrainDragToRatio(drawing.start, p, state.cropRatio);
      state.cropDraft = S.clampRect(
        { x: r.x - state.crop.x, y: r.y - state.crop.y, w: r.w, h: r.h },
        { w: state.crop.w, h: state.crop.h });
    } else {
      var base = { color: state.color, width: state.width, x: drawing.start.x, y: drawing.start.y, x2: p.x, y2: p.y };
      if (state.tool === 'arrow') { drawing.draft = Object.assign({ type: 'arrow' }, base); }
      if (state.tool === 'rect') { drawing.draft = Object.assign({ type: 'rect' }, base); }
      if (state.tool === 'circle') { drawing.draft = Object.assign({ type: 'circle' }, base); }
    }
    render();
  }
  function onPointerUp() {
    if (!drawing) { return; }
    if (state.tool === 'free') {
      if (drawing.points && drawing.points.length >= 2) {
        snapshot();
        state.annotations.push({ type: 'free', points: drawing.points, color: state.color, width: state.width });
      }
    } else if (state.tool === 'crop') {
      // cropDraft already set by the drag; keep it for Apply/Cancel.
      if (!state.cropDraft || state.cropDraft.w < 8 || state.cropDraft.h < 8) {
        state.cropDraft = null;
        $('cropBar').classList.remove('show');
      }
    } else if (drawing.draft) {
      var d = drawing.draft;
      var bigEnough = Math.abs(d.x2 - d.x) >= 6 || Math.abs(d.y2 - d.y) >= 6;
      if (bigEnough) {
        snapshot();
        state.annotations.push(d);
      }
    }
    drawing = null;
    render();
  }
  function applyCrop() {
    var d = state.cropDraft;
    if (!d) { return; }
    snapshot();
    var absolute = { x: state.crop.x + d.x, y: state.crop.y + d.y, w: d.w, h: d.h };
    state.annotations = S.transformAnnotationsAfterCrop(state.annotations, absolute);
    state.crop = absolute;
    state.cropDraft = null;
    $('cropBar').classList.remove('show');
    setTool('arrow');
    render();
    toast('Crop applied.');
  }
  function cancelCrop() {
    state.cropDraft = null;
    $('cropBar').classList.remove('show');
    render();
  }
  function setRatio(ratio) {
    state.cropRatio = ratio;
    document.querySelectorAll('.ratio-btn').forEach(function (b) {
      b.classList.toggle('active', Number(b.dataset.ratio) === ratio);
    });
    if (ratio && state.img) {
      var r = S.rectForRatio({ w: state.crop.w, h: state.crop.h }, ratio);
      state.cropDraft = r;
      $('cropBar').classList.add('show');
      setTool('crop');
      render();
    }
  }

  /* ---------- export ---------- */
  function buildExportCanvas() {
    var scale = state.scale;
    var m = S.frameMetrics(state.crop.w, state.crop.h, state.frame, scale);
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(m.canvasW));
    c.height = Math.max(1, Math.round(m.canvasH));
    drawScene(c.getContext('2d'), m, scale, true);
    return c;
  }
  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  function exportFileName() {
    var base = state.imgName.replace(/\.[^.]+$/, '') || 'screenshot';
    return base + '-edited.' + state.format;
  }
  function downloadExport() {
    if (!state.img) { return; }
    var c = buildExportCanvas();
    var mime = state.format === 'jpeg' ? 'image/jpeg' : 'image/png';
    c.toBlob(function (blob) {
      if (!blob) { notice('Export failed in this browser. Try PNG instead of JPEG.'); return; }
      downloadBlob(blob, exportFileName());
      addHistory(c.toDataURL('image/png'), exportFileName());
      toast('Downloaded ' + exportFileName() + ' (' + fmtBytes(blob.size) + ').');
    }, mime, state.quality);
  }
  function copyExport() {
    if (!state.img) { return; }
    if (!navigator.clipboard || !window.ClipboardItem) {
      notice('Copy to clipboard is not supported in this browser — use Download instead.');
      return;
    }
    var c = buildExportCanvas();
    c.toBlob(function (blob) {
      if (!blob) { notice('Copy failed in this browser. Try Download instead.'); return; }
      navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        .then(function () { toast('Image copied to clipboard.'); })
        .catch(function () { notice('Clipboard access was blocked. Use Download instead.'); });
    }, 'image/png');
  }

  /* ---------- tool selection ---------- */
  function setTool(tool) {
    state.tool = tool;
    document.querySelectorAll('[data-tool]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tool === tool);
    });
    var canvas = $('stageCanvas');
    canvas.classList.toggle('crop-mode', tool === 'crop');
    canvas.classList.toggle('annotate-mode', tool !== 'crop');
    if (tool !== 'crop') { state.cropDraft = null; $('cropBar').classList.remove('show'); render(); }
    $('labelField').style.display = tool === 'text' ? '' : 'none';
  }
  function setColor(color) {
    state.color = color;
    document.querySelectorAll('.swatch').forEach(function (b) {
      b.classList.toggle('active', b.dataset.color === color);
    });
    saveSettings();
  }

  /* ---------- wire up ---------- */
  function init() {
    loadSettings();
    // Tool buttons
    document.querySelectorAll('[data-tool]').forEach(function (b) {
      b.addEventListener('click', function () { setTool(b.dataset.tool); });
    });
    document.querySelectorAll('.swatch').forEach(function (b) {
      b.addEventListener('click', function () { setColor(b.dataset.color); });
    });
    $('widthRange').addEventListener('input', function () {
      state.width = Number($('widthRange').value);
      $('widthVal').textContent = state.width + ' px';
      saveSettings();
    });
    $('labelText').addEventListener('input', function () { state.labelText = $('labelText').value; });
    // Undo / redo / clear
    $('undoBtn').addEventListener('click', undo);
    $('redoBtn').addEventListener('click', redo);
    $('eraseLastBtn').addEventListener('click', function () {
      if (!state.annotations.length) { return; }
      snapshot();
      state.annotations.pop();
      render();
    });
    $('clearAnnBtn').addEventListener('click', function () {
      if (!state.annotations.length && !state.cropDraft) { return; }
      if (!window.confirm('Remove all annotations and reset the crop?')) { return; }
      snapshot();
      state.annotations = [];
      state.crop = { x: 0, y: 0, w: state.img.naturalWidth, h: state.img.naturalHeight };
      state.cropDraft = null;
      $('cropBar').classList.remove('show');
      render();
    });
    // Crop bar
    document.querySelectorAll('.ratio-btn').forEach(function (b) {
      b.addEventListener('click', function () { setRatio(Number(b.dataset.ratio)); });
    });
    $('applyCropBtn').addEventListener('click', applyCrop);
    $('cancelCropBtn').addEventListener('click', cancelCrop);
    // Frame + background
    $('frameSelect').addEventListener('change', function () { state.frame = $('frameSelect').value; saveSettings(); render(); });
    $('frameColor').addEventListener('change', function () { state.frameColor = $('frameColor').value; saveSettings(); render(); });
    $('bgSelect').addEventListener('change', function () { state.bg = $('bgSelect').value; saveSettings(); render(); });
    // Export controls
    $('formatSelect').addEventListener('change', function () {
      state.format = $('formatSelect').value;
      $('qualityField').style.display = state.format === 'jpeg' ? '' : 'none';
      saveSettings();
    });
    $('qualityRange').addEventListener('input', function () {
      state.quality = Number($('qualityRange').value) / 100;
      $('qualityVal').textContent = $('qualityRange').value + '%';
      saveSettings();
    });
    $('scaleSelect').addEventListener('change', function () { state.scale = Number($('scaleSelect').value); saveSettings(); });
    $('downloadBtn').addEventListener('click', downloadExport);
    $('copyBtn').addEventListener('click', copyExport);
    // Upload: picker, dropzone, paste
    $('fileInput').addEventListener('change', function () { handleFiles($('fileInput').files); $('fileInput').value = ''; });
    var dz = $('dropzone');
    dz.addEventListener('click', function () { $('fileInput').click(); });
    dz.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('fileInput').click(); } });
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('drag'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('drag'); });
    });
    dz.addEventListener('drop', function (e) { handleFiles(e.dataTransfer.files); });
    $('stage').addEventListener('dragover', function (e) { e.preventDefault(); });
    $('stage').addEventListener('drop', function (e) { e.preventDefault(); handleFiles(e.dataTransfer.files); });
    document.addEventListener('paste', function (e) {
      var items = (e.clipboardData || window.clipboardData || {}).items || [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var file = items[i].getAsFile();
          if (file) { handleFiles([file]); }
          return;
        }
      }
    });
    $('demoBtn').addEventListener('click', loadDemo);
    $('resetBtn').addEventListener('click', function () {
      if (!state.img) { return; }
      if (!window.confirm('Start over with this image? Annotations and crop will be removed.')) { return; }
      snapshot();
      state.annotations = [];
      state.crop = { x: 0, y: 0, w: state.img.naturalWidth, h: state.img.naturalHeight };
      state.cropDraft = null;
      $('cropBar').classList.remove('show');
      render();
    });
    // Keyboard shortcuts
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); redo(); }
      else if (e.key === 'Escape' && state.cropDraft) { cancelCrop(); }
    });
    window.addEventListener('resize', function () { if (state.img) { render(); } });
    // Apply saved settings to controls
    setColor(state.color);
    $('widthRange').value = state.width;
    $('widthVal').textContent = state.width + ' px';
    $('frameSelect').value = state.frame;
    $('frameColor').value = state.frameColor;
    $('bgSelect').value = state.bg;
    $('formatSelect').value = state.format;
    $('qualityRange').value = Math.round(state.quality * 100);
    $('qualityVal').textContent = Math.round(state.quality * 100) + '%';
    $('qualityField').style.display = state.format === 'jpeg' ? '' : 'none';
    $('scaleSelect').value = String(state.scale);
    setTool('arrow');
    renderHistory();
    updateUndoButtons();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else { init(); }
})();
