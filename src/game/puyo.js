// the rules of puyo puyo. the screen draws it, the server's bots play on it too, so nothing in here touches the browser
//
// the board is 6 wide and 13 tall, the top row is hidden space. a cell is null (empty), a color 0-3 or NUISANCE.
// pairs fall in from the top, and once they lock the game goes through phases: settle (loose puyos fall),
// check (look for groups of 4), pop (a short flash), and around again until nothing pops. that is one chain.

export const PUYO_COLS = 6;
export const PUYO_ROWS = 13;
export const PUYO_HIDDEN = 1;
export const PUYO_COLORS = 4; // red, green, blue, yellow
export const NUISANCE = 9;

const START_X = 2; // the pivot spawns in the third column, which is also the "X" column where you lose
const LOCK_MS = 450;
const MAX_RESETS = 15;
const SETTLE_STEP_MS = 40; // loose puyos fall one row per step
const POP_MS = 420;
const SOFT_MS = 40;
const NUISANCE_SCORE = 70; // every 70 points of a chain is one nuisance puyo for the other players
const MAX_NUISANCE = 30; // five rows at most come down after one turn
const ALL_CLEAR_POINTS = 2100;
const SOLO_GARBAGE_START_MS = 30000; // in the endless mode nuisance comes down on its own, faster at higher levels
const SOLO_GARBAGE_MIN_MS = 12000;
const ALL_CLEAR_NUISANCE = 30;
const CLEARED_PER_LEVEL = 30;
const MAX_LEVEL = 15;

const CHAIN_POWER = [0, 8, 16, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 480, 512];
const COLOR_BONUS = [0, 0, 3, 6, 12];
const GROUP_BONUS = [0, 2, 3, 4, 5, 6, 7, 10]; // a group of 4 gets 0, 5 gets 2 and so on

// where the second puyo sits compared to the pivot for each rotation: up, right, down, left
const OFFSETS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

export function newPuyoGame(mode, rng) {
  const board = [];
  for (let y = 0; y < PUYO_ROWS; y++) board.push(new Array(PUYO_COLS).fill(null));

  const game = {
    mode,
    rng: rng || Math.random,
    state: 'countdown', // countdown -> playing -> over
    countdown: 3000,
    count: 3,
    phase: 'drop', // drop, settle, pop
    board,
    pair: null, // { x, y, rot, a, b }, a is the pivot
    queue: [],
    made: 0, // pairs made so far
    popping: null, // what is flashing right now
    timer: 0,
    fall: 0,
    lockTimer: 0,
    lockResets: 0,
    lowestY: 0,
    softDrop: false,
    score: 0,
    cleared: 0, // puyos popped in total
    level: 1,
    chain: 0, // the chain that is running now
    maxChain: 0,
    perfects: 0,
    time: 0,
    incoming: 0, // nuisance waiting to come down
    garbageClock: 0, // endless mode: time until the next nuisance arrives
    nuisanceDone: false,
    carry: 0, // points that didn't make a whole nuisance yet
    events: [],
    dirty: true,
  };
  fillQueue(game);
  return game;
}

// the first pairs only use 3 colors so the start is easy
function fillQueue(game) {
  while (game.queue.length < 4) {
    const colors = game.made < 3 ? 3 : PUYO_COLORS;
    game.queue.push([Math.floor(game.rng() * colors), Math.floor(game.rng() * colors)]);
    game.made++;
  }
}

function isFree(board, x, y) {
  if (x < 0 || x >= PUYO_COLS || y >= PUYO_ROWS) return false;
  return y < 0 || board[y][x] === null; // above the top counts as free, nothing is there
}

export function satellite(pair) {
  const [dx, dy] = OFFSETS[pair.rot];
  return { x: pair.x + dx, y: pair.y + dy };
}

function fits(board, x, y, rot) {
  const [dx, dy] = OFFSETS[rot];
  return isFree(board, x, y) && isFree(board, x + dx, y + dy);
}

