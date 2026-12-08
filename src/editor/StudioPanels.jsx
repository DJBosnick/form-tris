import { useEffect, useRef, useState } from 'react';
import { LIMITS, clampSize } from './doc.js';

export const PALETTE = [
  '#000000', '#3d3d47', '#8b8b99', '#ffffff', '#ef4444', '#911d1d', '#fb923c', '#a8520f',
  '#facc15', '#9a7c06', '#4ade80', '#1f8c4a', '#22d3ee', '#0e8196', '#3b82f6', '#1a4aa0',
  '#a855f7', '#6b25b0', '#f472b6', '#9d2a63', '#7c4a1e', '#c68642', '#e8b98a', '#f5deb3',
];

// the two colors: the one you draw with and the one behind it, plus the palette and the last colors used
export function ColorPanel({ colors, setColors, recent }) {
  const hex = /^#[0-9a-fA-F]{6}$/;
  const [text, setText] = useState(colors.fg);
  useEffect(() => setText(colors.fg), [colors.fg]);

  function pick(e, color) {
    e.preventDefault();
    if (e.type === 'contextmenu' || e.shiftKey) setColors({ ...colors, bg: color });
    else setColors({ ...colors, fg: color });
  }

  function swatch(color) {
    return (
      <button key={color} type="button" className="swatch" style={{ background: color }} title={color} onClick={(e) => pick(e, color)} onContextMenu={(e) => pick(e, color)} aria-label={color} />
    );
  }

  return (
    <div className="box studio-box">
      <h3 className="box-title">Color</h3>
      <div className="studio-colors">
        <div className="color-pair">
          <label className="color-back" title="Back color">
            <input type="color" value={colors.bg} onChange={(e) => setColors({ ...colors, bg: e.target.value })} />
          </label>
          <label className="color-front" title="Front color, the one you draw with">
            <input type="color" value={colors.fg} onChange={(e) => setColors({ ...colors, fg: e.target.value })} />
          </label>
        </div>
        <button type="button" className="tab" onClick={() => setColors({ fg: colors.bg, bg: colors.fg })} title="Swap (X)">Swap</button>
        <input
          type="text"
          className="hex-input"
          maxLength={7}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (hex.test(e.target.value)) setColors({ ...colors, fg: e.target.value.toLowerCase() });
          }}
          aria-label="Color code"
        />
      </div>
      <div className="swatches">{PALETTE.map(swatch)}</div>
      {recent.length > 0 && <div className="swatches recent">{recent.map(swatch)}</div>}
      <p className="fine">Click a color to draw with it. Shift-click or right-click sets the back color.</p>
    </div>
  );
}

// one small picture of a layer
function Thumb({ layer, w, h }) {
  const ref = useRef(null);
  useEffect(() => {
    const ctx = ref.current.getContext('2d');
    ctx.clearRect(0, 0, 36, 36);
    const scale = Math.min(36 / w, 36 / h);
    const dw = w * scale;
    const dh = h * scale;
    ctx.imageSmoothingEnabled = false;
    const at = [(36 - dw) / 2, (36 - dh) / 2, dw, dh];
    if (layer.type === 'pixel') ctx.drawImage(layer.canvas, ...at);
    else ctx.drawImage(layer.source, at[0] + layer.x * scale, at[1] + layer.y * scale, layer.w * scale, layer.h * scale);
  });
  return <canvas ref={ref} width={36} height={36} className="layer-thumb" />;
}

export function LayersPanel({ doc, act }) {
  const [renaming, setRenaming] = useState(null);
  const layer = doc.layers.find((l) => l.id === doc.active);

  return (
    <div className="box studio-box">
      <h3 className="box-title">Layers</h3>
      <ul className="layer-list">
        {[...doc.layers].reverse().map((l) => (
          <li key={l.id} className={l.id === doc.active ? 'layer on' : 'layer'} onClick={() => act.select(l.id)}>
            <button
              type="button"
              className={l.visible ? 'eye on' : 'eye'}
              title={l.visible ? 'Hide layer' : 'Show layer'}
              onClick={(e) => {
                e.stopPropagation();
                act.toggle(l.id);
              }}
              aria-label="Show or hide layer"
            />
            <Thumb layer={l} w={doc.w} h={doc.h} />
            {renaming === l.id ? (
              <input
                type="text"
                className="layer-name-edit"
                autoFocus
                maxLength={24}
                defaultValue={l.name}
                onClick={(e) => e.stopPropagation()}
                onBlur={(e) => {
                  act.rename(l.id, e.target.value);
                  setRenaming(null);
                }}
                onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
              />
            ) : (
              <span className="layer-name" onDoubleClick={() => setRenaming(l.id)} title="Double-click to rename">
                {l.name}
                {l.type === 'image' && <small> image</small>}
              </span>
            )}
          </li>
        ))}
      </ul>

      <div className="studio-buttons">
        <button type="button" className="tab" onClick={act.add} title="New layer">New</button>
        <button type="button" className="tab" onClick={act.duplicate}>Copy</button>
        <button type="button" className="tab" onClick={act.merge} disabled={doc.layers[0].id === doc.active}>Merge down</button>
        <button type="button" className="tab" onClick={() => act.move(1)}>Up</button>
        <button type="button" className="tab" onClick={() => act.move(-1)}>Down</button>
        <button type="button" className="tab" onClick={act.remove}>Delete</button>
      </div>

      <label className="studio-slider">
        <span className="fine">Layer opacity {Math.round(layer.opacity * 100)}%</span>
        <input type="range" min="0" max="100" value={Math.round(layer.opacity * 100)} onPointerDown={act.opacityStart} onChange={(e) => act.opacity(Number(e.target.value) / 100)} />
      </label>

      {layer.type === 'image' && (
        <div className="studio-buttons">
          <button type="button" className="tab" onClick={() => act.fit('stretch')} title="Stretch over the whole canvas">Stretch</button>
          <button type="button" className="tab" onClick={() => act.fit('fit')} title="Keep the shape, fit inside the canvas">Fit</button>
          <button type="button" className="tab" onClick={() => act.fit('fill')} title="Keep the shape, cover the canvas">Fill</button>
          <button type="button" className="tab" onClick={act.rasterize} title="Turn into pixels so you can paint on it">Make pixels</button>
          <label className="studio-check">
            <input type="checkbox" checked={layer.smooth} onChange={(e) => act.smooth(e.target.checked)} /> Smooth
          </label>
        </div>
      )}
    </div>
  );
}

