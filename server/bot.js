import { COLS, ROWS, SHAPES } from '../src/game/constants.js';
import { newGame, update, hardDrop } from '../src/game/engine.js';
import {
  newPuyoGame, updatePuyo, hardDropPair, runUntilReady, landPair, resolveBoard, NUISANCE, PUYO_COLS, PUYO_ROWS, PUYO_HIDDEN,
} from '../src/game/puyo.js';
import { newSandGame, updateSand, spawnSand, dropYAt, putSandPiece, hardDropSand, SAND_COLS, SAND_ROWS, SAND_SIZE, BLOCK } from '../src/game/sand.js';

// pieces per second, and how often the bot picks one of its next best spots instead of the best one
const LEVELS = [
  null,
  { pps: 0.4, sloppy: 0.5 },
  { pps: 0.55, sloppy: 0.4 },
  { pps: 0.75, sloppy: 0.3 },
  { pps: 1.0, sloppy: 0.2 },
  { pps: 1.3, sloppy: 0.12 },
  { pps: 1.7, sloppy: 0.07 },
  { pps: 2.2, sloppy: 0.03 },
  { pps: 2.8, sloppy: 0.01 },
  { pps: 3.5, sloppy: 0 },
];

// bots play on the real engine so garbage and attacks work exactly like they do for people
export function makeBotGame(rng) {
  const game = newGame('versus', rng);
  update(game, 3001); // skips the countdown, the first piece is ready
  return game;
}

// ms until the bot places its next piece
export function botDelay(level) {
  return (1000 / LEVELS[level].pps) * (0.8 + Math.random() * 0.4);
}

// scratch space reused by every move so nothing gets allocated in the hot path
const grid = new Uint8Array(ROWS * COLS); // 1 where there is a block
const gone = new Uint8Array(ROWS); // 1 for rows that would clear
const keptBelow = new Uint8Array(ROWS + 1); // rows left standing from this row down

function fits(shape, x, y) {
  for (let r = 0; r < shape.length; r++) {
    for (let c = 0; c < shape.length; c++) {
      if (!shape[r][c]) continue;
      const cx = x + c;
      const cy = y + r;
      if (cx < 0 || cx >= COLS || cy >= ROWS || grid[cy * COLS + cx]) return false;
    }
  }
  return true;
}

// where the piece lands when dropped from startY, -1 if it can't even be placed there
function dropY(shape, x, startY) {
  if (!fits(shape, x, startY)) return -1;
  let y = startY;
  while (fits(shape, x, y + 1)) y++;
  return y;
}

// the usual stacking score: low and flat is good, holes are bad, clearing lines is good
function rate(shape, x, y) {
  const placed = [];
  for (let r = 0; r < shape.length; r++) {
    for (let c = 0; c < shape.length; c++) {
      if (!shape[r][c]) continue;
      const i = (y + r) * COLS + x + c;
      grid[i] = 1;
      placed.push(i);
    }
  }

  let lines = 0;
  for (let r = 0; r < ROWS; r++) {
    let full = 1;
    for (let c = 0; c < COLS; c++) {
      if (!grid[r * COLS + c]) {
        full = 0;
        break;
      }
    }
    gone[r] = full;
    lines += full;
  }

  keptBelow[ROWS] = 0;
  for (let r = ROWS - 1; r >= 0; r--) keptBelow[r] = keptBelow[r + 1] + (gone[r] ? 0 : 1);

  let total = 0;
  let holes = 0;
  let bumps = 0;
  let last = 0;
  for (let c = 0; c < COLS; c++) {
    let height = 0;
    let seenTop = false;
    for (let r = 0; r < ROWS; r++) {
      if (gone[r]) continue;
      if (grid[r * COLS + c]) {
        if (!seenTop) {
          seenTop = true;
          height = keptBelow[r];
        }
      } else if (seenTop) {
        holes++;
      }
    }
    total += height;
    if (c > 0) bumps += Math.abs(height - last);
    last = height;
  }

  for (const i of placed) grid[i] = 0;
  return -0.51 * total + 0.76 * lines - 0.36 * holes - 0.18 * bumps;
}