function isGrounded(game) {
  const p = game.pair;
  return !fits(game.board, p.x, p.y + 1, p.rot);
}

function fallMs(level) {
  return Math.max(700 * Math.pow(0.88, level - 1), 90);
}

function spawnPair(game) {
  // losing is a puyo in the third column of the top visible row
  if (game.board[PUYO_HIDDEN][START_X] !== null) return endGame(game);

  const [a, b] = game.queue.shift();
  fillQueue(game);
  game.pair = { x: START_X, y: PUYO_HIDDEN, rot: 0, a, b };
  game.phase = 'drop';
  game.fall = 0;
  game.lockTimer = 0;
  game.lockResets = 0;
  game.lowestY = PUYO_HIDDEN;
  game.nuisanceDone = false;
  game.dirty = true;
}

function endGame(game) {
  game.state = 'over';
  game.pair = null;
  game.dirty = true;
  game.events.push({ type: 'gameover' });
}

// the pair is on the ground, moving it gives a bit more time but only so many times
function afterMove(game) {
  const p = game.pair;
  if (p.y > game.lowestY) {
    game.lowestY = p.y;
    game.lockResets = 0;
  }
  if (isGrounded(game) && game.lockResets < MAX_RESETS) {
    game.lockTimer = 0;
    game.lockResets++;
  }
}

export function movePair(game, dx) {
  if (game.state !== 'playing' || game.phase !== 'drop') return false;
  const p = game.pair;
  if (!fits(game.board, p.x + dx, p.y, p.rot)) return false;
  p.x += dx;
  afterMove(game);
  return true;
}

// dir is 1 for clockwise, -1 for the other way, 2 for a half turn
export function rotatePair(game, dir) {
  if (game.state !== 'playing' || game.phase !== 'drop') return false;
  const p = game.pair;
  const rot = (p.rot + dir + 4) % 4;
  const [dx, dy] = OFFSETS[rot];

  if (fits(game.board, p.x, p.y, rot)) {
    p.rot = rot;
  } else if (dir !== 2 && fits(game.board, p.x - dx, p.y - dy, rot)) {
    // the new spot is blocked, so the pair is pushed away from the wall or the stack
    p.x -= dx;
    p.y -= dy;
    p.rot = rot;
  } else if (dir !== 2 && fits(game.board, p.x, p.y, (p.rot + 2) % 4)) {
    // boxed in on both sides: the pair flips over instead (a quick turn)
    p.rot = (p.rot + 2) % 4;
  } else {
    return false;
  }
  afterMove(game);
  return true;
}

function tryDown(game) {
  const p = game.pair;
  if (!fits(game.board, p.x, p.y + 1, p.rot)) return false;
  p.y++;
  if (p.y > game.lowestY) {
    game.lowestY = p.y;
    game.lockResets = 0;
  }
  return true;
}

export function hardDropPair(game) {
  if (game.state !== 'playing' || game.phase !== 'drop') return;
  let dist = 0;
  while (tryDown(game)) dist++;
  game.score += dist;
  lockPair(game);
}

function lockPair(game) {
  const p = game.pair;
  const s = satellite(p);
  const cells = [];
  if (p.y >= 0) {
    game.board[p.y][p.x] = p.a;
    cells.push({ x: p.x, y: p.y });
  }
  if (s.y >= 0) {
    game.board[s.y][s.x] = p.b;
    cells.push({ x: s.x, y: s.y });
  }
  game.events.push({ type: 'lock', cells });
  game.pair = null;
  game.chain = 0;
  game.phase = 'settle';
  game.timer = 0;
  game.dirty = true;
}

// every puyo with an empty cell under it falls one row. true if anything moved
export function gravityStep(board) {
  let moved = false;
  for (let y = PUYO_ROWS - 2; y >= 0; y--) {
    for (let x = 0; x < PUYO_COLS; x++) {
      if (board[y][x] !== null && board[y + 1][x] === null) {
        board[y + 1][x] = board[y][x];
        board[y][x] = null;
        moved = true;
      }
    }
  }
  return moved;
}

