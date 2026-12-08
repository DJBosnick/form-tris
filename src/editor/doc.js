// the document behind the editor: a list of layers, the selection, and the undo history. nothing here knows about React
// layers are listed bottom to top. a pixel layer is a canvas the size of the document. an image layer is an imported picture
// that can be moved and stretched until it is turned into pixels

export const LIMITS = {
  picture: { minW: 16, maxW: 512, minH: 16, maxH: 512, square: true, startW: 64, startH: 64, sizes: [16, 32, 64, 128, 256, 512] },
  rank: { minW: 24, maxW: 192, minH: 8, maxH: 48, square: false, startW: 96, startH: 24, sizes: [[48, 16], [96, 24], [144, 36], [192, 48]] },
};
export const MAX_LAYERS = 12;
const MAX_HISTORY = 40;

let nextId = 1;

export function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

export function ctxOf(canvas) {
  return canvas.getContext('2d', { willReadFrequently: true });
}

// keeps a size inside what the kind of document allows
export function clampSize(kind, w, h) {
  const lim = LIMITS[kind];
  const clamp = (v, lo, hi) => Math.min(Math.max(Math.round(Number(v) || lo), lo), hi);
  if (lim.square) {
    const side = clamp(w, lim.minW, lim.maxW);
    return [side, side];
  }
  return [clamp(w, lim.minW, lim.maxW), clamp(h, lim.minH, lim.maxH)];
}

export function newDoc(kind, w, h) {
  const doc = { kind, w, h, layers: [], active: 0, selection: null, undo: [], redo: [], count: 0 };
  addLayer(doc);
  return doc;
}

export function activeLayer(doc) {
  return doc.layers.find((l) => l.id === doc.active);
}

function touch(layer) {
  layer.rev++;
}

// ---- layers

export function addLayer(doc) {
  doc.count++;
  const layer = { id: nextId++, type: 'pixel', name: `Layer ${doc.count}`, visible: true, opacity: 1, canvas: makeCanvas(doc.w, doc.h), rev: 0 };
  const at = doc.layers.findIndex((l) => l.id === doc.active);
  doc.layers.splice(at + 1, 0, layer);
  doc.active = layer.id;
  return layer;
}

// bitmap is a canvas or image with the picture. it starts stretched over the whole canvas (squashed to fit)
export function addImageLayer(doc, bitmap, name) {
  const source = makeCanvas(bitmap.width, bitmap.height);
  ctxOf(source).drawImage(bitmap, 0, 0);
  doc.count++;
  const layer = { id: nextId++, type: 'image', name: name || `Image ${doc.count}`, visible: true, opacity: 1, source, x: 0, y: 0, w: doc.w, h: doc.h, smooth: true, rev: 0 };
  const at = doc.layers.findIndex((l) => l.id === doc.active);
  doc.layers.splice(at + 1, 0, layer);
  doc.active = layer.id;
  return layer;
}

export function duplicateLayer(doc) {
  const old = activeLayer(doc);
  doc.count++;
  const copy = { ...old, id: nextId++, name: `${old.name} copy`, rev: 0, snap: null };
  if (old.type === 'pixel') {
    copy.canvas = makeCanvas(doc.w, doc.h);
    ctxOf(copy.canvas).drawImage(old.canvas, 0, 0);
  }
  doc.layers.splice(doc.layers.indexOf(old) + 1, 0, copy);
  doc.active = copy.id;
}

export function deleteLayer(doc) {
  if (doc.layers.length === 1) {
    // the last layer can't go, it is emptied instead
    const only = doc.layers[0];
    if (only.type === 'image') rasterize(doc, only);
    ctxOf(only.canvas).clearRect(0, 0, doc.w, doc.h);
    touch(only);
    return;
  }
  const at = doc.layers.findIndex((l) => l.id === doc.active);
  doc.layers.splice(at, 1);
  doc.active = doc.layers[Math.max(at - 1, 0)].id;
}

export function moveLayer(doc, dir) {
  const at = doc.layers.findIndex((l) => l.id === doc.active);
  const to = at + dir;
  if (to < 0 || to >= doc.layers.length) return;
  [doc.layers[at], doc.layers[to]] = [doc.layers[to], doc.layers[at]];
}

