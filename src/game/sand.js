import { SHAPES, PIECE_TYPES } from './constants.js';

// sandtris. pieces fall as solid blocks and turn into sand grains when they land. the grains pile up and slide like real sand.
// connect one color from the left wall to the right wall and every grain of that chain is cleared, the sand above falls and can clear more
export const SAND_COLS = 60;
export const SAND_ROWS = 100;
export const SAND_SIZE = SAND_COLS * SAND_ROWS;
export const BLOCK = 6; // a piece block is 6x6 grains
export const SAND_COLORS = 4;
export const DANGER_ROW = 12; // a new piece spawns above this row, sand this high means no room left

const SLIDE_DEPTH = 3; // a grain only slides sideways if the sand beside it is this many grains lower, bigger makes steeper piles
const CONNECT_CORNERS = true; // grains touching at a corner count as connected for a clear
const SIM_MS = 8; // the sand moves one grain every 8 ms
const MAX_SIM_STEPS = 12; // after a long frame the sand catches up in one go at most this much
const MOVE = 3; // left and right move half a block
const CLIMB = 3; // a piece moving sideways can climb this many grains over a bump
const LOCK_MS = 300;
const MAX_RESETS = 12;
const SPAWN_MS = 90;
const SPAWN_STUCK_MS = 700; // a piece that can't spawn for this long ends the game
const CHAIN_STEPS = 90; // a clear this soon after the last one keeps the chain going (about 0.7 seconds)
const CLEAR_CHECK_STEPS = 6; // how often the board is checked for a connected color
const GRAINS_PER_LEVEL = 1500;
const MAX_LEVEL = 20;
const POINTS_PER_SCOOP = 60; // every 60 chain points is one scoop of rain for the other players, so a plain clear of 150 grains sends 2
const MAX_ATTACK = 60;
const SCOOP = 36; // a scoop of rain is 36 grains, one block's worth
const RAIN_DELAY_MS = 1800; // rain waits this long before it starts, so a clear can still cancel it
const RAIN_WIDTH = 3;
// endless mode rain: the first comes after SOLO_RAIN_FIRST_MS, then every SOLO_RAIN_GAP_MS minus SOLO_RAIN_GAP_STEP_MS per level, never faster than SOLO_RAIN_MIN_MS
const SOLO_RAIN_FIRST_MS = 45000;
const SOLO_RAIN_GAP_MS = 30000;
const SOLO_RAIN_GAP_STEP_MS = 1000;
const SOLO_RAIN_MIN_MS = 12000;
const SOLO_RAIN_LEVELS_PER_SCOOP = 5; // one more scoop every this many levels, on top of 2
export const MAX_INCOMING = 60;

// a grain is one byte: the color in the low 3 bits (1 to 4) and a little shade in the next 2 bits so the sand looks grainy
const COLOR_MASK = 7;

export function newSandGame(mode, rng) {
  const rand = rng || Math.random;
  const game = {
    mode,
    rng: rand,
    phys: (Math.floor(rand() * 4294967295) | 1) >>> 0, // the sand's own random numbers, they only decide which way a grain slides
    state: 'countdown', // countdown -> playing -> over
    countdown: 3000,
    count: 3,
    grid: new Uint8Array(SAND_SIZE),
    mask: new Uint8Array(SAND_SIZE), // the cells the falling piece is in, sand can't go there
    piece: null, // { type, color, rot, x, y } with x and y in grains
    queue: [],
    hold: null,
    canHold: true,
    softDrop: false,
    frozen: false, // bots turn the falling off and place pieces themselves
    fall: 0,
    lockTimer: 0,
    lockResets: 0,
    lowestY: 0,
    spawnWait: 0,
    spawnStuck: 0,
    simClock: 0,
    steps: 0, // sand steps so far
    top: 0, // no grain is above this row, so the sand sweep starts here
    asleep: false, // nothing moved last step, so the sweep waits until something changes
    needCheck: false, // the grains changed, so there may be a new connected color
    sinceClear: 0,
    chain: 0,
    chainPoints: 0,
    maxChain: 0,
    score: 0,
    cleared: 0, // grains cleared in total
    level: 1,
    perfects: 0,
    time: 0,
    incoming: 0, // scoops of rain waiting
    rainDelay: 0,
    pour: null, // the scoop that is falling right now: { left, x, color }
    rainClock: SOLO_RAIN_FIRST_MS, // endless mode: time until rain arrives on its own
    events: [],
    dirty: true,
  };
  fillQueue(game);
  return game;
}