// how the result looks where it will be used
export function PreviewPanel({ doc, frame, previews }) {
  const rank = doc.kind === 'rank';
  const style = frame ? { background: frame.bg, borderColor: frame.border } : undefined;
  return (
    <div className="box studio-box">
      <h3 className="box-title">Preview</h3>
      {rank ? (
        <div className="studio-preview rank">
          <span className="badge cosmetic" style={style}>
            <canvas ref={(el) => (previews.current[0] = el)} width={doc.w} height={doc.h} className={doc.w > 128 ? 'rank-image smooth' : 'rank-image'} />
          </span>
          <span className="badge cosmetic big" style={style}>
            <canvas ref={(el) => (previews.current[1] = el)} width={doc.w} height={doc.h} className={doc.w > 128 ? 'rank-image smooth' : 'rank-image'} />
          </span>
        </div>
      ) : (
        <div className="studio-preview">
          {[96, 48, 24].map((size, i) => (
            <canvas key={size} ref={(el) => (previews.current[i] = el)} width={doc.w} height={doc.h} className={doc.w > 128 ? 'avatar smooth' : 'avatar'} style={{ width: size, height: size }} />
          ))}
        </div>
      )}
    </div>
  );
}

const ANCHORS = [0, 1, 2];

// canvas size: crop or extend around an anchor, or stretch everything to the new size
export function SizeModal({ doc, onApply, onCancel }) {
  const lim = LIMITS[doc.kind];
  const [width, setWidth] = useState(String(doc.w));
  const [height, setHeight] = useState(String(doc.h));
  const [anchor, setAnchor] = useState([1, 1]);
  const [scale, setScale] = useState(false);

  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape') onCancel();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const [w, h] = clampSize(doc.kind, width, lim.square ? width : height);

  return (
    <div className="modal-back">
      <form
        className="modal shop studio-modal"
        onSubmit={(e) => {
          e.preventDefault();
          onApply(w, h, anchor, scale);
        }}
      >
        <h2 className="modal-head">Canvas size</h2>
        <div className="modal-body">
          <p className="fine">
            {lim.square
              ? `Pictures are square, from ${lim.minW} to ${lim.maxW} pixels.`
              : `Ranks go from ${lim.minW}x${lim.minH} to ${lim.maxW}x${lim.maxH} pixels.`}
          </p>
          <div className="size-presets">
            {lim.sizes.map((s) => {
              const [pw, ph] = Array.isArray(s) ? s : [s, s];
              return (
                <button key={`${pw}x${ph}`} type="button" className="tab" onClick={() => { setWidth(String(pw)); setHeight(String(ph)); }}>
                  {lim.square ? pw : `${pw}x${ph}`}
                </button>
              );
            })}
          </div>
          <div className="size-fields">
            <label>
              <span className="fine">{lim.square ? 'Size' : 'Width'}</span>
              <input type="number" min={lim.minW} max={lim.maxW} value={width} onChange={(e) => setWidth(e.target.value)} />
            </label>
            {!lim.square && (
              <label>
                <span className="fine">Height</span>
                <input type="number" min={lim.minH} max={lim.maxH} value={height} onChange={(e) => setHeight(e.target.value)} />
              </label>
            )}
          </div>
          <p className="fine">New size: {w} x {h}</p>

          <div className="size-mode">
            <button type="button" className={!scale ? 'tab on' : 'tab'} onClick={() => setScale(false)}>Crop or extend</button>
            <button type="button" className={scale ? 'tab on' : 'tab'} onClick={() => setScale(true)}>Stretch picture</button>
          </div>
          {!scale && (
            <div className="anchor-grid" title="Where your picture sits on the new canvas">
              {ANCHORS.map((y) => ANCHORS.map((x) => (
                <button key={`${x}${y}`} type="button" className={anchor[0] === x && anchor[1] === y ? 'anchor on' : 'anchor'} onClick={() => setAnchor([x, y])} aria-label="Anchor" />
              )))}
            </div>
          )}
          <div className="modal-buttons">
            <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
            <button type="submit" className="btn">Resize</button>
          </div>
        </div>
      </form>
    </div>
  );
}
