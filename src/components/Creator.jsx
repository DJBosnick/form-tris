import { useRef, useState } from 'react';
import Studio from '../editor/Studio.jsx';
import BuyModal from './BuyModal.jsx';
import { submitCustom } from '../api.js';

// the creator: draw or edit a profile picture or a rank in the studio, or make a rank from text and colors
export default function Creator({ prices, onDone }) {
  const [kind, setKind] = useState('picture');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [bg, setBg] = useState('#a855f7');
  const [color, setColor] = useState('#000000');
  const [border, setBorder] = useState('#a855f7');
  const [mode, setMode] = useState('text'); // rank: made from text and colors, or from art
  const [error, setError] = useState('');
  const [warning, setWarning] = useState(false);
  const [paying, setPaying] = useState(false);
  const studio = useRef(null);

  const price = prices[kind];
  const useArt = kind === 'picture' || mode === 'art';

  // what gets sent: the drawing as a png
  function image() {
    return useArt && studio.current ? studio.current.exportPng() : undefined;
  }

  function ready() {
    setError('');
    if (kind === 'rank' && !title.trim()) return setError('Give your rank a name.');
    if (useArt && !image()) return setError(kind === 'picture' ? 'Draw something first.' : 'Draw some art for your rank first.');
    setWarning(true);
  }

  async function pay(pin, requestId) {
    await submitCustom({ kind, title, text, bg, color, border, image: image() }, pin, requestId);
    setPaying(false);
    setTitle('');
    setText('');
    onDone();
  }

  return (
    <div className="box creator">
      <h3 className="box-title">Create your own</h3>
      <div className="creator-row">
        <button type="button" className={kind === 'picture' ? 'tab on' : 'tab'} onClick={() => setKind('picture')}>Profile picture</button>
        <button type="button" className={kind === 'rank' ? 'tab on' : 'tab'} onClick={() => setKind('rank')}>Rank</button>
      </div>

      {kind === 'rank' && (
        <div className="creator-fields">
          <label>
            <span className="fine">Name</span>
            <input type="text" maxLength={24} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label>
            <span className="fine">Hover text</span>
            <input type="text" maxLength={80} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="creator-row">
            <button type="button" className={mode === 'text' ? 'tab on' : 'tab'} onClick={() => setMode('text')}>Text and colors</button>
            <button type="button" className={mode === 'art' ? 'tab on' : 'tab'} onClick={() => setMode('art')}>Pixel art or image</button>
          </div>
          <div className="creator-colors">
            <label><span className="fine">Background</span><input type="color" value={bg} onChange={(e) => setBg(e.target.value)} /></label>
            {mode === 'text' && <label><span className="fine">Text</span><input type="color" value={color} onChange={(e) => setColor(e.target.value)} /></label>}
            <label><span className="fine">Border</span><input type="color" value={border} onChange={(e) => setBorder(e.target.value)} /></label>
          </div>
          {mode === 'text' && (
            <div className="creator-preview">
              <span className="badge cosmetic big" style={{ background: bg, color, borderColor: border }}>{title || 'Your Rank'}</span>
            </div>
          )}
        </div>
      )}

      {/* the studio stays mounted while the rank is switched to text, so the drawing isn't lost */}
      {(kind === 'picture' || kind === 'rank') && (
        <div className="creator-studio" style={{ display: useArt ? 'block' : 'none' }}>
          <Studio key={kind} ref={studio} kind={kind} frame={kind === 'rank' ? { bg, border } : null} />
        </div>
      )}

      {kind === 'picture' && (
        <label className="field">
          <span className="fine">Name (optional)</span>
          <input type="text" maxLength={24} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
      )}

      {error && <p className="error">{error}</p>}
      <button type="button" className="btn" onClick={ready}>
        Submit for {price.toLocaleString()} DP
      </button>

      {warning && (
        <div className="modal-back">
          <div className="modal shop">
            <h2 className="modal-head">Before you pay</h2>
            <div className="modal-body">
              <p>
                Submitting costs <strong>{price.toLocaleString()} Digipogs</strong>. An admin checks every picture and rank by hand before it goes live.
              </p>
              <p>
                Anything inappropriate is rejected and <strong>you are not refunded</strong>. Not for any reason, so keep it clean.
              </p>
              <div className="modal-buttons">
                <button type="button" className="btn ghost" onClick={() => setWarning(false)}>Cancel</button>
                <button type="button" className="btn" onClick={() => { setWarning(false); setPaying(true); }}>I understand</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {paying && (
        <BuyModal
          title={kind === 'picture' ? 'Custom picture' : title}
          text="It is sent to the admins as soon as you pay."
          price={price}
          onPay={pay}
          onCancel={() => setPaying(false)}
        />
      )}
    </div>
  );
}