// 7-bag for the shapes, every piece gets a color of its own
function fillQueue(game) {
  while (game.queue.length < 7) {
    const bag = PIECE_TYPES.slice();
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(game.rng() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    for (const type of bag) game.queue.push({ type, color: 1 + Math.floor(game.rng() * SAND_COLORS) });
  }
}

// ---- pieces

function collides(grid, shape, px, py) {
  for (let r = 0; r < shape.length; r++) {
    for (let c = 0; c < shape.length; c++) {
      if (!shape[r][c]) continue;
      const x0 = px + c * BLOCK;
      const y0 = py + r * BLOCK;
      if (x0 < 0 || x0 + BLOCK > SAND_COLS || y0 + BLOCK > SAND_ROWS) return true;
      for (let y = Math.max(y0, 0); y < y0 + BLOCK; y++) {
        const row = y * SAND_COLS;
        for (let x = x0; x < x0 + BLOCK; x++) if (grid[row + x]) return true;
      }
    }
  }
  return false;
}

function shapeOf(piece) {
  return SHAPES[piece.type][piece.rot];
}

function setMask(game, piece, value) {
  const shape = shapeOf(piece);
  for (let r = 0; r < shape.length; r++) {
    for (let c = 0; c < shape.length; c++) {
      if (!shape[r][c]) continue;
      const x0 = piece.x + c * BLOCK;
      const y0 = piece.y + r * BLOCK;
      for (let y = Math.max(y0, 0); y < Math.min(y0 + BLOCK, SAND_ROWS); y++) {
        game.mask.fill(value, y * SAND_COLS + x0, y * SAND_COLS + x0 + BLOCK);
      }
    }
  }
}

// moves the piece and keeps the mask in step with it
function place(game, x, y, rot) {
  const p = game.piece;
  setMask(game, p, 0);
  p.x = x;
  p.y = y;
  p.rot = rot;
  setMask(game, p, 1);
  game.asleep = false; // sand that was resting on the piece may fall now
}

function isGrounded(game) {
  const p = game.piece;
  return collides(game.grid, shapeOf(p), p.x, p.y + 1);
}

// the first row of the shape that has blocks in it, so a piece starts right at the top
function topRow(shape) {
  for (let r = 0; r < shape.length; r++) if (shape[r].some(Boolean)) return r;
  return 0;
}

// puts a piece at the top. false when there is no room yet
function trySpawn(game, type, color) {
  const shape = SHAPES[type][0];
  const x = Math.floor(((SAND_COLS - shape.length * BLOCK) / 2 + MOVE - 1) / MOVE) * MOVE;
  const y = -topRow(shape) * BLOCK;
  if (collides(game.grid, shape, x, y)) return false;

  game.piece = { type, color, rot: 0, x, y };
  setMask(game, game.piece, 1);
  game.fall = 0;
  game.lockTimer = 0;
  game.lockResets = 0;
  game.lowestY = y;
  game.dirty = true;
  return true;
}

function nextPiece(game) {
  const next = game.queue[0];
  if (!trySpawn(game, next.type, next.color)) return false;
  game.queue.shift();
  fillQueue(game);
  game.canHold = true;
  return true;
}

function endGame(game) {
  if (game.state === 'over') return;
  game.state = 'over';
  game.dirty = true;
  if (game.piece) setMask(game, game.piece, 0);
  game.events.push({ type: 'gameover' });
}

// moving or turning on the ground gives a bit more time, but only so many times
function afterMove(game) {
  const p = game.piece;
  if (p.y > game.lowestY) {
    game.lowestY = p.y;
    game.lockResets = 0;
  }
  if (isGrounded(game) && game.lockResets < MAX_RESETS) {
    game.lockTimer = 0;
    game.lockResets++;
  }
}

export function moveSand(game, dir) {
  const p = game.piece;
  if (!p || game.state !== 'playing') return false;
  const shape = shapeOf(p);
  const x = p.x + dir * MOVE;
  for (let up = 0; up <= CLIMB; up++) {
    if (!collides(game.grid, shape, x, p.y - up)) {
      place(game, x, p.y - up, p.rot);
      afterMove(game);
      return true;
    }
  }
  return false;
}

const TURN_SHIFTS = [0, 3, -3, 6, -6, 9, -9, 12, -12];
const TURN_LIFTS = [0, -2, -4, -6];

// turns the piece. if the turn doesn't fit it tries nearby spots, a little to the side and a little up
export function rotateSand(game, dir) {
  const p = game.piece;
  if (!p || game.state !== 'playing') return false;
  const rot = (p.rot + dir + 4) % 4;
  const shape = SHAPES[p.type][rot];
  for (const lift of TURN_LIFTS) {
    for (const shift of TURN_SHIFTS) {
      if (collides(game.grid, shape, p.x + shift, p.y + lift)) continue;
      place(game, p.x + shift, p.y + lift, rot);
      afterMove(game);
      return true;
    }
  }
  return false;
}

// where the piece would land, for the ghost and the hard drop
export function landingY(game) {
  const p = game.piece;
  const shape = shapeOf(p);
  let y = p.y;
  while (!collides(game.grid, shape, p.x, y + 1)) y++;
  return y;
}

// where the piece would land at this spot and turn, or -1 when it doesn't fit there. for the bots
export function dropYAt(game, x, rot) {
  const p = game.piece;
  const shape = SHAPES[p.type][rot];
  let y = -topRow(shape) * BLOCK;
  if (collides(game.grid, shape, x, y)) return -1;
  while (!collides(game.grid, shape, x, y + 1)) y++;
  return y;
}

// puts the piece at a spot and turn without any falling. for the bots
export function putSandPiece(game, x, rot) {
  const p = game.piece;
  const y = -topRow(SHAPES[p.type][rot]) * BLOCK;
  if (collides(game.grid, SHAPES[p.type][rot], x, y)) return false;
  place(game, x, y, rot);
  return true;
}

export function hardDropSand(game) {
  const p = game.piece;
  if (!p || game.state !== 'playing') return;
  place(game, p.x, landingY(game), p.rot);
  lockPiece(game);
}

export function holdSand(game) {
  const p = game.piece;
  if (!p || game.state !== 'playing' || !game.canHold) return;
  setMask(game, p, 0);
  game.asleep = false;
  game.piece = null;
  const held = game.hold;
  game.hold = { type: p.type, color: p.color };
  const next = held || game.queue[0];
  if (!trySpawn(game, next.type, next.color)) {
    // no room for it, the old piece goes back
    game.hold = held;
    trySpawn(game, p.type, p.color);
    return;
  }
  if (!held) {
    game.queue.shift();
    fillQueue(game);
  }
  game.canHold = false;
}

// the piece breaks into grains right where it is
function lockPiece(game) {
  const p = game.piece;
  const shape = shapeOf(p);
  setMask(game, p, 0);
  let r = game.phys;

  for (let row = 0; row < shape.length; row++) {
    for (let col = 0; col < shape.length; col++) {
      if (!shape[row][col]) continue;
      const x0 = p.x + col * BLOCK;
      const y0 = p.y + row * BLOCK;
      for (let y = Math.max(y0, 0); y < Math.min(y0 + BLOCK, SAND_ROWS); y++) {
        for (let x = x0; x < x0 + BLOCK; x++) {
          r ^= r << 13;
          r ^= r >>> 17;
          r ^= r << 5;
          game.grid[y * SAND_COLS + x] = p.color | (((r >>> 8) & 3) << 3);
        }
      }
    }
  }
  game.phys = r;
  game.top = Math.min(game.top, Math.max(p.y, 0));
  game.asleep = false;
  game.piece = null;
  game.spawnWait = SPAWN_MS;
  game.spawnStuck = 0;
  game.needCheck = true;
  game.dirty = true;
  game.events.push({ type: 'lock' });
}

// ---- sand

// is the sand under this empty cell at least SLIDE_DEPTH grains down? the floor counts as sand
function isLowerBy(grid, mask, idx, row) {
  for (let k = 1; k < SLIDE_DEPTH; k++) {
    if (row + k >= SAND_ROWS) return true;
    const under = idx + k * SAND_COLS;
    if (grid[under] !== 0 || mask[under] !== 0) return false;
  }
  return true;
}

// every grain falls straight down if it can, otherwise it slides down to a side. returns how many grains moved
function stepGrid(game) {
  const grid = game.grid;
  const mask = game.mask;
  let moved = 0;
  let r = game.phys;

  let top = SAND_ROWS - 1;
  for (let y = SAND_ROWS - 2; y >= game.top; y--) {
    const row = y * SAND_COLS;
    const forward = (y & 1) === 0; // the sweep flips every row, so sand doesn't lean to one side
    for (let i = 0; i < SAND_COLS; i++) {
      const x = forward ? i : SAND_COLS - 1 - i;
      const idx = row + x;
      const v = grid[idx];
      if (v === 0) continue;
      if (y < top) top = y;

      const below = idx + SAND_COLS;
      if (grid[below] === 0 && mask[below] === 0) {
        grid[below] = v;
        grid[idx] = 0;
        moved++;
        continue;
      }

      r ^= r << 13;
      r ^= r >>> 17;
      r ^= r << 5;
      const first = r & 1 ? -1 : 1;
      for (let k = 0; k < 2; k++) {
        const dx = k === 0 ? first : -first;
        const nx = x + dx;
        if (nx < 0 || nx >= SAND_COLS) continue;
        const to = below + dx;
        if (grid[to] === 0 && mask[to] === 0 && isLowerBy(grid, mask, to, y + 1)) {
          grid[to] = v;
          grid[idx] = 0;
          moved++;
          break;
        }
      }
    }
  }
  game.phys = r;
  game.top = top;
  return moved;
}

const seen = new Uint8Array(SAND_SIZE);
const stack = new Int32Array(SAND_SIZE);

// every grain of a color that is connected from the left wall to the right wall. grains touching at a corner count as connected
export function findClears(grid) {
  const cleared = [];
  for (let color = 1; color <= SAND_COLORS; color++) {
    let right = false;
    for (let y = 0; y < SAND_ROWS && !right; y++) right = (grid[y * SAND_COLS + SAND_COLS - 1] & COLOR_MASK) === color;
    if (!right) continue;

    seen.fill(0);
    let top = 0;
    for (let y = 0; y < SAND_ROWS; y++) {
      const idx = y * SAND_COLS;
      if ((grid[idx] & COLOR_MASK) === color) {
        seen[idx] = 1;
        stack[top++] = idx;
      }
    }
    if (top === 0) continue;

    const group = [];
    let touches = false;
    while (top > 0) {
      const idx = stack[--top];
      group.push(idx);
      const x = idx % SAND_COLS;
      const y = (idx - x) / SAND_COLS;
      if (x === SAND_COLS - 1) touches = true;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= SAND_ROWS) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= SAND_COLS || (dx === 0 && dy === 0) || (!CONNECT_CORNERS && dx !== 0 && dy !== 0)) continue;
          const n = ny * SAND_COLS + nx;
          if (seen[n] || (grid[n] & COLOR_MASK) !== color) continue;
          seen[n] = 1;
          stack[top++] = n;
        }
      }
    }
    if (touches) for (const idx of group) cleared.push(idx);
  }
  return cleared;
}

