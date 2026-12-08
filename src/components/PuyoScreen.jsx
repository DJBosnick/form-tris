import { useEffect, useRef } from 'react';
import { usePuyo, PUYO_CANVAS } from '../game/usePuyo.js';
import { drawPairPreview, drawIncoming, INCOMING_H } from '../game/puyoDraw.js';
import { MODES, LOBBY_KINDS } from '../game/constants.js';
import { formatTime } from '../format.js';
import { Stat } from './GameScreen.jsx';
import Timer from './Timer.jsx';
import TouchPad from './TouchPad.jsx';

// one upcoming pair
function PairBox({ pair }) {
  const ref = useRef(null);

  useEffect(() => {
    // the sheet may still be loading on the first frame, so draw again a moment later
    const draw = () => drawPairPreview(ref.current.getContext('2d'), pair, 100, 90);
    draw();
    const id = setTimeout(draw, 300);
    return () => clearTimeout(id);
  }, [pair ? `${pair[0]}${pair[1]}` : '']);

  return <canvas ref={ref} width={100} height={90} className="piece-box" />;
}

// the nuisance waiting to come down, shown above the board
function IncomingBar({ count }) {
  const ref = useRef(null);

  useEffect(() => {
    const draw = () => drawIncoming(ref.current.getContext('2d'), count, 330);
    draw();
    const id = setTimeout(draw, 300); // the sheet may still be loading
    return () => clearTimeout(id);
  }, [count]);

  return <canvas ref={ref} className="incoming-bar" width={330} height={INCOMING_H} title="Nuisance coming" />;
}

// the board with its popups and the countdown. result and paused overlays are put inside it by the caller
function Board({ canvasRef, boxRef, hud, popups, removePopup, children }) {
  return (
    <div className="board-box" ref={boxRef}>
      <IncomingBar count={hud.incoming} />
      <canvas ref={canvasRef} width={PUYO_CANVAS.width} height={PUYO_CANVAS.height} />

      <div className="popups">
        {popups.map((p) => (
          <div key={p.id} className={`popup ${p.kind}`} onAnimationEnd={() => removePopup(p.id)}>
            {p.text}
          </div>
        ))}
      </div>

      {hud.state === 'countdown' && (
        <div className="overlay clear-bg">
          <div className="count" key={hud.count}>
            {hud.count}
          </div>
        </div>
      )}
      {children}
    </div>
  );
}

