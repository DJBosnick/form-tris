import { useEffect, useRef } from 'react';
import { useSand, SAND_CANVAS } from '../game/useSand.js';
import { drawSandPiece } from '../game/sandDraw.js';
import { MAX_INCOMING } from '../game/sand.js';
import { MODES, LOBBY_KINDS } from '../game/constants.js';
import { formatTime } from '../format.js';
import { Stat } from './GameScreen.jsx';
import Timer from './Timer.jsx';
import TouchPad from './TouchPad.jsx';

// one upcoming piece, or the one on hold
function SandPieceBox({ piece, dim }) {
  const ref = useRef(null);

  useEffect(() => {
    drawSandPiece(ref.current.getContext('2d'), piece, 100, 70);
  }, [piece ? `${piece.type}${piece.color}` : '']);

  return <canvas ref={ref} width={100} height={70} className={dim ? 'piece-box dim' : 'piece-box'} />;
}

// the board with its popups and the countdown. result and paused overlays are put inside it by the caller
function Board({ canvasRef, boxRef, hud, popups, removePopup, children }) {
  return (
    <div className="board-box sand-box" ref={boxRef}>
      <canvas ref={canvasRef} width={SAND_CANVAS.width} height={SAND_CANVAS.height} />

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

// how much rain is waiting to fall on you
function RainMeter({ count }) {
  return (
    <div className="meter danger" title={`Rain coming: ${count}`}>
      <div className="meter-fill" style={{ height: `${Math.min(count / (MAX_INCOMING / 2), 1) * 100}%` }} />
    </div>
  );
}

function SidePieces({ hud }) {
  return (
    <div className="side">
      <div className="box">
        <h3 className="box-title">Hold</h3>
        <SandPieceBox piece={hud.hold} dim={!hud.canHold} />
      </div>
      <div className="box">
        <h3 className="box-title">Next</h3>
        <div className="next-list">
          {hud.next.map((piece, i) => (
            <SandPieceBox key={i} piece={piece} />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function SandScreen({ roundId, costText, onPlayAgain, onQuit, onScore }) {
  const { canvasRef, boxRef, hud, popups, removePopup, paused, togglePause, result, getTime } = useSand(roundId, onScore);

  let bestText = '';
  if (result && result.best) {
    const value = result.best.best.toLocaleString();
    bestText = result.best.isNew ? `New personal best: ${value}` : `Personal best: ${value}`;
  }

  return (
    <div className="game sand">
      <div className="side">
        <div className="box stats">
          <Stat big label="Score" value={hud.score.toLocaleString()} />
          <Stat label="Grains" value={hud.cleared.toLocaleString()} />
          <Stat label="Level" value={hud.level} />
          <Stat label="Time" value={<Timer getTime={getTime} />} />
        </div>

        <div className="chips">
          <span className={hud.chain >= 2 ? 'chip on combo' : 'chip combo'}>{hud.chain >= 2 ? `${hud.chain} chain` : 'Chain'}</span>
          {hud.incoming > 0 && <span className="chip on combo">Rain {hud.incoming}</span>}
        </div>

        <button className="btn small ghost pause" onClick={togglePause}>
          Pause
        </button>
      </div>

      <div className="board-wrap">
        <div className="mode-tag">{MODES.sand.name}</div>

        <div className="board-row">
          <RainMeter count={hud.incoming} />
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
                    <dt>Grains</dt>
                    <dd>{result.cleared.toLocaleString()}</dd>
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

        <p className="hint">Arrows move · Up/X rotate · Z back · Space drop · C hold · Esc pause · Pieces turn to sand. Connect one color from wall to wall to clear it</p>
      </div>

      <SidePieces hud={hud} />
      <TouchPad />
    </div>
  );
}

// a Sandtris Battle. the boards of the other players sit on both sides, like in the other matches
export function SandMatch({ socket, seed, kind, alive, total, kos, place, left, right, aimBar, onLeave, onSpectate }) {
  const versus = useRef({ socket, seed }).current;
  const { canvasRef, boxRef, hud, popups, removePopup, result, getTime } = useSand(null, null, versus);
  const out = place !== undefined || result;

  return (
    <div className="game versus sand">
      {left}

      <div className="side">
        <div className="box stats">
          <Stat big label="Score" value={hud.score.toLocaleString()} />
          <Stat label="Grains" value={hud.cleared.toLocaleString()} />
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
          <RainMeter count={hud.incoming} />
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

        <p className="hint">Arrows move · Up/X rotate · Space drop · C hold · 1-3 aim · click a board to target it. Chains send rain.</p>
      </div>

      <SidePieces hud={hud} />
      {right}
      <TouchPad />
    </div>
  );
}