function runClears(game) {
  const cells = findClears(game.grid);
  if (cells.length === 0) {
    game.needCheck = false;
    return;
  }

  for (const idx of cells) game.grid[idx] = 0;
  game.asleep = false;
  game.chain++;
  game.maxChain = Math.max(game.maxChain, game.chain);
  game.sinceClear = 0;
  game.cleared += cells.length;

  const points = cells.length * game.chain * game.level;
  game.score += points;
  game.chainPoints += cells.length * game.chain;
  game.events.push({ type: 'clear', cells: Int32Array.from(cells), count: cells.length, chain: game.chain, points });

  const level = Math.min(Math.floor(game.cleared / GRAINS_PER_LEVEL) + 1, MAX_LEVEL);
  if (level > game.level) {
    game.level = level;
    game.events.push({ type: 'levelup', level });
  }
  game.dirty = true;
}

function isEmptyBoard(grid) {
  for (let i = 0; i < SAND_SIZE; i++) if (grid[i]) return false;
  return true;
}

// the chain is over: it sends rain to the other players, minus what is already coming for you
function endChain(game) {
  const chain = game.chain;
  const points = game.chainPoints;
  game.chain = 0;
  game.chainPoints = 0;
  game.events.push({ type: 'chainend', chain });
  game.dirty = true;

  let attack = Math.min(Math.floor(points / POINTS_PER_SCOOP), MAX_ATTACK);
  if (isEmptyBoard(game.grid) && game.cleared > 0) {
    game.perfects++;
    attack += 20;
    game.events.push({ type: 'allclear' });
    if (game.mode !== 'versus') game.score += 5000 * game.level;
  }

  if (game.mode !== 'versus' || attack <= 0) return;
  const cancel = Math.min(attack, game.incoming);
  game.incoming -= cancel;
  attack = Math.min(attack - cancel, MAX_ATTACK);
  if (attack > 0) game.events.push({ type: 'attack', lines: attack });
}