// an image layer becomes plain pixels, so the paint tools can work on it
export function rasterize(doc, layer) {
  if (layer.type !== 'image') return layer;
  const canvas = makeCanvas(doc.w, doc.h);
  const ctx = ctxOf(canvas);
  ctx.imageSmoothingEnabled = layer.smooth;
  ctx.drawImage(layer.source, layer.x, layer.y, layer.w, layer.h);
  layer.type = 'pixel';
  layer.canvas = canvas;
  for (const key of ['source', 'x', 'y', 'w', 'h', 'smooth']) delete layer[key];
  touch(layer);
  return layer;
}

export function mergeDown(doc) {
  const at = doc.layers.findIndex((l) => l.id === doc.active);
  if (at < 1) return;
  const top = doc.layers[at];
  const below = rasterize(doc, doc.layers[at - 1]);
  const ctx = ctxOf(below.canvas);
  ctx.globalAlpha = top.opacity;
  if (top.type === 'pixel') ctx.drawImage(top.canvas, 0, 0);
  else {
    ctx.imageSmoothingEnabled = top.smooth;
    ctx.drawImage(top.source, top.x, top.y, top.w, top.h);
  }
  touch(below);
  doc.layers.splice(at, 1);
  doc.active = below.id;
}

// ---- undo and redo. a snapshot shares the pixels of every layer that did not change since the last one

function snapLayer(layer) {
  const meta = { ...layer };
  delete meta.snap;
  if (layer.type === 'pixel') {
    if (!layer.snap || layer.snap.rev !== layer.rev) layer.snap = { rev: layer.rev, data: ctxOf(layer.canvas).getImageData(0, 0, layer.canvas.width, layer.canvas.height) };
    meta.data = layer.snap.data;
    delete meta.canvas;
  }
  return meta;
}

function snapshot(doc) {
  return { w: doc.w, h: doc.h, active: doc.active, count: doc.count, selection: doc.selection, layers: doc.layers.map(snapLayer) };
}

function restore(doc, snap) {
  doc.w = snap.w;
  doc.h = snap.h;
  doc.active = snap.active;
  doc.count = snap.count;
  doc.selection = snap.selection;
  doc.layers = snap.layers.map((meta) => {
    const layer = { ...meta };
    if (meta.type === 'pixel') {
      layer.canvas = makeCanvas(snap.w, snap.h);
      ctxOf(layer.canvas).putImageData(meta.data, 0, 0);
      layer.snap = { rev: meta.rev, data: meta.data };
      delete layer.data;
    }
    return layer;
  });
}

// call this right before anything that changes the document
export function pushUndo(doc) {
  doc.undo.push(snapshot(doc));
  if (doc.undo.length > MAX_HISTORY) doc.undo.shift();
  doc.redo = [];
}

export function undo(doc) {
  if (doc.undo.length === 0) return false;
  doc.redo.push(snapshot(doc));
  restore(doc, doc.undo.pop());
  return true;
}

export function redo(doc) {
  if (doc.redo.length === 0) return false;
  doc.undo.push(snapshot(doc));
  restore(doc, doc.redo.pop());
  return true;
}

// ---- putting the layers together

const scratch = { a: null };

function scratchCanvas(w, h) {
  if (!scratch.a) scratch.a = makeCanvas(w, h);
  if (scratch.a.width !== w || scratch.a.height !== h) {
    scratch.a.width = w;
    scratch.a.height = h;
  }
  return scratch.a;
}

