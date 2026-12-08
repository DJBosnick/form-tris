import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  LIMITS, MAX_LAYERS, makeCanvas, ctxOf, newDoc, activeLayer, addLayer, addImageLayer, duplicateLayer, deleteLayer, moveLayer, rasterize, mergeDown,
  pushUndo, undo, redo, composite, flatten, isBlank, applyMask, rectMask, lassoMask, selectAll, invertSelection, commitWork, lift, drop,
  selectionToLayer, clearSelectionPixels, flipLayer, turnLayer, resizeCanvas,
} from './doc.js';
import { stamp, line, ellipseOutline, ellipseFill, floodMask, hexToRgb, rgbToHex } from './draw.js';
import { ColorPanel, LayersPanel, PreviewPanel, SizeModal } from './StudioPanels.jsx';

const TOOLS = [
  ['brush', 'Brush', 'B'], ['eraser', 'Eraser', 'E'], ['fill', 'Fill', 'G'], ['picker', 'Picker', 'I'],
  ['line', 'Line', 'L'], ['rect', 'Box', 'U'], ['oval', 'Oval', 'O'], ['gradient', 'Gradient', 'D'],
  ['select', 'Select', 'M'], ['lasso', 'Lasso', 'A'], ['wand', 'Wand', 'W'], ['move', 'Move', 'V'],
  ['text', 'Text', 'T'], ['hand', 'Hand', 'H'],
];
const SHORTCUTS = Object.fromEntries(TOOLS.map(([id, , key]) => [key.toLowerCase(), id]));
const PAINTERS = ['brush', 'eraser', 'line', 'rect', 'oval'];
const SHAPES = ['line', 'rect', 'oval'];
const ZOOMS = [0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32];
const FONTS = [['Pixel', 'Minecraft, monospace'], ['Clean', "'Chakra Petch', system-ui, sans-serif"], ['Mono', 'monospace']];
const MAX_IMPORT = 2048; // bigger pictures are shrunk when they are added, so they don't eat all the memory
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

const DEFAULTS = { size: 2, round: false, opacity: 100, shape: 'outline', tolerance: 32, contiguous: true, merged: true, gradient: 'fg-bg', mirror: 'none', text: 'Text', textSize: 12, font: 0, crisp: true };

// the mirror copies of a point, depending on the symmetry setting
function mirrorsOf(doc, mode) {
  const list = [(x, y) => [x, y]];
  if (mode === 'h' || mode === 'both') list.push((x, y) => [doc.w - 1 - x, y]);
  if (mode === 'v' || mode === 'both') list.push((x, y) => [x, doc.h - 1 - y]);
  if (mode === 'both') list.push((x, y) => [doc.w - 1 - x, doc.h - 1 - y]);
  return list;
}

// where the resize handles of an image layer are on the screen
function handleSpots(layer, view) {
  const x0 = view.ox + layer.x * view.zoom;
  const y0 = view.oy + layer.y * view.zoom;
  const x1 = x0 + layer.w * view.zoom;
  const y1 = y0 + layer.h * view.zoom;
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const at = { nw: [x0, y0], n: [mx, y0], ne: [x1, y0], e: [x1, my], se: [x1, y1], s: [mx, y1], sw: [x0, y1], w: [x0, my] };
  return HANDLES.map((id) => ({ id, x: at[id][0], y: at[id][1] }));
}

function drawShape(ctx, tool, a, b, o, fg, bg) {
  const dab = (x, y) => stamp(ctx, x, y, o.size, o.round);
  const [x0, y0] = a;
  const [x1, y1] = b;
  if (tool === 'line') {
    ctx.fillStyle = fg;
    line(x0, y0, x1, y1, dab);
    return;
  }
  const lx = Math.min(x0, x1);
  const ly = Math.min(y0, y1);
  const rx = Math.max(x0, x1);
  const ry = Math.max(y0, y1);
  if (o.shape !== 'outline') {
    ctx.fillStyle = o.shape === 'both' ? bg : fg;
    if (tool === 'rect') ctx.fillRect(lx, ly, rx - lx + 1, ry - ly + 1);
    else ellipseFill(ctx, lx, ly, rx, ry);
  }
  if (o.shape !== 'filled') {
    ctx.fillStyle = fg;
    if (tool === 'rect') {
      line(lx, ly, rx, ly, dab);
      line(lx, ry, rx, ry, dab);
      line(lx, ly, lx, ry, dab);
      line(rx, ly, rx, ry, dab);
    } else {
      ellipseOutline(lx, ly, rx, ry, dab);
    }
  }
}

// every pixel is fully there or fully gone, for crisp pixel text
function sharpen(canvas) {
  const ctx = ctxOf(canvas);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = img.data[i] > 127 ? 255 : 0;
  ctx.putImageData(img, 0, 0);
}