// ---- rain

export function addRain(game, scoops) {
  if (game.incoming === 0 && !game.pour) game.rainDelay = RAIN_DELAY_MS;
  game.incoming = Math.min(game.incoming + scoops, MAX_INCOMING);
  game.dirty = true;
}

function rainStep(game) {
  if (!game.pour) {
    if (game.incoming <= 0) return;
    if (game.rainDelay > 0) {
      game.rainDelay -= SIM_MS;
      return;
    }
    game.incoming--;
    game.dirty = true;
    const x = 2 + Math.floor((game.phys % 1000) / 1000 * (SAND_COLS - 4 - RAIN_WIDTH));
    game.pour = { left: SCOOP, x, color: 1 + (game.phys >>> 7) % SAND_COLORS };
    return;
  }

  // a thin stream of grains, one small drop every other step
  if (game.steps % 2 === 0) {
    const pour = game.pour;
    game.top = 0;
    game.asleep = false;
    for (let dx = 0; dx < RAIN_WIDTH && pour.left > 0; dx++) {
      const idx = pour.x + dx;
      pour.left--;
      if (game.grid[idx] === 0 && game.mask[idx] === 0) game.grid[idx] = pour.color | (((game.phys >>> (dx + 3)) & 3) << 3);
    }
    game.needCheck = true;
    if (pour.left <= 0) game.pour = null;
  }
}