export default function PuyoScreen({ roundId, costText, onPlayAgain, onQuit, onScore }) {
  const { canvasRef, boxRef, hud, popups, removePopup, paused, togglePause, result, getTime } = usePuyo(roundId, onScore);

  let bestText = '';
  if (result && result.best) {
    const value = result.best.best.toLocaleString();
    bestText = result.best.isNew ? `New personal best: ${value}` : `Personal best: ${value}`;
  }

  return (
    <div className="game puyo">
      <div className="side">
        <div className="box stats">
          <Stat big label="Score" value={hud.score.toLocaleString()} />
          <Stat label="Puyos" value={hud.cleared} />
          <Stat label="Level" value={hud.level} />
          <Stat label="Time" value={<Timer getTime={getTime} />} />
        </div>

        <div className="chips">
          <span className={hud.chain >= 2 ? 'chip on combo' : 'chip combo'}>{hud.chain >= 2 ? `${hud.chain} chain` : 'Chain'}</span>
        </div>

        <button className="btn small ghost pause" onClick={togglePause}>
          Pause
        </button>
      </div>

      <div className="board-wrap">
        <div className="mode-tag">{MODES.puyo.name}</div>

        <div className="board-row">
          <Board canvasRef={canvasRef} boxRef={boxRef} hud={hud} popups={popups} removePopup={removePopup}>
            {paused && (
              <div className="overlay">
                <h2 className="overlay-title">Paused</h2>
                <button className="btn" onClick={togglePause}>
                  Resume
                </button>
                <button className="btn ghost" onClick={onQuit}>
                  Quit to menu
                </button>
              </div>
            )}

            {result && (
              <div className="overlay">
                <h2 className="overlay-title lose">Game over</h2>
                <dl className="result-stats">
                  <div>
                    <dt>Score</dt>
                    <dd>{result.score.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Puyos</dt>
                    <dd>{result.cleared}</dd>
                  </div>
                  <div>
                    <dt>Best chain</dt>
                    <dd>{result.maxChain}</dd>
                  </div>
                  <div>
                    <dt>Time</dt>
                    <dd>{formatTime(result.time)}</dd>
                  </div>
                </dl>
                {bestText && <p className="best-line">{bestText}</p>}
                {result.rank && <p className="best-line">Leaderboard rank: #{result.rank}</p>}
                {result.rankError && <p className="error">{result.rankError}</p>}
                <button className="btn" onClick={onPlayAgain}>
                  Play again
                  <small className="btn-cost">{costText}</small>
                </button>
                <button className="btn ghost" onClick={onQuit}>
                  Menu
                </button>
              </div>
            )}
          </Board>
        </div>

        <p className="hint">Arrows move · Up/X rotate · Z back · Space quick drop · Esc pause · Connect 4 or more of a color to pop them. Chains cancel the nuisance coming down</p>
      </div>

      <div className="side">
        <div className="box">
          <h3 className="box-title">Next</h3>
          <div className="next-list">
            {hud.next.map((pair, i) => (
              <PairBox key={i} pair={pair} />
            ))}
          </div>
        </div>
      </div>

      <TouchPad />
    </div>
  );
}

// a Puyo Battle. the boards of the other players sit on both sides, like in the Tetris matches
export function PuyoMatch({ socket, seed, kind, alive, total, kos, place, left, right, aimBar, onLeave, onSpectate }) {
  const versus = useRef({ socket, seed }).current;
  const { canvasRef, boxRef, hud, popups, removePopup, result, getTime } = usePuyo(null, null, versus);
  const out = place !== undefined || result;

  return (
    <div className="game versus puyo">
      {left}

      <div className="side">
        <div className="box stats">
          <Stat big label="Score" value={hud.score.toLocaleString()} />
          <Stat label="Puyos" value={hud.cleared} />
          <Stat label="Level" value={hud.level} />
          <Stat label="Alive" value={`${alive}/${total}`} />
          <Stat label="KOs" value={kos} />
          <Stat label="Time" value={<Timer getTime={getTime} />} />
        </div>

        {aimBar}

        <button className="btn small ghost pause" onClick={onLeave}>
          Leave
        </button>
      </div>

      <div className="board-wrap">
        <div className="mode-tag">{LOBBY_KINDS[kind].name}</div>

        <div className="board-row">
          <div className="meter danger" title="Nuisance coming">
            <div className="meter-fill" style={{ height: `${Math.min(hud.incoming / 30, 1) * 100}%` }} />
          </div>

          <Board canvasRef={canvasRef} boxRef={boxRef} hud={hud} popups={popups} removePopup={removePopup}>
            {out && (
              <div className="overlay">
                <h2 className="overlay-title lose">{place ? `Out! #${place}` : 'Game over'}</h2>
                <dl className="result-stats">
                  <div>
                    <dt>Score</dt>
                    <dd>{hud.score.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Best chain</dt>
                    <dd>{hud.maxChain}</dd>
                  </div>
                  <div>
                    <dt>KOs</dt>
                    <dd>{kos}</dd>
                  </div>
                </dl>
                <button className="btn" onClick={onSpectate}>
                  Spectate
                </button>
                <button className="btn ghost" onClick={onLeave}>
                  Leave
                </button>
              </div>
            )}
          </Board>
        </div>

        <p className="hint">Arrows move · Up/X rotate · Z back · Space quick drop · 1-3 aim · click a board to target it. Chains send nuisance.</p>
      </div>

      <div className="side">
        <div className="box">
          <h3 className="box-title">Next</h3>
          <div className="next-list">
            {hud.next.map((pair, i) => (
              <PairBox key={i} pair={pair} />
            ))}
          </div>
        </div>
      </div>

      {right}
      <TouchPad />
    </div>
  );
}