// target is a canvas the size of the document. hook is what the current gesture adds on top of one layer:
// { layerId, work (a canvas with the stroke), alpha, erase, float: { canvas, x, y } }
export function composite(doc, target, hook) {
  const ctx = target.getContext('2d');
  ctx.clearRect(0, 0, target.width, target.height);
  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    const mine = hook && hook.layerId === layer.id ? hook : null;
    ctx.save();
    ctx.globalAlpha = layer.opacity;
    if (layer.type === 'image') {
      ctx.imageSmoothingEnabled = layer.smooth;
      ctx.drawImage(layer.source, layer.x, layer.y, layer.w, layer.h);
    } else if (mine && mine.erase && mine.work) {
      const tmp = scratchCanvas(doc.w, doc.h);
      const t = tmp.getContext('2d');
      t.clearRect(0, 0, doc.w, doc.h);
      t.drawImage(layer.canvas, 0, 0);
      t.globalCompositeOperation = 'destination-out';
      t.globalAlpha = mine.alpha;
      t.drawImage(mine.work, 0, 0);
      t.globalCompositeOperation = 'source-over';
      ctx.drawImage(tmp, 0, 0);
    } else {
      ctx.drawImage(layer.canvas, 0, 0);
    }
    if (mine && mine.work && !mine.erase) {
      ctx.globalAlpha = layer.opacity * mine.alpha;
      ctx.drawImage(mine.work, 0, 0);
    }
    if (mine && mine.float) {
      ctx.globalAlpha = layer.opacity;
      ctx.drawImage(mine.float.canvas, mine.float.x, mine.float.y);
    }
    ctx.restore();
  }
}

// a canvas with everything visible, for saving
export function flatten(doc) {
  const out = makeCanvas(doc.w, doc.h);
  composite(doc, out, null);
  return out;
}

export function isBlank(canvas) {
  const data = ctxOf(canvas).getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 0) return false;
  return true;
}

// ---- the selection. a mask with one byte per pixel (1 = selected), the box around it and the outline for drawing

function makeSelection(w, h, mask) {
  let x0 = w;
  let y0 = h;
  let x1 = 0;
  let y1 = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (x < x0) x0 = x;
      if (x + 1 > x1) x1 = x + 1;
      if (y < y0) y0 = y;
      if (y + 1 > y1) y1 = y + 1;
    }
  }
  if (x1 === 0) return null;

  const edges = []; // x0, y0, x1, y1 of each short piece of the outline
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (!on(x, y)) continue;
      if (!on(x, y - 1)) edges.push(x, y, x + 1, y);
      if (!on(x, y + 1)) edges.push(x, y + 1, x + 1, y + 1);
      if (!on(x - 1, y)) edges.push(x, y, x, y + 1);
      if (!on(x + 1, y)) edges.push(x + 1, y, x + 1, y + 1);
    }
  }
  return { w, h, mask, x0, y0, x1, y1, edges };
}

// mode is 'replace', 'add' or 'subtract'
export function applyMask(doc, mask, mode) {
  const old = doc.selection;
  if (old && mode !== 'replace') {
    for (let i = 0; i < mask.length; i++) {
      if (mode === 'add') mask[i] = mask[i] || old.mask[i] ? 1 : 0;
      else mask[i] = old.mask[i] && !mask[i] ? 1 : 0;
    }
  }
  doc.selection = makeSelection(doc.w, doc.h, mask);
}

export function rectMask(w, h, x0, y0, x1, y1) {
  const mask = new Uint8Array(w * h);
  for (let y = Math.max(Math.min(y0, y1), 0); y <= Math.min(Math.max(y0, y1), h - 1); y++) {
    for (let x = Math.max(Math.min(x0, x1), 0); x <= Math.min(Math.max(x0, x1), w - 1); x++) mask[y * w + x] = 1;
  }
  return mask;
}

export function lassoMask(w, h, points) {
  const canvas = makeCanvas(w, h);
  const ctx = ctxOf(canvas);
  ctx.fillStyle = '#000';
  ctx.beginPath();
  points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x + 0.5, y + 0.5) : ctx.lineTo(x + 0.5, y + 0.5)));
  ctx.closePath();
  ctx.fill();
  const data = ctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = data[i * 4 + 3] > 127 ? 1 : 0;
  return mask;
}

export function selectAll(doc) {
  doc.selection = makeSelection(doc.w, doc.h, new Uint8Array(doc.w * doc.h).fill(1));
}

export function invertSelection(doc) {
  const mask = new Uint8Array(doc.w * doc.h).fill(1);
  if (doc.selection) for (let i = 0; i < mask.length; i++) mask[i] = doc.selection.mask[i] ? 0 : 1;
  doc.selection = makeSelection(doc.w, doc.h, mask);
}