// finds every group of 4 or more of one color (the hidden row doesn't count), plus the nuisance touching them
export function findPops(board) {
  const seen = new Set();
  const groups = [];

  for (let y = PUYO_HIDDEN; y < PUYO_ROWS; y++) {
    for (let x = 0; x < PUYO_COLS; x++) {
      const color = board[y][x];
      if (color === null || color === NUISANCE || seen.has(y * PUYO_COLS + x)) continue;

      const cells = [];
      const todo = [[x, y]];
      seen.add(y * PUYO_COLS + x);
      while (todo.length > 0) {
        const [cx, cy] = todo.pop();
        cells.push({ x: cx, y: cy });
        for (const [dx, dy] of OFFSETS) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || nx >= PUYO_COLS || ny < PUYO_HIDDEN || ny >= PUYO_ROWS) continue;
          if (board[ny][nx] !== color || seen.has(ny * PUYO_COLS + nx)) continue;
          seen.add(ny * PUYO_COLS + nx);
          todo.push([nx, ny]);
        }
      }
      if (cells.length >= 4) groups.push({ color, cells });
    }
  }

  const nuisance = new Map();
  for (const group of groups) {
    for (const cell of group.cells) {
      for (const [dx, dy] of OFFSETS) {
        const nx = cell.x + dx;
        const ny = cell.y + dy;
        if (nx < 0 || nx >= PUYO_COLS || ny < PUYO_HIDDEN || ny >= PUYO_ROWS) continue;
        if (board[ny][nx] === NUISANCE) nuisance.set(ny * PUYO_COLS + nx, { x: nx, y: ny });
      }
    }
  }
  return { groups, nuisance: [...nuisance.values()] };
}

// the points for one step of a chain
function popPoints(pops, chain) {
  let cleared = 0;
  let bonus = CHAIN_POWER[Math.min(chain - 1, CHAIN_POWER.length - 1)]; // the first step of a chain has no bonus
  const colors = new Set();
  for (const group of pops.groups) {
    cleared += group.cells.length;
    colors.add(group.color);
    bonus += GROUP_BONUS[Math.min(group.cells.length - 4, GROUP_BONUS.length - 1)];
  }
  bonus += COLOR_BONUS[colors.size - 1];
  return { cleared, points: 10 * cleared * Math.max(bonus, 1) };
}

function removePops(game, pops) {
  for (const group of pops.groups) for (const c of group.cells) game.board[c.y][c.x] = null;
  for (const c of pops.nuisance) game.board[c.y][c.x] = null;
}

function finishPop(game) {
  const pops = game.popping;
  game.popping = null;
  removePops(game, pops);

  game.chain++;
  const { cleared, points } = popPoints(pops, game.chain);
  game.score += points;
  game.cleared += cleared;
  game.maxChain = Math.max(game.maxChain, game.chain);

  const level = Math.min(Math.floor(game.cleared / CLEARED_PER_LEVEL) + 1, MAX_LEVEL);
  if (level > game.level) {
    game.level = level;
    game.events.push({ type: 'levelup', level });
  }

  // the points turn into nuisance, our own waiting nuisance is cancelled first (offsetting). in a match the rest is sent on
  const total = points + game.carry;
  let attack = Math.floor(total / NUISANCE_SCORE);
  game.carry = total - attack * NUISANCE_SCORE;
  attack = cancelIncoming(game, attack);
  if (attack > 0 && game.mode === 'versus') game.events.push({ type: 'attack', lines: attack });

  game.events.push({ type: 'pop', chain: game.chain, points, cleared, cells: pops.groups.flatMap((g) => g.cells), nuisance: pops.nuisance });
  game.phase = 'settle';
  game.timer = 0;
  game.dirty = true;
}

function cancelIncoming(game, attack) {
  const cancel = Math.min(attack, game.incoming);
  game.incoming -= cancel;
  return attack - cancel;
}

function boardIsEmpty(board) {
  return board.every((row) => row.every((cell) => cell === null));
}

