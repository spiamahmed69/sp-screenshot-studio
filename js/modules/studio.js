/* SP Screenshot Studio — pure logic + canvas drawing helpers.
   No DOM access here, so this file can be tested in Node.
   UMD-style: window.ScreenshotStudio in the browser, module.exports in Node. */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  else { root.ScreenshotStudio = api; }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- rectangle maths (all in image coordinates) ---------- */

  // Normalise a drag from (x1,y1) to (x2,y2) into {x, y, w, h} with w,h >= 0.
  function normalizeRect(x1, y1, x2, y2) {
    return {
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      w: Math.abs(x2 - x1),
      h: Math.abs(y2 - y1)
    };
  }

  // Clamp a rect so it stays inside bounds {w, h}. Returns a new rect.
  function clampRect(rect, bounds) {
    var x = Math.max(0, Math.min(rect.x, bounds.w));
    var y = Math.max(0, Math.min(rect.y, bounds.h));
    var w = Math.max(0, Math.min(rect.w, bounds.w - x));
    var h = Math.max(0, Math.min(rect.h, bounds.h - y));
    return { x: x, y: y, w: w, h: h };
  }

  // Intersection of two rects, or null when they do not overlap.
  function intersectRect(a, b) {
    var x = Math.max(a.x, b.x);
    var y = Math.max(a.y, b.y);
    var w = Math.min(a.x + a.w, b.x + b.w) - x;
    var h = Math.min(a.y + a.h, b.y + b.h) - y;
    if (w <= 0 || h <= 0) { return null; }
    return { x: x, y: y, w: w, h: h };
  }

  // Largest rect with the given aspect ratio (w/h) centred inside bounds.
  // ratio === 0 (or null) means "free" — the whole bounds.
  function rectForRatio(bounds, ratio) {
    if (!ratio) { return { x: 0, y: 0, w: bounds.w, h: bounds.h }; }
    var w = bounds.w;
    var h = w / ratio;
    if (h > bounds.h) {
      h = bounds.h;
      w = h * ratio;
    }
    return { x: Math.round((bounds.w - w) / 2), y: Math.round((bounds.h - h) / 2), w: Math.round(w), h: Math.round(h) };
  }

  // Constrain a drag rect to an aspect ratio, keeping the drag start fixed
  // and growing towards the drag end. ratio === 0 means free.
  function constrainDragToRatio(start, end, ratio) {
    if (!ratio) { return normalizeRect(start.x, start.y, end.x, end.y); }
    var dx = end.x - start.x;
    var dy = end.y - start.y;
    var w = Math.abs(dx);
    var h = w / ratio;
    if (Math.abs(dy) < h) {
      h = Math.abs(dy);
      w = h * ratio;
    }
    var rect = {
      x: dx >= 0 ? start.x : start.x - w,
      y: dy >= 0 ? start.y : start.y - h,
      w: w,
      h: h
    };
    return rect;
  }

  // Scale that fits imgW x imgH inside maxW x maxH without enlarging.
  function fitScale(imgW, imgH, maxW, maxH) {
    if (!imgW || !imgH) { return 1; }
    return Math.min(1, maxW / imgW, maxH / imgH);
  }

  // Convert a point in display (preview canvas) coords to image coords.
  function toImageCoords(px, py, offsetX, offsetY, scale) {
    return { x: (px - offsetX) / scale, y: (py - offsetY) / scale };
  }

  /* ---------- annotations after a crop ---------- */

  // Move annotations into the cropped image's coordinate space.
  // Annotations fully outside the crop are dropped; freehand points and
  // shapes are clipped to the crop bounds.
  function transformAnnotationsAfterCrop(annotations, crop) {
    var out = [];
    annotations.forEach(function (ann) {
      var a = JSON.parse(JSON.stringify(ann));
      if (a.type === 'free') {
        a.points = a.points
          .map(function (p) { return { x: p.x - crop.x, y: p.y - crop.y }; })
          .filter(function (p) { return p.x >= 0 && p.y >= 0 && p.x <= crop.w && p.y <= crop.h; });
        if (a.points.length >= 2) { out.push(a); }
        return;
      }
      if (a.type === 'text') {
        a.x -= crop.x;
        a.y -= crop.y;
        if (a.x >= 0 && a.y >= 0 && a.x <= crop.w && a.y <= crop.h) { out.push(a); }
        return;
      }
      // arrow / rect / circle: store as {x, y, x2, y2}
      var r = normalizeRect(a.x, a.y, a.x2, a.y2);
      var clipped = intersectRect(r, crop);
      if (!clipped) { return; }
      a.x = clipped.x - crop.x;
      a.y = clipped.y - crop.y;
      a.x2 = clipped.x + clipped.w - crop.x;
      a.y2 = clipped.y + clipped.h - crop.y;
      out.push(a);
    });
    return out;
  }

  /* ---------- device frames ---------- */

  // Frame definitions. padding is in px at a 1000px-wide reference image.
  var FRAMES = {
    none: { label: 'No frame', pad: 0, topBar: 0, radius: 0 },
    browser: { label: 'Browser window', pad: 14, topBar: 46, radius: 10 },
    phone: { label: 'Phone', pad: 18, topBar: 30, radius: 36 }
  };

  // Metrics for drawing a framed image. Returns canvas size and where the
  // image sits inside it, for an image of imgW x imgH at the given scale.
  function frameMetrics(imgW, imgH, frame, scale) {
    var f = FRAMES[frame] || FRAMES.none;
    var pad = f.pad * scale;
    var topBar = f.topBar * scale;
    var w = Math.round(imgW * scale + pad * 2);
    var h = Math.round(imgH * scale + topBar + pad * 2);
    return {
      canvasW: w,
      canvasH: h,
      imgX: pad,
      imgY: topBar + pad,
      imgW: imgW * scale,
      imgH: imgH * scale,
      pad: pad,
      topBar: topBar,
      radius: f.radius * scale,
      frame: frame
    };
  }

  /* ---------- annotation drawing (shared by preview + export) ---------- */

  function drawArrowHead(ctx, x, y, angle, size) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - size * Math.cos(angle - 0.45), y - size * Math.sin(angle - 0.45));
    ctx.moveTo(x, y);
    ctx.lineTo(x - size * Math.cos(angle + 0.45), y - size * Math.sin(angle + 0.45));
    ctx.stroke();
  }

  // Draw one annotation. ctx is already scaled so 1 unit = 1 image px.
  function drawAnnotation(ctx, ann) {
    ctx.save();
    ctx.strokeStyle = ann.color;
    ctx.fillStyle = ann.color;
    ctx.lineWidth = ann.width || 3;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (ann.type === 'rect') {
      var r = normalizeRect(ann.x, ann.y, ann.x2, ann.y2);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    } else if (ann.type === 'circle') {
      var rr = normalizeRect(ann.x, ann.y, ann.x2, ann.y2);
      ctx.beginPath();
      ctx.ellipse(rr.x + rr.w / 2, rr.y + rr.h / 2, rr.w / 2, rr.h / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (ann.type === 'arrow') {
      var angle = Math.atan2(ann.y2 - ann.y, ann.x2 - ann.x);
      var len = Math.hypot(ann.x2 - ann.x, ann.y2 - ann.y);
      var head = Math.max(10, Math.min(26, len * 0.18));
      ctx.beginPath();
      ctx.moveTo(ann.x, ann.y);
      ctx.lineTo(ann.x2 - head * 0.75 * Math.cos(angle), ann.y2 - head * 0.75 * Math.sin(angle));
      ctx.stroke();
      drawArrowHead(ctx, ann.x2, ann.y2, angle, head);
    } else if (ann.type === 'free') {
      if (ann.points && ann.points.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(ann.points[0].x, ann.points[0].y);
        for (var i = 1; i < ann.points.length; i++) { ctx.lineTo(ann.points[i].x, ann.points[i].y); }
        ctx.stroke();
      }
    } else if (ann.type === 'text') {
      var size = ann.fontSize || 28;
      ctx.font = '700 ' + size + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
      var pad = size * 0.25;
      var tw = ctx.measureText(ann.text).width;
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = ann.color;
      ctx.fillRect(ann.x - pad, ann.y - size - pad * 0.5, tw + pad * 2, size + pad * 1.5);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ann.text, ann.x, ann.y);
    }
    ctx.restore();
  }

  // Draw a device frame around an image area already positioned at
  // (m.imgX, m.imgY) with size (m.imgW, m.imgH) on ctx.
  function drawFrame(ctx, m, frameColor, label) {
    if (m.frame === 'none') { return; }
    ctx.save();
    var r = m.radius;
    var x = 0, y = 0, w = m.canvasW, h = m.canvasH;
    ctx.beginPath();
    if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); }
    else { ctx.rect(x, y, w, h); }
    ctx.fillStyle = frameColor;
    ctx.fill();
    if (m.frame === 'browser') {
      var cy = m.pad + m.topBar / 2;
      var dots = ['#ff5f57', '#febc2e', '#28c840'];
      dots.forEach(function (c, i) {
        ctx.beginPath();
        ctx.arc(m.pad + 14 + i * 26, cy, 7, 0, Math.PI * 2);
        ctx.fillStyle = c;
        ctx.fill();
      });
      var barX = m.pad + 100;
      var barW = Math.max(80, w - barX - m.pad - 16);
      ctx.beginPath();
      if (ctx.roundRect) { ctx.roundRect(barX, cy - 13, barW, 26, 13); }
      else { ctx.rect(barX, cy - 13, barW, 26); }
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillText(label || 'screenshot.png', barX + 12, cy + 5);
    } else if (m.frame === 'phone') {
      var notchW = Math.min(150, w * 0.4);
      ctx.beginPath();
      if (ctx.roundRect) { ctx.roundRect((w - notchW) / 2, m.pad * 0.4, notchW, 20, 10); }
      else { ctx.rect((w - notchW) / 2, m.pad * 0.4, notchW, 20); }
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fill();
    }
    ctx.restore();
  }

  /* ---------- demo screenshot (drawn mock website, clearly labelled) ---------- */

  // Draws a simple fake website page onto ctx at (0,0) sized w x h.
  // This is a demo image made of rectangles and text — not a real capture.
  function drawDemoScreenshot(ctx, w, h) {
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    // Navbar
    ctx.fillStyle = '#1e2a28';
    ctx.fillRect(0, 0, w, Math.round(h * 0.09));
    ctx.fillStyle = '#e4572e';
    ctx.fillRect(w * 0.05, h * 0.028, w * 0.09, h * 0.034);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 ' + Math.round(h * 0.032) + 'px system-ui, sans-serif';
    ctx.fillText('Demo Shop', w * 0.16, h * 0.058);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ['Home', 'Products', 'About', 'Contact'].forEach(function (t, i) {
      ctx.fillText(t, w * (0.58 + i * 0.1), h * 0.058);
    });
    // Hero
    ctx.fillStyle = '#f7f4ec';
    ctx.fillRect(0, h * 0.09, w, h * 0.42);
    ctx.fillStyle = '#1e2a28';
    ctx.font = '800 ' + Math.round(h * 0.075) + 'px system-ui, sans-serif';
    ctx.fillText('Fresh deals,', w * 0.05, h * 0.26);
    ctx.fillText('every day.', w * 0.05, h * 0.35);
    ctx.fillStyle = '#5c6b68';
    ctx.font = Math.round(h * 0.028) + 'px system-ui, sans-serif';
    ctx.fillText('This is a demo picture drawn by the tool — try the', w * 0.05, h * 0.42);
    ctx.fillText('annotation tools on it, or upload your own screenshot.', w * 0.05, h * 0.46);
    ctx.fillStyle = '#e4572e';
    ctx.fillRect(w * 0.05, h * 0.50 - h * 0.035, w * 0.16, h * 0.07);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 ' + Math.round(h * 0.028) + 'px system-ui, sans-serif';
    ctx.fillText('Shop now', w * 0.085, h * 0.50 + h * 0.008);
    // Hero image block
    ctx.fillStyle = '#2e7d6b';
    ctx.fillRect(w * 0.62, h * 0.14, w * 0.33, h * 0.32);
    ctx.fillStyle = '#ffc53d';
    ctx.beginPath();
    ctx.arc(w * 0.785, h * 0.30, h * 0.07, 0, Math.PI * 2);
    ctx.fill();
    // Product cards
    var cardW = w * 0.28, cardH = h * 0.30, gap = w * 0.04, y = h * 0.58;
    for (var i = 0; i < 3; i++) {
      var x = w * 0.05 + i * (cardW + gap);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#e3dccb';
      ctx.lineWidth = 2;
      ctx.fillRect(x, y, cardW, cardH);
      ctx.strokeRect(x, y, cardW, cardH);
      var shades = ['#e4572e', '#2e7d6b', '#ffc53d'];
      ctx.fillStyle = shades[i];
      ctx.fillRect(x, y, cardW, cardH * 0.55);
      ctx.fillStyle = '#1e2a28';
      ctx.font = '700 ' + Math.round(h * 0.026) + 'px system-ui, sans-serif';
      ctx.fillText('Product ' + (i + 1), x + w * 0.015, y + cardH * 0.70);
      ctx.fillStyle = '#5c6b68';
      ctx.font = Math.round(h * 0.024) + 'px system-ui, sans-serif';
      ctx.fillText('৳ ' + (450 + i * 150), x + w * 0.015, y + cardH * 0.86);
    }
    ctx.restore();
  }

  return {
    normalizeRect: normalizeRect,
    clampRect: clampRect,
    intersectRect: intersectRect,
    rectForRatio: rectForRatio,
    constrainDragToRatio: constrainDragToRatio,
    fitScale: fitScale,
    toImageCoords: toImageCoords,
    transformAnnotationsAfterCrop: transformAnnotationsAfterCrop,
    FRAMES: FRAMES,
    frameMetrics: frameMetrics,
    drawAnnotation: drawAnnotation,
    drawFrame: drawFrame,
    drawDemoScreenshot: drawDemoScreenshot
  };
});