function shiftMask(sel, dx, dy) {
  const mask = new Uint8Array(sel.w * sel.h);
  for (let y = sel.y0; y < sel.y1; y++) {
    for (let x = sel.x0; x < sel.x1; x++) {
      if (!sel.mask[y * sel.w + x]) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < sel.w && ny < sel.h) mask[ny * sel.w + nx] = 1;
    }
  }
  return mask;
}

// the stroke canvas with everything outside the selection removed
export function clipToSelection(doc, work) {
  if (!doc.selection) return work;
  const out = makeCanvas(work.width, work.height);
  const ctx = ctxOf(out);
  ctx.drawImage(work, 0, 0);
  const img = ctx.getImageData(0, 0, out.width, out.height);
  const mask = doc.selection.mask;
  for (let i = 0; i < mask.length; i++) if (!mask[i]) img.data[i * 4 + 3] = 0;
  ctx.putImageData(img, 0, 0);
  return out;
}

// puts a finished stroke on the layer
export function commitWork(doc, layer, work, alpha, erase) {
  const ctx = ctxOf(layer.canvas);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
  ctx.drawImage(clipToSelection(doc, work), 0, 0);
  ctx.restore();
  touch(layer);
}

// ---- lifting pixels out of a layer to move them around

// takes the selected pixels (or the whole layer) out and gives them back as { canvas, x, y, w, h }
export function lift(doc, layer) {
  const sel = doc.selection;
  const x0 = sel ? sel.x0 : 0;
  const y0 = sel ? sel.y0 : 0;
  const w = sel ? sel.x1 - sel.x0 : doc.w;
  const h = sel ? sel.y1 - sel.y0 : doc.h;
  const ctx = ctxOf(layer.canvas);
  const from = ctx.getImageData(x0, y0, w, h);
  const out = new ImageData(w, h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (sel && !sel.mask[(y0 + j) * sel.w + x0 + i]) continue;
      const k = (j * w + i) * 4;
      for (let c = 0; c < 4; c++) {
        out.data[k + c] = from.data[k + c];
        from.data[k + c] = 0;
      }
    }
  }
  ctx.putImageData(from, x0, y0);
  touch(layer);
  const canvas = makeCanvas(w, h);
  ctxOf(canvas).putImageData(out, 0, 0);
  return { canvas, x: x0, y: y0, w, h };
}

// puts lifted pixels back, moved by dx, dy. the selection moves with them
export function drop(doc, layer, float, dx, dy) {
  ctxOf(layer.canvas).drawImage(float.canvas, float.x + dx, float.y + dy);
  touch(layer);
  if (doc.selection) doc.selection = makeSelection(doc.w, doc.h, shiftMask(doc.selection, dx, dy));
}

// copies the selection onto a new image layer, which can then be stretched and moved. cut removes the pixels from the old layer
export function selectionToLayer(doc, cut) {
  const layer = activeLayer(doc);
  if (!doc.selection || layer.type !== 'pixel') return null;
  const sel = doc.selection;
  // a copy is lifted from a throwaway layer, so the real one keeps its pixels
  const source = cut ? layer : { canvas: makeCanvas(doc.w, doc.h), rev: 0 };
  if (!cut) ctxOf(source.canvas).drawImage(layer.canvas, 0, 0);
  const canvas = lift(doc, source).canvas;
  const made = addImageLayer(doc, canvas, 'Selection');
  made.x = sel.x0;
  made.y = sel.y0;
  made.w = sel.x1 - sel.x0;
  made.h = sel.y1 - sel.y0;
  made.smooth = false;
  doc.selection = null;
  return made;
}

export function clearSelectionPixels(doc, layer) {
  if (layer.type !== 'pixel') return;
  lift(doc, layer);
}

// ---- flips, turns and resizing

function transformed(canvas, fn) {
  const out = makeCanvas(canvas.width, canvas.height);
  const ctx = ctxOf(out);
  ctx.save();
  fn(ctx, canvas.width, canvas.height);
  ctx.drawImage(canvas, 0, 0);
  ctx.restore();
  return out;
}

function flipped(canvas, axis) {
  return transformed(canvas, (ctx, w, h) => {
    if (axis === 'h') ctx.transform(-1, 0, 0, 1, w, 0);
    else ctx.transform(1, 0, 0, -1, 0, h);
  });
}