// nothing more pops. wrap up the chain, bring down waiting nuisance, then the next pair
function endChain(game) {
  if (game.chain > 0) {
    game.events.push({ type: 'chainend', chain: game.chain });
    game.chain = 0;

    if (boardIsEmpty(game.board)) {
      game.perfects++;
      game.events.push({ type: 'allclear' });
      if (game.mode === 'versus') {
        const attack = cancelIncoming(game, ALL_CLEAR_NUISANCE);
        if (attack > 0) game.events.push({ type: 'attack', lines: attack });
      } else {
        game.score += ALL_CLEAR_POINTS;
        cancelIncoming(game, ALL_CLEAR_NUISANCE);
      }
    }
  }

  if (game.incoming > 0 && !game.nuisanceDone) {
    game.nuisanceDone = true;
    dropNuisance(game);
    game.phase = 'settle';
    game.timer = 0;
    return;
  }
  spawnPair(game);
}

// nuisance comes down spread over the columns, full rows first and the leftover in random columns
function dropNuisance(game) {
  const count = Math.min(game.incoming, MAX_NUISANCE);
  game.incoming -= count;

  const perColumn = new Array(PUYO_COLS).fill(Math.floor(count / PUYO_COLS));
  // Math.random here and not game.rng, so the pairs stay the same for everybody in a match
  const extra = [0, 1, 2, 3, 4, 5].sort(() => Math.random() - 0.5).slice(0, count % PUYO_COLS);
  for (const x of extra) perColumn[x]++;

  // they start at the top of the board and fall one row at a time with the rest of the settling.
  // a column that is already full to the top loses its share
  const cells = [];
  for (let x = 0; x < PUYO_COLS; x++) {
    for (let i = 0; i < perColumn[x] && game.board[i][x] === null; i++) {
      game.board[i][x] = NUISANCE;
      cells.push({ x, y: i });
    }
  }
  game.events.push({ type: 'nuisance', count, cells });
  game.dirty = true;
}

function settle(game, dt) {
  game.timer += dt;
  while (game.timer >= SETTLE_STEP_MS) {
    game.timer -= SETTLE_STEP_MS;
    if (!gravityStep(game.board)) {
      checkPops(game);
      return;
    }
  }
}

function checkPops(game) {
  const pops = findPops(game.board);
  if (pops.groups.length === 0) return endChain(game);
  game.popping = pops;
  game.phase = 'pop';
  game.timer = 0;
  game.events.push({ type: 'popstart', chain: game.chain + 1 });
  game.dirty = true;
}

export function updatePuyo(game, dt) {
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
      spawnPair(game);
    }
    return;
  }
  if (game.state !== 'playing') return;
  game.time += dt;

  if (game.phase === 'settle') {
    settle(game, dt);
  } else if (game.phase === 'pop') {
    game.timer += dt;
    if (game.timer >= POP_MS) finishPop(game);
  } else if (game.pair) {
    fallPair(game, dt);
    if (game.mode !== 'versus') soloGarbage(game, dt);
  }
}

// the endless mode has no opponent, so nuisance arrives on a timer. it only runs while a pair is falling, never in the middle of a chain
function soloGarbage(game, dt) {
  game.garbageClock += dt;
  const wait = Math.max(SOLO_GARBAGE_START_MS - (game.level - 1) * 1500, SOLO_GARBAGE_MIN_MS);
  if (game.garbageClock < wait) return;
  game.garbageClock = 0;
  game.incoming += 6 + Math.floor((game.level - 1) * 1.5);
  game.events.push({ type: 'incoming', lines: game.incoming });
  game.dirty = true;
}

function fallPair(game, dt) {
  if (isGrounded(game)) {
    game.fall = 0;
    game.lockTimer += dt;
    if (game.lockTimer >= LOCK_MS) lockPair(game);
    return;
  }
  game.lockTimer = 0;

  const interval = game.softDrop ? Math.min(fallMs(game.level), SOFT_MS) : fallMs(game.level);
  game.fall += dt / interval;

  let steps = 0;
  while (game.fall >= 1 && steps < 25) {
    game.fall -= 1;
    steps++;
    if (!tryDown(game)) {
      game.fall = 0;
      break;
    }
    if (game.softDrop) game.score += 1;
  }
  if (steps === 25) game.fall = 0;
  if (steps > 0) game.dirty = true;
}