// the endless mode has no opponent, so rain falls on a timer
function soloRain(game, dt) {
  game.rainClock -= dt;
  if (game.rainClock > 0) return;
  addRain(game, 2 + Math.floor(game.level / SOLO_RAIN_LEVELS_PER_SCOOP));
  game.rainClock = Math.max(SOLO_RAIN_GAP_MS - game.level * SOLO_RAIN_GAP_STEP_MS, SOLO_RAIN_MIN_MS);
}

// ---- the main update

export function fallSpeed(level) {
  return 16 + level * 7; // grains per second
}

export function updateSand(game, dt) {
  if (game.state === 'countdown') {
    game.countdown -= dt;
    const count = Math.max(Math.ceil(game.countdown / 1000), 0);
    if (count !== game.count) {
      game.count = count;
      game.dirty = true;
    }
    if (game.countdown <= 0) {
      game.state = 'playing';
      game.events.push({ type: 'go' });
      nextPiece(game);
    }
    return;
  }
  if (game.state !== 'playing') return;
  game.time += dt;
  if (game.mode !== 'versus') soloRain(game, dt);

  // the sand runs on its own fixed clock
  game.simClock += dt;
  let steps = 0;
  while (game.simClock >= SIM_MS && steps < MAX_SIM_STEPS) {
    game.simClock -= SIM_MS;
    steps++;
    game.steps++;
    rainStep(game);
    if (!game.asleep) {
      if (stepGrid(game) > 0) game.needCheck = true;
      else game.asleep = true;
    }
    if (game.needCheck && game.steps % CLEAR_CHECK_STEPS === 0) runClears(game);
    if (game.chain > 0 && ++game.sinceClear > CHAIN_STEPS) endChain(game);
  }
  if (steps === MAX_SIM_STEPS) game.simClock = 0;

  if (game.piece) {
    if (!game.frozen) fallPiece(game, dt);
  } else if (!game.frozen) {
    game.spawnWait -= dt;
    if (game.spawnWait <= 0) {
      if (nextPiece(game)) game.spawnStuck = 0;
      else if ((game.spawnStuck += dt) > SPAWN_STUCK_MS) endGame(game);
    }
  }
}