function Slider({ label, value, min, max, onChange }) {
  return (
    <label className="opt-slider">
      <span>{label} <b>{value}</b></span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function Choice({ label, value, options, onChange }) {
  return (
    <span className="opt-choice">
      {label && <span className="fine">{label}</span>}
      {options.map(([id, text]) => (
        <button key={id} type="button" className={value === id ? 'tab on' : 'tab'} onClick={() => onChange(id)}>
          {text}
        </button>
      ))}
    </span>
  );
}

// the whole editor. kind is 'picture' or 'rank', frame is the rank's colors so the preview can show them
// the parent reads the result with ref.current.exportPng()
const Studio = forwardRef(function Studio({ kind, frame }, ref) {
  const lim = LIMITS[kind];
  const docRef = useRef(null);
  if (!docRef.current) docRef.current = newDoc(kind, lim.startW, lim.startH);
  const doc = docRef.current;

  const [tool, setTool] = useState('brush');
  const [opts, setOpts] = useState(DEFAULTS);
  const [colors, setColors] = useState({ fg: '#facc15', bg: '#000000' });
  const [recent, setRecent] = useState([]);
  const [grid, setGrid] = useState(true);
  const [backdrop, setBackdrop] = useState(true);
  const [sizeOpen, setSizeOpen] = useState(false);
  const [note, setNote] = useState('');
  const [zoomText, setZoomText] = useState('');
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  const stageRef = useRef(null);
  const wrapRef = useRef(null);
  const fileRef = useRef(null);
  const compRef = useRef(null);
  const workRef = useRef(null);
  const previews = useRef([]);
  const view = useRef({ zoom: 4, ox: 0, oy: 0 });
  const gesture = useRef(null);
  const hoverHook = useRef(null);
  const hover = useRef(null);
  const compDirty = useRef(true);
  const queued = useRef(false);
  const spaceDown = useRef(false);
  const sizeKey = useRef('');
  const fitted = useRef(false);
  const noteTimer = useRef(0);
  const latest = useRef({});

  // ---- the canvases that follow the document size

  function canvases() {
    for (const name of ['comp', 'work']) {
      const ref = name === 'comp' ? compRef : workRef;
      if (!ref.current || ref.current.width !== doc.w || ref.current.height !== doc.h) ref.current = makeCanvas(doc.w, doc.h);
    }
    return { comp: compRef.current, work: workRef.current };
  }

  function requestDraw() {
    if (queued.current) return;
    queued.current = true;
    requestAnimationFrame(() => latest.current.redraw());
  }

  function invalidate() {
    compDirty.current = true;
    requestDraw();
  }

  // something in the document changed
  function changed() {
    canvases();
    const key = `${doc.w}x${doc.h}`;
    if (key !== sizeKey.current) {
      sizeKey.current = key;
      fit();
    }
    invalidate();
    bump();
  }

  function say(text) {
    setNote(text);
    clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(''), 2500);
  }

  // ---- the view

  function stageSize() {
    return [stageRef.current.width, stageRef.current.height];
  }

  function setView(next) {
    view.current = next;
    setZoomText(`${Math.round(next.zoom * 100)}%`);
    requestDraw();
  }

  function fit() {
    if (!stageRef.current) return;
    const [sw, sh] = stageSize();
    if (sw === 0) return;
    const best = Math.min((sw - 40) / doc.w, (sh - 40) / doc.h);
    const zoom = [...ZOOMS].reverse().find((z) => z <= best) || ZOOMS[0];
    setView({ zoom, ox: Math.round((sw - doc.w * zoom) / 2), oy: Math.round((sh - doc.h * zoom) / 2) });
  }

  // zooms in or out, keeping the point under (cx, cy) where it is
  function zoomBy(dir, cx, cy) {
    const v = view.current;
    const at = ZOOMS.indexOf(v.zoom);
    const zoom = ZOOMS[Math.min(Math.max(at + dir, 0), ZOOMS.length - 1)];
    if (zoom === v.zoom) return;
    const [sw, sh] = stageSize();
    const px = cx === undefined ? sw / 2 : cx;
    const py = cy === undefined ? sh / 2 : cy;
    const fx = (px - v.ox) / v.zoom;
    const fy = (py - v.oy) / v.zoom;
    setView({ zoom, ox: Math.round(px - fx * zoom), oy: Math.round(py - fy * zoom) });
  }

  function pointOf(e) {
    const box = stageRef.current.getBoundingClientRect();
    const sx = e.clientX - box.left;
    const sy = e.clientY - box.top;
    const v = view.current;
    const fx = (sx - v.ox) / v.zoom;
    const fy = (sy - v.oy) / v.zoom;
    return { sx, sy, fx, fy, x: Math.floor(fx), y: Math.floor(fy) };
  }

  // ---- drawing the stage

  function redraw() {
    queued.current = false;
    const stage = stageRef.current;
    if (!stage) return;
    const { comp } = canvases();
    const hook = (gesture.current && gesture.current.hook) || hoverHook.current;
    if (compDirty.current) {
      composite(doc, comp, hook);
      compDirty.current = false;
    }

    const ctx = stage.getContext('2d');
    const { zoom, ox, oy } = view.current;
    const dw = doc.w * zoom;
    const dh = doc.h * zoom;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, stage.width, stage.height);

    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, dw, dh);
    ctx.clip();
    const cell = 10;
    for (let y = 0; y * cell < dh; y++) {
      for (let x = 0; x * cell < dw; x++) {
        ctx.fillStyle = (x + y) % 2 ? '#1b1b20' : '#292930';
        ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);
      }
    }
    const { grid, backdrop, frame } = latest.current;
    if (frame && backdrop) {
      ctx.fillStyle = frame.bg;
      ctx.fillRect(ox, oy, dw, dh);
    }
    ctx.drawImage(comp, ox, oy, dw, dh);
    ctx.restore();

    if (grid && zoom >= 6) {
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= doc.w; x++) {
        ctx.moveTo(ox + x * zoom + 0.5, oy);
        ctx.lineTo(ox + x * zoom + 0.5, oy + dh);
      }
      for (let y = 0; y <= doc.h; y++) {
        ctx.moveTo(ox, oy + y * zoom + 0.5);
        ctx.lineTo(ox + dw, oy + y * zoom + 0.5);
      }
      ctx.stroke();
    }
    ctx.strokeStyle = '#3d3d47';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox - 1, oy - 1, dw + 2, dh + 2);

    drawMirrorGuides(ctx);
    drawSelection(ctx);
    drawGestureOverlay(ctx);
    drawCursor(ctx);
    drawHandles(ctx);

    previews.current.forEach((el) => {
      if (!el) return;
      const p = el.getContext('2d');
      p.clearRect(0, 0, el.width, el.height);
      p.drawImage(comp, 0, 0);
    });
  }

  function drawMirrorGuides(ctx) {
    const mode = latest.current.opts.mirror;
    if (mode === 'none' || !PAINTERS.includes(latest.current.tool)) return;
    const { zoom, ox, oy } = view.current;
    ctx.save();
    ctx.strokeStyle = '#22d3ee';
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    if (mode === 'h' || mode === 'both') {
      ctx.moveTo(ox + (doc.w * zoom) / 2, oy);
      ctx.lineTo(ox + (doc.w * zoom) / 2, oy + doc.h * zoom);
    }
    if (mode === 'v' || mode === 'both') {
      ctx.moveTo(ox, oy + (doc.h * zoom) / 2);
      ctx.lineTo(ox + doc.w * zoom, oy + (doc.h * zoom) / 2);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawSelection(ctx) {
    const sel = doc.selection;
    if (!sel) return;
    const { zoom, ox, oy } = view.current;
    const g = gesture.current;
    // a selection being moved follows the pointer
    const dx = g && g.type === 'moveFloat' ? g.dx : 0;
    const dy = g && g.type === 'moveFloat' ? g.dy : 0;
    for (const [width, color] of [[3, '#000'], [1, '#fff']]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      const e = sel.edges;
      for (let i = 0; i < e.length; i += 4) {
        ctx.moveTo(ox + (e[i] + dx) * zoom, oy + (e[i + 1] + dy) * zoom);
        ctx.lineTo(ox + (e[i + 2] + dx) * zoom, oy + (e[i + 3] + dy) * zoom);
      }
      ctx.stroke();
    }
  }

  function drawGestureOverlay(ctx) {
    const g = gesture.current;
    if (!g) return;
    const { zoom, ox, oy } = view.current;
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#fff';
    if (g.type === 'marquee') {
      const x = Math.min(g.start[0], g.end[0]);
      const y = Math.min(g.start[1], g.end[1]);
      ctx.strokeRect(ox + x * zoom + 0.5, oy + y * zoom + 0.5, (Math.abs(g.end[0] - g.start[0]) + 1) * zoom, (Math.abs(g.end[1] - g.start[1]) + 1) * zoom);
    } else if (g.type === 'lasso') {
      ctx.beginPath();
      g.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo : ctx.lineTo).call(ctx, ox + (x + 0.5) * zoom, oy + (y + 0.5) * zoom));
      ctx.stroke();
    }
    ctx.restore();
  }

  // the outline of the brush where the pointer is
  function drawCursor(ctx) {
    const h = hover.current;
    const t = latest.current.tool;
    if (!h || gesture.current || !['brush', 'eraser', 'line', 'rect', 'oval'].includes(t)) return;
    const o = latest.current.opts;
    const { zoom, ox, oy } = view.current;
    const r = Math.floor(o.size / 2);
    ctx.save();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1;
    ctx.globalCompositeOperation = 'difference';
    const x = ox + (h.x - r) * zoom + 0.5;
    const y = oy + (h.y - r) * zoom + 0.5;
    if (o.round && o.size > 2) {
      ctx.beginPath();
      ctx.arc(x + (o.size * zoom) / 2, y + (o.size * zoom) / 2, (o.size * zoom) / 2, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.strokeRect(x, y, o.size * zoom, o.size * zoom);
    }
    ctx.restore();
  }

  function drawHandles(ctx) {
    const layer = activeLayer(doc);
    if (latest.current.tool !== 'move' || !layer || layer.type !== 'image') return;
    const { zoom, ox, oy } = view.current;
    ctx.save();
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 1;
    ctx.strokeRect(ox + layer.x * zoom + 0.5, oy + layer.y * zoom + 0.5, layer.w * zoom, layer.h * zoom);
    ctx.fillStyle = '#fff';
    for (const h of handleSpots(layer, view.current)) {
      ctx.fillRect(Math.round(h.x) - 4, Math.round(h.y) - 4, 8, 8);
      ctx.strokeRect(Math.round(h.x) - 3.5, Math.round(h.y) - 3.5, 8, 8);
    }
    ctx.restore();
  }

  // ---- getting a layer ready to paint on

  // the layer the tools draw on, or null with a hint if that isn't possible
  function target() {
    const layer = activeLayer(doc);
    if (!layer.visible) {
      say('That layer is hidden. Show it first.');
      return null;
    }
    return layer;
  }

  // remembers the document for undo, and turns an image layer into pixels
  function beginEdit(layer) {
    pushUndo(doc);
    if (layer.type === 'image') rasterize(doc, layer);
    return layer;
  }

  function useColor(color) {
    setRecent((list) => [color, ...list.filter((c) => c !== color)].slice(0, 10));
  }

  function pick(p, toBack) {
    if (p.x < 0 || p.y < 0 || p.x >= doc.w || p.y >= doc.h) return;
    const { comp } = canvases();
    if (compDirty.current) {
      composite(doc, comp, null);
      compDirty.current = false;
    }
    const d = ctxOf(comp).getImageData(p.x, p.y, 1, 1).data;
    if (d[3] === 0) return;
    const color = rgbToHex(d[0], d[1], d[2]);
    setColors((c) => (toBack ? { ...c, bg: color } : { ...c, fg: color }));
  }

  // ---- pointer gestures

  function onPointerDown(e) {
    const L = latest.current;
    if (sizeOpen) return;
    const p = pointOf(e);
    stageRef.current.setPointerCapture(e.pointerId);

    if (e.button === 1 || spaceDown.current || L.tool === 'hand') {
      gesture.current = { type: 'pan', cx: e.clientX, cy: e.clientY, ox: view.current.ox, oy: view.current.oy };
      return;
    }
    if (e.button === 2) {
      pick(p, true);
      return;
    }
    if (e.button !== 0) return;
    if (e.altKey && ['brush', 'eraser', 'fill', 'line', 'rect', 'oval', 'gradient'].includes(L.tool)) {
      pick(p, false);
      gesture.current = { type: 'pick' };
      return;
    }
    hoverHook.current = null;

    if (L.tool === 'brush' || L.tool === 'eraser') startPaint(p, L.tool === 'eraser');
    else if (SHAPES.includes(L.tool) || L.tool === 'gradient') startShape(p, L.tool);
    else if (L.tool === 'fill') doFill(p);
    else if (L.tool === 'picker') {
      pick(p, false);
      gesture.current = { type: 'pick' };
    } else if (L.tool === 'select') gesture.current = { type: 'marquee', start: [p.x, p.y], end: [p.x, p.y], mode: maskMode(e) };
    else if (L.tool === 'lasso') gesture.current = { type: 'lasso', points: [[p.x, p.y]], mode: maskMode(e) };
    else if (L.tool === 'wand') doWand(p, maskMode(e));
    else if (L.tool === 'move') startMove(p, e);
    else if (L.tool === 'text') doText(p);
    requestDraw();
  }

  function maskMode(e) {
    return e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'replace';
  }

  function onPointerMove(e) {
    const p = pointOf(e);
    hover.current = p;
    const g = gesture.current;
    const L = latest.current;

    if (!g) {
      if (L.tool === 'text') previewText(p);
      requestDraw();
      return;
    }
    if (g.type === 'pan') {
      setView({ ...view.current, ox: g.ox + e.clientX - g.cx, oy: g.oy + e.clientY - g.cy });
    } else if (g.type === 'pick') {
      pick(p, false);
    } else if (g.type === 'paint') {
      line(g.last[0], g.last[1], p.x, p.y, (x, y) => dab(g.ctx, x, y));
      g.last = [p.x, p.y];
      invalidate();
    } else if (g.type === 'shape') {
      g.end = constrain(g, p, e.shiftKey);
      drawShapeGesture(g);
      invalidate();
    } else if (g.type === 'marquee') {
      g.end = [p.x, p.y];
    } else if (g.type === 'lasso') {
      const last = g.points[g.points.length - 1];
      if (last[0] !== p.x || last[1] !== p.y) g.points.push([p.x, p.y]);
    } else if (g.type === 'moveFloat') {
      g.dx = Math.round(p.fx - g.start.fx);
      g.dy = Math.round(p.fy - g.start.fy);
      g.hook.float.x = g.float.x + g.dx;
      g.hook.float.y = g.float.y + g.dy;
      invalidate();
    } else if (g.type === 'moveImage') {
      g.layer.x = g.orig.x + Math.round(p.fx - g.start.fx);
      g.layer.y = g.orig.y + Math.round(p.fy - g.start.fy);
      invalidate();
    } else if (g.type === 'resize') {
      resizeImage(g, p, e.shiftKey);
      invalidate();
    }
    requestDraw();
  }

  function onPointerUp() {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    const L = latest.current;

    if (g.type === 'paint' || g.type === 'shape') {
      commitWork(doc, g.layer, g.hook.work, g.hook.alpha, g.hook.erase);
      if (!g.hook.erase) useColor(L.colors.fg);
    } else if (g.type === 'moveFloat') {
      drop(doc, g.layer, g.float, g.dx, g.dy);
    } else if (g.type === 'marquee') {
      pushUndo(doc);
      const moved = g.start[0] !== g.end[0] || g.start[1] !== g.end[1];
      if (!moved && doc.selection && g.mode === 'replace') doc.selection = null; // a plain click drops the selection
      else if (moved) applyMask(doc, rectMask(doc.w, doc.h, g.start[0], g.start[1], g.end[0], g.end[1]), g.mode);
    } else if (g.type === 'lasso') {
      pushUndo(doc);
      if (g.points.length >= 3) applyMask(doc, lassoMask(doc.w, doc.h, g.points), g.mode);
      else if (g.mode === 'replace') doc.selection = null;
    } else if (g.type === 'pick' || g.type === 'pan') {
      return;
    }
    changed();
  }

  // ---- painting

  function dab(ctx, x, y) {
    const o = latest.current.opts;
    for (const t of mirrorsOf(doc, o.mirror)) {
      const [mx, my] = t(x, y);
      stamp(ctx, mx, my, o.size, o.round);
    }
  }

  function startPaint(p, erase) {
    const layer = target();
    if (!layer) return;
    beginEdit(layer);
    const L = latest.current;
    const { work } = canvases();
    const ctx = ctxOf(work);
    ctx.clearRect(0, 0, doc.w, doc.h);
    ctx.fillStyle = erase ? '#000' : L.colors.fg;
    gesture.current = { type: 'paint', layer, ctx, last: [p.x, p.y], hook: { layerId: layer.id, work, alpha: L.opts.opacity / 100, erase } };
    dab(ctx, p.x, p.y);
    invalidate();
  }

  function startShape(p, kind) {
    const layer = target();
    if (!layer) return;
    beginEdit(layer);
    const L = latest.current;
    const { work } = canvases();
    ctxOf(work).clearRect(0, 0, doc.w, doc.h);
    gesture.current = { type: 'shape', kind, layer, start: [p.x, p.y], end: [p.x, p.y], hook: { layerId: layer.id, work, alpha: L.opts.opacity / 100, erase: false } };
    drawShapeGesture(gesture.current);
    invalidate();
  }

  // shift keeps lines on 45 degree angles and boxes and ovals square
  function constrain(g, p, shift) {
    if (!shift || g.kind === 'gradient') return [p.x, p.y];
    const dx = p.x - g.start[0];
    const dy = p.y - g.start[1];
    if (g.kind === 'line') {
      const len = Math.max(Math.abs(dx), Math.abs(dy));
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      return [g.start[0] + Math.round(Math.cos(angle) * len), g.start[1] + Math.round(Math.sin(angle) * len)];
    }
    const size = Math.max(Math.abs(dx), Math.abs(dy));
    return [g.start[0] + Math.sign(dx || 1) * size, g.start[1] + Math.sign(dy || 1) * size];
  }

  function drawShapeGesture(g) {
    const L = latest.current;
    const ctx = ctxOf(g.hook.work);
    ctx.clearRect(0, 0, doc.w, doc.h);
    if (g.kind === 'gradient') {
      const [x0, y0] = g.start;
      const [x1, y1] = g.end;
      const [r, gr, b] = hexToRgb(L.colors.fg);
      const from = `rgba(${r},${gr},${b},1)`;
      const to = L.opts.gradient === 'fg-clear' ? `rgba(${r},${gr},${b},0)` : L.colors.bg;
      let fill;
      if (L.opts.gradient === 'radial') {
        fill = ctx.createRadialGradient(x0 + 0.5, y0 + 0.5, 0, x0 + 0.5, y0 + 0.5, Math.max(Math.hypot(x1 - x0, y1 - y0), 1));
      } else {
        fill = ctx.createLinearGradient(x0 + 0.5, y0 + 0.5, x1 + 0.5 + (x1 === x0 && y1 === y0 ? 1 : 0), y1 + 0.5);
      }
      fill.addColorStop(0, from);
      fill.addColorStop(1, to);
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, doc.w, doc.h);
      return;
    }
    for (const t of mirrorsOf(doc, L.opts.mirror)) {
      drawShape(ctx, g.kind, t(...g.start), t(...g.end), L.opts, L.colors.fg, L.colors.bg);
    }
  }

  function doFill(p) {
    if (p.x < 0 || p.y < 0 || p.x >= doc.w || p.y >= doc.h) return;
    const layer = target();
    if (!layer) return;
    const L = latest.current;
    beginEdit(layer);
    const ctx = ctxOf(layer.canvas);
    const own = ctx.getImageData(0, 0, doc.w, doc.h);
    let ref = own;
    if (L.opts.merged) {
      const { comp } = canvases();
      composite(doc, comp, null);
      ref = ctxOf(comp).getImageData(0, 0, doc.w, doc.h);
    }
    const mask = floodMask(ref, p.x, p.y, L.opts.tolerance, L.opts.contiguous);
    const [r, g, b] = hexToRgb(L.colors.fg);
    const a = L.opts.opacity / 100;
    const sel = doc.selection;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || (sel && !sel.mask[i])) continue;
      const d = own.data;
      const k = i * 4;
      const da = d[k + 3] / 255;
      const oa = a + da * (1 - a);
      d[k] = (r * a + d[k] * da * (1 - a)) / oa;
      d[k + 1] = (g * a + d[k + 1] * da * (1 - a)) / oa;
      d[k + 2] = (b * a + d[k + 2] * da * (1 - a)) / oa;
      d[k + 3] = oa * 255;
    }
    ctx.putImageData(own, 0, 0);
    layer.rev++;
    useColor(L.colors.fg);
    changed();
  }

  function doWand(p, mode) {
    if (p.x < 0 || p.y < 0 || p.x >= doc.w || p.y >= doc.h) return;
    const L = latest.current;
    const { comp } = canvases();
    composite(doc, comp, null);
    const ref = ctxOf(comp).getImageData(0, 0, doc.w, doc.h);
    pushUndo(doc);
    applyMask(doc, floodMask(ref, p.x, p.y, L.opts.tolerance, L.opts.contiguous), mode);
    changed();
  }

  // ---- text

  function drawText(ctx, x, y) {
    const o = latest.current.opts;
    ctx.font = `${o.textSize}px ${FONTS[o.font][1]}`;
    ctx.textBaseline = 'top';
    ctx.fillStyle = latest.current.colors.fg;
    ctx.fillText(o.text, x, y);
  }

  function previewText(p) {
    const layer = activeLayer(doc);
    if (!layer || !layer.visible || !latest.current.opts.text) return;
    const { work } = canvases();
    const ctx = ctxOf(work);
    ctx.clearRect(0, 0, doc.w, doc.h);
    drawText(ctx, p.x, p.y);
    if (latest.current.opts.crisp) sharpen(work);
    hoverHook.current = { layerId: layer.id, work, alpha: 1, erase: false };
    invalidate();
  }

  function doText(p) {
    const layer = target();
    if (!layer || !latest.current.opts.text) return;
    beginEdit(layer);
    const { work } = canvases();
    const ctx = ctxOf(work);
    ctx.clearRect(0, 0, doc.w, doc.h);
    drawText(ctx, p.x, p.y);
    if (latest.current.opts.crisp) sharpen(work);
    commitWork(doc, layer, work, 1, false);
    useColor(latest.current.colors.fg);
    changed();
  }

  // ---- moving things around

  function startMove(p) {
    const layer = target();
    if (!layer) return;
    if (layer.type === 'image') {
      for (const h of handleSpots(layer, view.current)) {
        if (Math.abs(h.x - p.sx) <= 8 && Math.abs(h.y - p.sy) <= 8) {
          pushUndo(doc);
          gesture.current = { type: 'resize', layer, handle: h.id, start: p, orig: { x: layer.x, y: layer.y, w: layer.w, h: layer.h } };
          return;
        }
      }
      pushUndo(doc);
      gesture.current = { type: 'moveImage', layer, start: p, orig: { x: layer.x, y: layer.y } };
      return;
    }
    // pixels (the selection, or the whole layer) are lifted, dragged and put down again where the pointer lets go
    pushUndo(doc);
    const float = lift(doc, layer);
    gesture.current = { type: 'moveFloat', layer, float, start: p, dx: 0, dy: 0, hook: { layerId: layer.id, float: { canvas: float.canvas, x: float.x, y: float.y } } };
    invalidate();
  }

  function resizeImage(g, p, keepShape) {
    const o = g.orig;
    let left = o.x;
    let top = o.y;
    let right = o.x + o.w;
    let bottom = o.y + o.h;
    const dx = Math.round(p.fx - g.start.fx);
    const dy = Math.round(p.fy - g.start.fy);
    if (g.handle.includes('w')) left += dx;
    if (g.handle.includes('e')) right += dx;
    if (g.handle.includes('n')) top += dy;
    if (g.handle.includes('s')) bottom += dy;
    right = Math.max(right, left + 1);
    bottom = Math.max(bottom, top + 1);

    // a corner with shift held keeps the shape of the picture
    if (keepShape && g.handle.length === 2) {
      const ratio = o.w / o.h;
      const w = Math.max(right - left, Math.round((bottom - top) * ratio));
      const h = Math.max(Math.round(w / ratio), 1);
      if (g.handle.includes('w')) left = right - w;
      else right = left + w;
      if (g.handle.includes('n')) top = bottom - h;
      else bottom = top + h;
    }
    Object.assign(g.layer, { x: left, y: top, w: right - left, h: bottom - top });
  }

  // ---- commands from the buttons and the keyboard

  function doUndo() {
    if (undo(doc)) changed();
  }

  function doRedo() {
    if (redo(doc)) changed();
  }

  async function importFile(file) {
    if (!file || !file.type.startsWith('image/')) return say('That is not a picture file.');
    if (doc.layers.length >= MAX_LAYERS) return say(`You can have ${MAX_LAYERS} layers.`);
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      return say('That picture could not be opened.');
    }
    let source = bitmap;
    const big = Math.max(bitmap.width, bitmap.height);
    if (big > MAX_IMPORT) {
      source = makeCanvas(Math.round((bitmap.width * MAX_IMPORT) / big), Math.round((bitmap.height * MAX_IMPORT) / big));
      ctxOf(source).drawImage(bitmap, 0, 0, source.width, source.height);
    }
    pushUndo(doc);
    addImageLayer(doc, source, file.name.replace(/\.[^.]+$/, '').slice(0, 24) || undefined);
    setTool('move'); // ready to drag and stretch
    changed();
    say('Drag to move it, pull the handles to stretch it.');
  }

  function applySize(w, h, anchor, scale) {
    setSizeOpen(false);
    if (w === doc.w && h === doc.h) return;
    pushUndo(doc);
    resizeCanvas(doc, w, h, anchor, scale);
    changed();
  }

  function flip(axis) {
    const layer = target();
    if (!layer) return;
    pushUndo(doc);
    flipLayer(doc, layer, axis);
    changed();
  }

  function turn(dir) {
    const layer = target();
    if (!layer) return;
    pushUndo(doc);
    turnLayer(doc, layer, dir);
    changed();
  }

  function toLayer(cut) {
    const layer = activeLayer(doc);
    if (!doc.selection) return say('Select something first.');
    if (layer.type !== 'pixel') return say('Make the layer pixels first.');
    if (doc.layers.length >= MAX_LAYERS) return say(`You can have ${MAX_LAYERS} layers.`);
    pushUndo(doc);
    selectionToLayer(doc, cut);
    setTool('move');
    changed();
    say('Now you can move and stretch it.');
  }

  function selection(what) {
    pushUndo(doc);
    if (what === 'all') selectAll(doc);
    else if (what === 'invert') invertSelection(doc);
    else doc.selection = null;
    changed();
  }

  function clearPixels() {
    const layer = activeLayer(doc);
    if (!doc.selection || layer.type !== 'pixel') return;
    pushUndo(doc);
    clearSelectionPixels(doc, layer);
    changed();
  }

  function setOpt(name, value) {
    setOpts((o) => ({ ...o, [name]: value }));
  }

  const act = {
    select: (id) => {
      doc.active = id;
      changed();
    },
    toggle: (id) => {
      pushUndo(doc);
      const l = doc.layers.find((x) => x.id === id);
      l.visible = !l.visible;
      changed();
    },
    rename: (id, name) => {
      const l = doc.layers.find((x) => x.id === id);
      if (name.trim() && name !== l.name) {
        pushUndo(doc);
        l.name = name.trim().slice(0, 24);
      }
      bump();
    },
    add: () => {
      if (doc.layers.length >= MAX_LAYERS) return say(`You can have ${MAX_LAYERS} layers.`);
      pushUndo(doc);
      addLayer(doc);
      changed();
    },
    duplicate: () => {
      if (doc.layers.length >= MAX_LAYERS) return say(`You can have ${MAX_LAYERS} layers.`);
      pushUndo(doc);
      duplicateLayer(doc);
      changed();
    },
    remove: () => {
      pushUndo(doc);
      deleteLayer(doc);
      changed();
    },
    merge: () => {
      pushUndo(doc);
      mergeDown(doc);
      changed();
    },
    move: (dir) => {
      pushUndo(doc);
      moveLayer(doc, dir);
      changed();
    },
    opacityStart: () => pushUndo(doc),
    opacity: (value) => {
      activeLayer(doc).opacity = value;
      changed();
    },
    smooth: (on) => {
      pushUndo(doc);
      activeLayer(doc).smooth = on;
      changed();
    },
    rasterize: () => {
      pushUndo(doc);
      rasterize(doc, activeLayer(doc));
      setTool('brush');
      changed();
    },
    fit: (mode) => {
      const layer = activeLayer(doc);
      pushUndo(doc);
      const sw = layer.source.width;
      const sh = layer.source.height;
      if (mode === 'stretch') Object.assign(layer, { x: 0, y: 0, w: doc.w, h: doc.h });
      else {
        const k = mode === 'fit' ? Math.min(doc.w / sw, doc.h / sh) : Math.max(doc.w / sw, doc.h / sh);
        layer.w = Math.max(Math.round(sw * k), 1);
        layer.h = Math.max(Math.round(sh * k), 1);
        layer.x = Math.round((doc.w - layer.w) / 2);
        layer.y = Math.round((doc.h - layer.h) / 2);
      }
      changed();
    },
  };

  // ---- the keyboard

  function onKey(e) {
    if (e.target.closest && e.target.closest('input, textarea, select')) return;
    if (sizeOpen) return;
    const key = e.key.toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;

    if (e.type === 'keyup') {
      if (key === ' ') spaceDown.current = false;
      return;
    }
    if (key === ' ') {
      spaceDown.current = true;
      e.preventDefault();
      return;
    }
    if (ctrl && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) doRedo();
      else doUndo();
    } else if (ctrl && key === 'y') {
      e.preventDefault();
      doRedo();
    } else if (ctrl && key === 'a') {
      e.preventDefault();
      selection('all');
    } else if (ctrl && key === 'd') {
      e.preventDefault();
      selection('none');
    } else if (ctrl && key === 'j') {
      e.preventDefault();
      toLayer(e.shiftKey);
    } else if (!ctrl && (key === 'delete' || key === 'backspace')) {
      e.preventDefault();
      clearPixels();
    } else if (!ctrl && SHORTCUTS[key]) {
      hoverHook.current = null;
      setTool(SHORTCUTS[key]);
    } else if (!ctrl && key === 'x') {
      setColors((c) => ({ fg: c.bg, bg: c.fg }));
    } else if (key === '[') setOpt('size', Math.max(latest.current.opts.size - 1, 1));
    else if (key === ']') setOpt('size', Math.min(latest.current.opts.size + 1, 64));
    else if (key === '=' || key === '+') zoomBy(1);
    else if (key === '-') zoomBy(-1);
  }

  function onWheel(e) {
    e.preventDefault();
    const box = stageRef.current.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1 : -1, e.clientX - box.left, e.clientY - box.top);
  }

  latest.current = { tool, opts, colors, grid, backdrop, frame, onKey, onWheel, redraw };

  useEffect(() => {
    const down = (e) => latest.current.onKey(e);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', down);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', down);
    };
  }, []);

  // the stage fills its box, and the picture is centered the first time
  useEffect(() => {
    const stage = stageRef.current;
    const wrap = wrapRef.current;
    const wheel = (e) => latest.current.onWheel(e);
    stage.addEventListener('wheel', wheel, { passive: false });
    const watch = new ResizeObserver(() => {
      stage.width = wrap.clientWidth;
      stage.height = wrap.clientHeight;
      if (!fitted.current && wrap.clientWidth > 0) {
        fitted.current = true;
        fit();
      }
      requestDraw();
    });
    watch.observe(wrap);
    canvases();
    return () => {
      stage.removeEventListener('wheel', wheel);
      watch.disconnect();
    };
  }, []);

  useEffect(() => {
    hoverHook.current = null;
    invalidate();
  }, [tool, grid, backdrop, frame && frame.bg]);

  useEffect(() => {
    invalidate();
  }, [doc.w, doc.h]);

  useImperativeHandle(ref, () => ({
    // the finished picture as a base64 png, or null if nothing was drawn
    exportPng() {
      const canvas = flatten(doc);
      return isBlank(canvas) ? null : canvas.toDataURL('image/png').split(',')[1];
    },
  }));

  // ---- the screen

  const layer = activeLayer(doc);
  const hint = {
    select: 'Drag a box. Shift adds to the selection, Alt takes away. Click to drop it.',
    lasso: 'Draw around what you want. Shift adds, Alt takes away.',
    wand: 'Click a color to select everything like it.',
    move: layer.type === 'image' ? 'Drag to move. Pull the white squares to stretch (Shift keeps the shape).' : 'Drag to move the selection, or the whole layer if nothing is selected.',
    picker: 'Click to copy a color. Right-click sets the back color.',
    hand: 'Drag to move around. Hold Space with any tool to do the same.',
  }[tool];

  return (
    <div
      className="studio"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        importFile(e.dataTransfer.files[0]);
      }}
    >
      <div className="studio-menu">
        <span className="studio-group">
          <button type="button" className="tab" onClick={doUndo} disabled={doc.undo.length === 0}>Undo</button>
          <button type="button" className="tab" onClick={doRedo} disabled={doc.redo.length === 0}>Redo</button>
        </span>
        <span className="studio-group">
          <button type="button" className="tab" onClick={() => fileRef.current.click()}>Add image</button>
          <button type="button" className="tab" onClick={() => setSizeOpen(true)}>Canvas size</button>
          <span className="fine">{doc.w} x {doc.h}</span>
        </span>
        <span className="studio-group">
          <button type="button" className="tab" onClick={() => flip('h')} title="Flip the layer or selection left to right">Flip H</button>
          <button type="button" className="tab" onClick={() => flip('v')} title="Flip up to down">Flip V</button>
          <button type="button" className="tab" onClick={() => turn(-1)}>Turn left</button>
          <button type="button" className="tab" onClick={() => turn(1)}>Turn right</button>
        </span>
        <span className="studio-group">
          <button type="button" className="tab" onClick={() => selection('all')}>Select all</button>
          <button type="button" className="tab" onClick={() => selection('none')} disabled={!doc.selection}>Deselect</button>
          <button type="button" className="tab" onClick={() => selection('invert')}>Invert</button>
          <button type="button" className="tab" onClick={() => toLayer(false)} disabled={!doc.selection} title="Copy the selection onto its own layer (Ctrl+J)">Copy to layer</button>
          <button type="button" className="tab" onClick={() => toLayer(true)} disabled={!doc.selection} title="Move the selection onto its own layer (Ctrl+Shift+J)">Cut to layer</button>
        </span>
        <span className="studio-group studio-zoom">
          <button type="button" className="tab" onClick={() => zoomBy(-1)} aria-label="Zoom out">-</button>
          <span className="fine zoom-text">{zoomText}</span>
          <button type="button" className="tab" onClick={() => zoomBy(1)} aria-label="Zoom in">+</button>
          <button type="button" className="tab" onClick={fit}>Fit</button>
          <button type="button" className={grid ? 'tab on' : 'tab'} onClick={() => setGrid(!grid)}>Grid</button>
          {frame && (
            <button type="button" className={backdrop ? 'tab on' : 'tab'} onClick={() => setBackdrop(!backdrop)} title="Show the rank color behind your art">Rank color</button>
          )}
        </span>
      </div>

      <div className="studio-opts">
        {(tool === 'brush' || tool === 'eraser' || SHAPES.includes(tool)) && <Slider label="Size" value={opts.size} min={1} max={64} onChange={(v) => setOpt('size', v)} />}
        {(tool === 'brush' || tool === 'eraser' || SHAPES.includes(tool)) && (
          <Choice value={opts.round ? 'round' : 'square'} options={[['square', 'Square'], ['round', 'Round']]} onChange={(v) => setOpt('round', v === 'round')} />
        )}
        {(PAINTERS.includes(tool) || tool === 'fill' || tool === 'gradient') && <Slider label="Opacity" value={opts.opacity} min={1} max={100} onChange={(v) => setOpt('opacity', v)} />}
        {(tool === 'rect' || tool === 'oval') && <Choice value={opts.shape} options={[['outline', 'Outline'], ['filled', 'Filled'], ['both', 'Both']]} onChange={(v) => setOpt('shape', v)} />}
        {(tool === 'fill' || tool === 'wand') && <Slider label="Tolerance" value={opts.tolerance} min={0} max={255} onChange={(v) => setOpt('tolerance', v)} />}
        {(tool === 'fill' || tool === 'wand') && (
          <label className="studio-check">
            <input type="checkbox" checked={opts.contiguous} onChange={(e) => setOpt('contiguous', e.target.checked)} /> Touching only
          </label>
        )}
        {tool === 'fill' && (
          <label className="studio-check">
            <input type="checkbox" checked={opts.merged} onChange={(e) => setOpt('merged', e.target.checked)} /> Look at all layers
          </label>
        )}
        {tool === 'gradient' && (
          <Choice value={opts.gradient} options={[['fg-bg', 'Front to back'], ['fg-clear', 'Front to clear'], ['radial', 'Round']]} onChange={(v) => setOpt('gradient', v)} />
        )}
        {tool === 'text' && (
          <>
            <input type="text" className="text-input" maxLength={40} value={opts.text} onChange={(e) => setOpt('text', e.target.value)} aria-label="Text" />
            <Slider label="Size" value={opts.textSize} min={6} max={96} onChange={(v) => setOpt('textSize', v)} />
            <Choice value={opts.font} options={FONTS.map(([name], i) => [i, name])} onChange={(v) => setOpt('font', v)} />
            <label className="studio-check">
              <input type="checkbox" checked={opts.crisp} onChange={(e) => setOpt('crisp', e.target.checked)} /> Sharp edges
            </label>
          </>
        )}
        {PAINTERS.includes(tool) && (
          <Choice label="Mirror" value={opts.mirror} options={[['none', 'Off'], ['h', 'Left-right'], ['v', 'Up-down'], ['both', 'Both']]} onChange={(v) => setOpt('mirror', v)} />
        )}
        {hint && <span className="fine studio-hint">{hint}</span>}
        {note && <span className="studio-note">{note}</span>}
      </div>

      <div className="studio-main">
        <div className="studio-tools">
          {TOOLS.map(([id, name, key]) => (
            <button key={id} type="button" className={tool === id ? 'tool on' : 'tool'} onClick={() => setTool(id)} title={`${name} (${key})`}>
              <span>{name}</span>
              <small>{key}</small>
            </button>
          ))}
        </div>

        <div className="studio-stage" ref={wrapRef}>
          <canvas
            ref={stageRef}
            className={`stage-canvas tool-${tool}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => {
              hover.current = null;
              hoverHook.current = null;
              invalidate();
            }}
            onContextMenu={(e) => e.preventDefault()}
          />
        </div>

        <div className="studio-side">
          <ColorPanel colors={colors} setColors={setColors} recent={recent} />
          <LayersPanel doc={doc} act={act} />
          <PreviewPanel doc={doc} frame={frame} previews={previews} />
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        hidden
        onChange={(e) => {
          importFile(e.target.files[0]);
          e.target.value = '';
        }}
      />
      {sizeOpen && <SizeModal doc={doc} onApply={applySize} onCancel={() => setSizeOpen(false)} />}
    </div>
  );
});

export default Studio;
