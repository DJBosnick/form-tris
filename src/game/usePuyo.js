import { useEffect, useRef, useState } from 'react';
import { DAS, ARR } from './constants.js';
import { newPuyoGame, updatePuyo, movePair, rotatePair, hardDropPair, encodePuyoBoard, PUYO_COLS, PUYO_ROWS, PUYO_HIDDEN } from './puyo.js';
import { drawPuyoBoard, PUYO_CELL } from './puyoDraw.js';
import { submitScore } from '../api.js';
import { seededRandom } from './versus.js';
import { actionOf } from './keys.js';
import { saveBest } from './useGame.js';

export const PUYO_CANVAS = { width: PUYO_COLS * PUYO_CELL, height: (PUYO_ROWS - PUYO_HIDDEN) * PUYO_CELL };

// the same as useGame, but for puyo puyo. versus is only given in a Puyo Battle: { socket, seed }
export function usePuyo(roundId, onScore, versus) {
  const canvasRef = useRef(null);
  const boxRef = useRef(null);
  const gameRef = useRef(null);
  const pausedRef = useRef(false);
  const popupId = useRef(0);

  const [hud, setHud] = useState({ score: 0, cleared: 0, level: 1, next: [], count: 3, state: 'countdown', chain: 0, maxChain: 0, incoming: 0 });
  const [popups, setPopups] = useState([]);
  const [paused, setPaused] = useState(false);
  const [result, setResult] = useState(null);

  function togglePause() {
    const game = gameRef.current;
    if (!game || game.state !== 'playing' || versus) return;
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
  }

  function removePopup(id) {
    setPopups((list) => list.filter((p) => p.id !== id));
  }

  function getTime() {
    return gameRef.current ? gameRef.current.time : 0;
  }

  useEffect(() => {
    const game = newPuyoGame(versus ? 'versus' : 'normal', versus ? seededRandom(versus.seed) : undefined);
    const ctx = canvasRef.current.getContext('2d');
    const input = { dir: 0, das: 0, arr: 0, left: false, right: false };
    gameRef.current = game;
    pausedRef.current = false;
    let boardChanged = false;
    let wasBusy = false; // true while the board was settling or popping on the last frame
    let lastBoardSend = 0;

    function addPopup(text, kind) {
      popupId.current++;
      const popup = { id: popupId.current, text, kind };
      setPopups((list) => [...list.slice(-3), popup]);
    }

    function shake(kind) {
      const el = boxRef.current;
      el.classList.remove('shake-small', 'shake-big');
      void el.offsetWidth; // reading this forces a reflow so the animation can restart
      el.classList.add(kind);
    }

    function syncHud() {
      game.dirty = false;
      setHud({
        score: game.score,
        cleared: game.cleared,
        level: game.level,
        next: game.queue.slice(0, 2),
        count: game.count,
        state: game.state,
        chain: game.chain,
        maxChain: game.maxChain,
        incoming: game.incoming,
      });
    }

    function finish() {
      if (versus) {
        versus.socket.send({ type: 'dead' });
        setResult({ score: game.score, cleared: game.cleared, level: game.level, time: game.time, maxChain: game.maxChain });
        return;
      }

      const best = saveBest({ mode: 'puyo', score: game.score });
      setResult({ score: game.score, cleared: game.cleared, level: game.level, time: game.time, maxChain: game.maxChain, best });

      // the server decides what counts, same as the other modes. lines holds the puyos popped and combo the longest chain
      const stats = {
        score: game.score, lines: game.cleared, level: game.level, time: Math.round(game.time),
        combo: game.maxChain, perfects: game.perfects, tspins: 0, tetrises: 0, won: false,
      };
      submitScore(roundId, stats)
        .then((saved) => {
          setResult((r) => ({ ...r, rank: saved.rank }));
          onScore(saved);
        })
        .catch((err) => setResult((r) => ({ ...r, rankError: err.message })));
    }

    function handleEvents() {
      for (const e of game.events.splice(0)) {
        if (e.type === 'pop' && e.chain >= 2) {
          addPopup(`${e.chain} CHAIN!`, e.chain >= 5 ? 'tetris' : 'combo');
          shake(e.chain >= 4 ? 'shake-big' : 'shake-small');
        } else if (e.type === 'pop') {
          shake('shake-small');
        } else if (e.type === 'allclear') {
          addPopup('ALL CLEAR', 'perfect');
        } else if (e.type === 'nuisance') {
          shake('shake-big');
        } else if (e.type === 'levelup') {
          addPopup(`LEVEL ${e.level}`, 'level');
        } else if (e.type === 'go') {
          addPopup('GO!', 'go');
        } else if (e.type === 'attack') {
          versus.socket.send({ type: 'attack', lines: e.lines });
        } else if (e.type === 'gameover') {
          finish();
        }
      }
    }

    // left and right repeat on their own after a short delay
    function runHeldKeys(dt) {
      if (input.dir === 0) return;
      input.das += dt;
      if (input.das < DAS) return;
      input.arr += dt;
      while (input.arr >= ARR) {
        movePair(game, input.dir);
        input.arr -= ARR;
      }
    }

    function pressSide(dir) {
      input.dir = dir;
      input.das = 0;
      input.arr = 0;
      movePair(game, dir);
    }

    // the same keys as the other modes, hold does nothing here
    function onKeyDown(e) {
      const action = actionOf(e.code);
      if (!action) return;
      e.preventDefault();
      if (e.repeat) return;

      if (action === 'pause') {
        togglePause();
        return;
      }
      if (pausedRef.current) return;

      if (action === 'left') {
        input.left = true;
        pressSide(-1);
      } else if (action === 'right') {
        input.right = true;
        pressSide(1);
      } else if (action === 'softDrop') {
        game.softDrop = true;
      } else if (action === 'rotateCw') {
        rotatePair(game, 1);
      } else if (action === 'rotateCcw') {
        rotatePair(game, -1);
      } else if (action === 'rotate180') {
        rotatePair(game, 2);
      } else if (action === 'hardDrop') {
        hardDropPair(game);
      }
    }

    function onKeyUp(e) {
      const action = actionOf(e.code);
      if (action === 'left') {
        input.left = false;
        if (input.dir === -1) input.dir = input.right ? 1 : 0;
      } else if (action === 'right') {
        input.right = false;
        if (input.dir === 1) input.dir = input.left ? -1 : 0;
      } else if (action === 'softDrop') {
        game.softDrop = false;
      }
    }

    // alt-tabbing away pauses so you don't lose a game in the background
    function onBlur() {
      input.left = false;
      input.right = false;
      input.dir = 0;
      game.softDrop = false;
      if (!pausedRef.current) togglePause();
    }

    const stopListening = [];
    if (versus) {
      stopListening.push(
        versus.socket.on('garbage', (m) => {
          game.incoming += m.lines;
          game.dirty = true;
        })
      );
    }

    let last = performance.now();
    let rafId;

    function frame(now) {
      const dt = Math.min(now - last, 100);
      last = now;

      if (!pausedRef.current) {
        runHeldKeys(dt);
        updatePuyo(game, dt);
        handleEvents();
        if (game.phase !== 'drop' || wasBusy) boardChanged = true; // the board is still moving, or just stopped
        wasBusy = game.phase !== 'drop';
        // the server needs every new board in a match
        if (versus && boardChanged && now - lastBoardSend >= 250) {
          versus.socket.send({ type: 'board', rows: encodePuyoBoard(game.board) });
          boardChanged = false;
          lastBoardSend = now;
        }
        if (game.dirty) syncHud();
      }
      drawPuyoBoard(ctx, game);
      rafId = requestAnimationFrame(frame);
    }

    syncHud();
    rafId = requestAnimationFrame(frame);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    return () => {
      cancelAnimationFrame(rafId);
      stopListening.forEach((stop) => stop());
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  return { canvasRef, boxRef, hud, popups, removePopup, paused, togglePause, result, getTime };
}