// bots spawn their pieces themselves. false (and the game is over) when there is no room
export function spawnSand(game) {
  if (game.piece) return true;
  if (nextPiece(game)) return true;
  endGame(game);
  return false;
}

function fallPiece(game, dt) {
  const p = game.piece;
  const speed = game.softDrop ? Math.max(fallSpeed(game.level) * 5, 220) : fallSpeed(game.level);
  game.fall += (dt / 1000) * speed;

  let tries = 0;
  while (game.fall >= 1 && tries++ < 60) {
    if (collides(game.grid, shapeOf(p), p.x, p.y + 1)) {
      game.fall = 0;
      break;
    }
    game.fall -= 1;
    place(game, p.x, p.y + 1, p.rot);
    if (p.y > game.lowestY) {
      game.lowestY = p.y;
      game.lockResets = 0;
    }
  }

  if (isGrounded(game)) {
    game.lockTimer += dt;
    if (game.lockTimer >= LOCK_MS) lockPiece(game);
  } else {
    game.lockTimer = 0;
  }
}

// ---- sending a board over the network. it is run-length encoded, one letter for the color (a is empty) and the length of the run:
// "a3000b60c40..." from the top left. sand lies in layers so it gets small
export function encodeSandBoard(grid) {
  let out = '';
  let run = 0;
  let last = grid[0] & COLOR_MASK;
  for (let i = 0; i < SAND_SIZE; i++) {
    const color = grid[i] & COLOR_MASK;
    if (color === last) {
      run++;
      continue;
    }
    out += String.fromCharCode(97 + last) + run;
    last = color;
    run = 1;
  }
  return out + String.fromCharCode(97 + last) + run;
}

// the grains of a board string, one color per cell (0 to 4), or null when the string is not a real board
export function decodeSandBoard(str) {
  if (!isSandBoardString(str)) return null;
  const out = new Uint8Array(SAND_SIZE);
  let at = 0;
  for (const m of str.matchAll(/([a-e])(\d+)/g)) {
    const len = Number(m[2]);
    out.fill(m[1].charCodeAt(0) - 97, at, at + len);
    at += len;
  }
  return out;
}

export function isSandBoardString(str) {
  if (typeof str !== 'string' || !/^(?:[a-e]\d{1,5})+$/.test(str) || str.length > 30000) return false;
  let total = 0;
  for (const m of str.matchAll(/\d+/g)) total += Number(m[0]);
  return total === SAND_SIZE;
}

// how many rows tall the pile is
export function sandStackHeight(str) {
  let at = 0;
  for (const m of str.matchAll(/([a-e])(\d+)/g)) {
    if (m[1] !== 'a') return SAND_ROWS - Math.floor(at / SAND_COLS);
    at += Number(m[2]);
  }
  return 0;
}
