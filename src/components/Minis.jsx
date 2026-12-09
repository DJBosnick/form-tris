import { useEffect, useRef } from 'react';
import { COLS, ROWS, HIDDEN } from '../game/constants.js';
import { drawMini } from '../game/draw.js';
import { PUYO_COLS, PUYO_ROWS, PUYO_HIDDEN, PUYO_BOARD_SIZE } from '../game/puyo.js';
import { drawMiniPuyo } from '../game/puyoDraw.js';
import { SAND_COLS, SAND_ROWS } from '../game/sand.js';
import { drawMiniSand } from '../game/sandDraw.js';

// how many pixels a cell is in the small boards
const MINI_CELL = { puyo: 6, sand: 2 };
const EMPTY = '0'.repeat(COLS * (ROWS - HIDDEN));

// one opponent's board, only redrawn when the board string changes
export function MiniBoard({ board, cell, kind }) {
  const ref = useRef(null);
  const puyo = kind === 'puyo';
  const sand = kind === 'sand';

  useEffect(() => {
    if (sand) drawMiniSand(ref.current.getContext('2d'), board, cell);
    else if (puyo) drawMiniPuyo(ref.current.getContext('2d'), board || '0'.repeat(PUYO_BOARD_SIZE), cell);
    else drawMini(ref.current.getContext('2d'), board || EMPTY, cell);
  }, [board, cell, puyo, sand]);

  if (sand) return <canvas ref={ref} width={SAND_COLS * cell} height={SAND_ROWS * cell} />;
  if (puyo) return <canvas ref={ref} width={PUYO_COLS * cell} height={(PUYO_ROWS - PUYO_HIDDEN) * cell} />;
  return <canvas ref={ref} width={COLS * cell} height={(ROWS - HIDDEN) * cell} />;
}

// a grid of opponent boards, clicking one aims at it (or watches it when spectating)
export default function Minis({ ids, boards, names, target, onPick, kind }) {
  return (
    <div className="opps">
      {ids.map((id) => (
        <button key={id} className={`${id === target ? 'mini target' : 'mini'}${kind === 'sand' ? ' sand' : ''}`} onClick={() => onPick(id)} title={names[id] ? names[id].name : ''}>
          <MiniBoard board={boards[id]} cell={MINI_CELL[kind] || 4} kind={kind} />
          <span className="mini-name">{names[id] ? names[id].name : ''}</span>
        </button>
      ))}
    </div>
  );
}