// puts the current piece somewhere sensible. false means there was nowhere to put it
export function botMove(game, level) {
  const piece = game.piece;
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) grid[y * COLS + x] = game.board[y][x] ? 1 : 0;
  }

  const options = [];
  const rotations = piece.type === 'O' ? 1 : 4;
  for (let rot = 0; rot < rotations; rot++) {
    const shape = SHAPES[piece.type][rot];
    for (let x = -2; x < COLS; x++) {
      const y = dropY(shape, x, piece.y);
      if (y >= 0) options.push({ rot, x, score: rate(shape, x, y) });
    }
  }
  if (options.length === 0) return false;

  options.sort((a, b) => b.score - a.score);
  let pick = options[0];
  if (Math.random() < LEVELS[level].sloppy) {
    pick = options[Math.floor(Math.random() * Math.min(5, options.length))];
  }

  // the engine's hard drop does the rest: lock, clear lines, garbage, attack events
  piece.rot = pick.rot;
  piece.x = pick.x;
  hardDrop(game);
  return true;
}

// ---- the puyo bot. it plays on the real puyo engine too, so chains and nuisance work like they do for people

// a game with the countdown skipped, the first pair is ready
export function makePuyoBotGame(rng) {
  const game = newPuyoGame('versus', rng);
  updatePuyo(game, 3001);
  return game;
}

// how tall each column is, and how many neighbours of the same color touch each other
function ratePuyoBoard(board) {
  let danger = 0;
  let touching = 0;
  let tallest = 0;
  for (let x = 0; x < PUYO_COLS; x++) {
    let height = 0;
    for (let y = 0; y < PUYO_ROWS; y++) {
      if (board[y][x] !== null) {
        height = PUYO_ROWS - y;
        break;
      }
    }
    tallest = Math.max(tallest, height);
    danger += height * height * 0.15;
    for (let y = PUYO_HIDDEN; y < PUYO_ROWS; y++) {
      const color = board[y][x];
      if (color === null || color === NUISANCE) continue;
      if (x + 1 < PUYO_COLS && board[y][x + 1] === color) touching++;
      if (y + 1 < PUYO_ROWS && board[y + 1][x] === color) touching++;
    }
  }
  // the third column is where you lose, keep it low
  if (board[PUYO_HIDDEN][2] !== null || board[PUYO_HIDDEN + 1][2] !== null) danger += 40;
  return touching * 3 - danger - (tallest >= 11 ? 60 : 0);
}

// puts the pair in play somewhere sensible and plays the whole turn out. false means it had nowhere to go
export function botMovePuyo(game, level) {
  const pair = game.pair;
  const options = [];
  for (let rot = 0; rot < 4; rot++) {
    for (let x = 0; x < PUYO_COLS; x++) {
      const landed = landPair(game.board, x, rot, pair.a, pair.b);
      if (!landed) continue;
      const result = resolveBoard(landed);
      // popping is good, a long chain is better
      const score = result.points / 25 + result.chain * 10 + ratePuyoBoard(result.board);
      options.push({ x, rot, score });
    }
  }
  if (options.length === 0) return false;

  options.sort((a, b) => b.score - a.score);
  let pick = options[0];
  if (Math.random() < LEVELS[level].sloppy) {
    pick = options[Math.floor(Math.random() * Math.min(5, options.length))];
  }

  pair.x = pick.x;
  pair.rot = pick.rot;
  hardDropPair(game);
  runUntilReady(game);
  return true;
}

// ---- the sandtris bot. it plays on the real sand engine, so grains, chains and rain work like they do for people

// a game with the countdown skipped. the bot spawns its own pieces and the sand only moves between its turns
export function makeSandBotGame(rng) {
  const game = newSandGame('versus', rng);
  game.frozen = true;
  updateSand(game, 3001);
  return game;
}