// plays a game forward until the pair in play is down and everything has settled. bots use this, so a move is instant
export function runUntilReady(game) {
  for (let i = 0; i < 5000 && game.state === 'playing' && game.phase !== 'drop'; i++) updatePuyo(game, 20);
}

// the sizes of nuisance, the biggest ones first. the bar above the board shows waiting nuisance as these
export const NUISANCE_SIZES = [
  { id: 'crown', value: 360 },
  { id: 'star', value: 180 },
  { id: 'rock', value: 30 },
  { id: 'big', value: 6 },
  { id: 'small', value: 1 },
];

export function incomingIcons(count) {
  const icons = [];
  for (const size of NUISANCE_SIZES) {
    while (count >= size.value) {
      icons.push(size.id);
      count -= size.value;
    }
  }
  return icons;
}

// ---- helpers for the bots and the opponent previews

// a plain copy of a board
export function copyBoard(board) {
  return board.map((row) => row.slice());
}

// where a pair would end up if it was dropped straight down with the pivot in column x. null if it doesn't fit
export function landPair(board, x, rot, a, b) {
  const [dx, dy] = OFFSETS[rot];
  const sx = x + dx;
  if (x < 0 || x >= PUYO_COLS || sx < 0 || sx >= PUYO_COLS) return null;

  // the lowest free cell in each column
  const floor = (col) => {
    let y = PUYO_ROWS - 1;
    while (y >= 0 && board[y][col] !== null) y--;
    return y;
  };

  const next = copyBoard(board);
  if (dx === 0) {
    const low = floor(x);
    if (low < 1) return null; // no room for both
    const pivotY = dy === 1 ? low - 1 : low; // when the satellite is below it lands first
    const satY = dy === 1 ? low : low - 1;
    next[pivotY][x] = a;
    next[satY][x] = b;
  } else {
    const pivotY = floor(x);
    const satY = floor(sx);
    if (pivotY < 0 || satY < 0) return null;
    next[pivotY][x] = a;
    next[satY][sx] = b;
  }
  return next;
}

// pops everything in a board right away. returns { chain, points, cleared, board }
export function resolveBoard(board) {
  let chain = 0;
  let points = 0;
  let cleared = 0;
  while (true) {
    while (gravityStep(board)) {
      // keep falling
    }
    const pops = findPops(board);
    if (pops.groups.length === 0) break;
    chain++;
    removePops({ board }, pops);
    const step = popPoints(pops, chain);
    points += step.points;
    cleared += step.cleared;
  }
  return { chain, points, cleared, board };
}

// the nuisance points a score step gives, exported so the tests and the server share the number
export const NUISANCE_PER_POINTS = NUISANCE_SCORE;

// ---- sending a board over the network, one char per visible cell: 0 empty, 1-4 colors, 5 nuisance
export const PUYO_BOARD_SIZE = PUYO_COLS * (PUYO_ROWS - PUYO_HIDDEN);

export function encodePuyoBoard(board) {
  let out = '';
  for (let y = PUYO_HIDDEN; y < PUYO_ROWS; y++) {
    for (let x = 0; x < PUYO_COLS; x++) {
      const cell = board[y][x];
      out += cell === null ? 0 : cell === NUISANCE ? 5 : cell + 1;
    }
  }
  return out;
}

export function isPuyoBoardString(str) {
  return typeof str === 'string' && str.length === PUYO_BOARD_SIZE && /^[0-5]+$/.test(str);
}

export function puyoStackHeight(str) {
  const first = str.search(/[1-5]/);
  return first < 0 ? 0 : PUYO_ROWS - PUYO_HIDDEN - Math.floor(first / PUYO_COLS);
}