function turned(canvas, dir) {
  const out = makeCanvas(canvas.height, canvas.width);
  const ctx = ctxOf(out);
  if (dir > 0) ctx.transform(0, 1, -1, 0, canvas.height, 0);
  else ctx.transform(0, -1, 1, 0, 0, canvas.width);
  ctx.drawImage(canvas, 0, 0);
  return out;
}

function flipMask(sel, axis) {
  const mask = new Uint8Array(sel.w * sel.h);
  for (let y = sel.y0; y < sel.y1; y++) {
    for (let x = sel.x0; x < sel.x1; x++) {
      if (!sel.mask[y * sel.w + x]) continue;
      const nx = axis === 'h' ? sel.x0 + sel.x1 - 1 - x : x;
      const ny = axis === 'v' ? sel.y0 + sel.y1 - 1 - y : y;
      mask[ny * sel.w + nx] = 1;
    }
  }
  return mask;
}

export function flipLayer(doc, layer, axis) {
  if (layer.type === 'image') {
    layer.source = flipped(layer.source, axis);
    return;
  }
  const float = lift(doc, layer);
  float.canvas = flipped(float.canvas, axis);
  ctxOf(layer.canvas).drawImage(float.canvas, float.x, float.y);
  if (doc.selection) doc.selection = makeSelection(doc.w, doc.h, flipMask(doc.selection, axis));
}

// dir is 1 for clockwise, -1 for the other way. a selection turns around its own middle, a layer around the middle of the canvas
export function turnLayer(doc, layer, dir) {
  if (layer.type === 'image') {
    const cx = layer.x + layer.w / 2;
    const cy = layer.y + layer.h / 2;
    layer.source = turned(layer.source, dir);
    [layer.w, layer.h] = [layer.h, layer.w];
    layer.x = Math.round(cx - layer.w / 2);
    layer.y = Math.round(cy - layer.h / 2);
    return;
  }
  const float = lift(doc, layer);
  const cx = float.x + float.w / 2;
  const cy = float.y + float.h / 2;
  const canvas = turned(float.canvas, dir);
  const x = Math.round(cx - canvas.width / 2);
  const y = Math.round(cy - canvas.height / 2);
  ctxOf(layer.canvas).drawImage(canvas, x, y);

  if (doc.selection) {
    const sel = doc.selection;
    const mask = new Uint8Array(doc.w * doc.h);
    for (let j = 0; j < float.h; j++) {
      for (let i = 0; i < float.w; i++) {
        if (!sel.mask[(float.y + j) * sel.w + float.x + i]) continue;
        const nx = x + (dir > 0 ? float.h - 1 - j : j);
        const ny = y + (dir > 0 ? i : float.w - 1 - i);
        if (nx >= 0 && ny >= 0 && nx < doc.w && ny < doc.h) mask[ny * doc.w + nx] = 1;
      }
    }
    doc.selection = makeSelection(doc.w, doc.h, mask);
  }
}

// anchor is [0-2, 0-2], where the old picture sits in the new canvas. with scale the picture is stretched to the new size instead
export function resizeCanvas(doc, w, h, anchor, scale) {
  const ox = Math.floor(((w - doc.w) * anchor[0]) / 2);
  const oy = Math.floor(((h - doc.h) * anchor[1]) / 2);
  const sx = w / doc.w;
  const sy = h / doc.h;
  for (const layer of doc.layers) {
    if (layer.type === 'image') {
      if (scale) {
        layer.x = Math.round(layer.x * sx);
        layer.y = Math.round(layer.y * sy);
        layer.w = Math.max(Math.round(layer.w * sx), 1);
        layer.h = Math.max(Math.round(layer.h * sy), 1);
      } else {
        layer.x += ox;
        layer.y += oy;
      }
      continue;
    }
    const canvas = makeCanvas(w, h);
    const ctx = ctxOf(canvas);
    ctx.imageSmoothingEnabled = false;
    if (scale) ctx.drawImage(layer.canvas, 0, 0, w, h);
    else ctx.drawImage(layer.canvas, ox, oy);
    layer.canvas = canvas;
    touch(layer);
  }
  doc.w = w;
  doc.h = h;
  doc.selection = null;
}