// a quick guess at how good a spot is, to pick which ones are worth trying for real: on the same color, no gaps underneath, and low
function rateSandSpot(game, x, rot, y) {
  const p = game.piece;
  const shape = SHAPES[p.type][rot];
  const grid = game.grid;
  let top = SAND_ROWS;
  let score = 0;

  for (let r = 0; r < shape.length; r++) {
    for (let c = 0; c < shape.length; c++) {
      if (!shape[r][c]) continue;
      top = Math.min(top, y + r * BLOCK);
      if (r + 1 < shape.length && shape[r + 1][c]) continue;

      // the bottom edge of this block, what is it sitting on
      const row = y + (r + 1) * BLOCK;
      for (let gx = x + c * BLOCK; gx < x + (c + 1) * BLOCK; gx++) {
        if (row >= SAND_ROWS) continue;
        const under = grid[row * SAND_COLS + gx] & 7;
        if (under === p.color) score += 2;
        else if (under) score -= 1;
        else score -= 0.6;
      }
    }
  }
  return score - (SAND_ROWS - top) * 0.4;
}

// how wide the biggest connected clump of each color is: the closer a color is to touching both walls, the closer it is to a clear
const seen = new Uint8Array(SAND_SIZE);
const stack = new Int32Array(SAND_SIZE);
function sandPotential(grid) {
  seen.fill(0);
  let total = 0;
  let tallest = 0;
  for (let i = 0; i < SAND_SIZE; i++) {
    const color = grid[i] & 7;
    if (!color) continue;
    if (!tallest) tallest = SAND_ROWS - Math.floor(i / SAND_COLS);
    if (seen[i]) continue;
    let top = 0;
    let lo = SAND_COLS;
    let hi = -1;
    stack[top++] = i;
    seen[i] = 1;
    while (top > 0) {
      const k = stack[--top];
      const x = k % SAND_COLS;
      const y = (k - x) / SAND_COLS;
      if (x < lo) lo = x;
      if (x > hi) hi = x;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= SAND_COLS || ny < 0 || ny >= SAND_ROWS) continue;
          const n = ny * SAND_COLS + nx;
          if (seen[n] || (grid[n] & 7) !== color) continue;
          seen[n] = 1;
          stack[top++] = n;
        }
      }
    }
    total += (hi - lo + 1) ** 2;
  }
  return total / SAND_COLS - tallest * 1.5;
}

// drops the piece at a spot on a copy of the board, lets the sand settle and scores what is left
function trySandSpot(game, spot) {
  const copy = newSandGame('versus', () => 0.5);
  copy.frozen = true;
  copy.state = 'playing';
  copy.grid.set(game.grid);
  copy.queue.unshift({ type: game.piece.type, color: game.piece.color });
  spawnSand(copy);
  putSandPiece(copy, spot.x, spot.rot);
  hardDropSand(copy);
  for (let t = 0; t < 360; t += 40) updateSand(copy, 40);
  return copy.cleared * 1.2 + sandPotential(copy.grid);
}

// the bot looks at its best few spots for real, better bots look at more of them. it puts the piece there, plays the turn out
// and lets the sand settle for the time the bot would have taken. false means it lost
export function botMoveSand(game, level, ms, bots = 1) {
  if (!spawnSand(game)) return false;
  const p = game.piece;
  const options = [];
  for (let rot = 0; rot < (p.type === 'O' ? 1 : 4); rot++) {
    for (let x = 0; x <= SAND_COLS - 6; x += 3) {
      const y = dropYAt(game, x, rot);
      if (y < 0) continue;
      options.push({ x, rot, score: rateSandSpot(game, x, rot, y) });
    }
  }
  if (options.length === 0) return false;

  options.sort((a, b) => b.score - a.score);
  // there is only so much time to think, so the more bots are playing the fewer spots each one tries, and the weaker bots try fewer
  const count = Math.min(options.length, Math.max(4, Math.floor((150 / bots) * (0.4 + level / 15))));
  const tried = options.slice(0, Math.ceil(count / 2));
  const rest = options.slice(tried.length);
  while (tried.length < count && rest.length > 0) tried.push(rest.splice(Math.floor(Math.random() * rest.length), 1)[0]);
  for (const spot of tried) spot.score = trySandSpot(game, spot);
  tried.sort((a, b) => b.score - a.score);

  let pick = tried[0];
  if (Math.random() < LEVELS[level].sloppy) pick = tried[Math.floor(Math.random() * Math.min(5, tried.length))];

  putSandPiece(game, pick.x, pick.rot);
  hardDropSand(game);
  for (let t = 0; t < ms && game.state === 'playing'; t += 40) updateSand(game, 40);
  return game.state === 'playing';
}
