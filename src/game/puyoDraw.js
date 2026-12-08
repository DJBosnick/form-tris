import { PUYO_COLS, PUYO_ROWS, PUYO_HIDDEN, NUISANCE, satellite, incomingIcons } from './puyo.js';

export const PUYO_CELL = 48; // 3x the 16 pixel sprites

// the sprite sheet has 5 colors, each one takes two rows of 16 cells (17 pixels apart, with a 1 pixel line between them)
// the top row has the shapes for every way a puyo can be joined to its neighbours, the bottom row has the pop frames
const SHEET_ROW = [0, 4, 8, 2]; // red, green, blue, yellow
const NUISANCE_FRAME = { col: 3, row: 1 }; // the plain grey blob
const FLASH_FRAMES = [2, 3]; // white outline, white blob
const SPARKLE_FRAMES = [5, 6];
const PITCH = 17;

// colors for the small previews of other players' boards
export const PUYO_RGB = ['#ed1c24', '#5cf000', '#0a7fc8', '#ffe000'];
export const NUISANCE_RGB = '#d4d4d8';

let sheet = null; // the sheet with its background taken out, ready once it has loaded

function loadSheet() {
  if (sheet) return;
  const img = new Image();
  img.src = '/img/Puyo_1.png';
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);

    // the sheet has a teal background and slightly darker teal cells, neither is part of a puyo
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < data.data.length; i += 4) {
      const [r, g, b] = [data.data[i], data.data[i + 1], data.data[i + 2]];
      if (r === 0 && ((g === 108 && b === 108) || (g === 64 && b === 64))) data.data[i + 3] = 0;
    }
    ctx.putImageData(data, 0, 0);
    sheet = canvas;
  };
}
loadSheet();

function sprite(ctx, col, row, x, y, size) {
  if (!sheet) return;
  ctx.drawImage(sheet, col * PITCH + 1, row * PITCH + 1, 16, 16, x, y, size, size);
}

// which neighbours a puyo is joined to: down 1, up 2, right 4, left 8. that number is also its place in the top row
function joinedTo(board, x, y) {
  const color = board[y][x];
  const same = (dx, dy) => {
    const nx = x + dx;
    const ny = y + dy;
    return nx >= 0 && nx < PUYO_COLS && ny >= PUYO_HIDDEN && ny < PUYO_ROWS && board[ny][nx] === color;
  };
  return (same(0, 1) ? 1 : 0) + (same(0, -1) ? 2 : 0) + (same(1, 0) ? 4 : 0) + (same(-1, 0) ? 8 : 0);
}

function drawPuyo(ctx, color, joined, x, y, size) {
  if (color === NUISANCE) return sprite(ctx, NUISANCE_FRAME.col, NUISANCE_FRAME.row, x, y, size);
  sprite(ctx, joined, SHEET_ROW[color], x, y, size);
}

// a puyo in the middle of popping: it flashes white, then breaks into sparks
function drawPopping(ctx, color, joined, x, y, size, t) {
  if (color === NUISANCE) {
    sprite(ctx, SPARKLE_FRAMES[0], NUISANCE_FRAME.row, x, y, size);
    return;
  }
  const row = SHEET_ROW[color];
  if (t < 0.5) {
    const step = Math.floor(t * 10) % 2; // blinks between the normal shape and the white ones
    if (step === 0) sprite(ctx, joined, row, x, y, size);
    else sprite(ctx, FLASH_FRAMES[Math.floor(t * 20) % 2], row + 1, x, y, size);
  } else {
    sprite(ctx, SPARKLE_FRAMES[t < 0.75 ? 0 : 1], row + 1, x, y, size);
  }
}

export function drawPuyoBoard(ctx, game) {
  const cell = PUYO_CELL;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, PUYO_COLS * cell, (PUYO_ROWS - PUYO_HIDDEN) * cell);

  // the red cross over the column where you lose. it is drawn first so puyos cover it and only an empty spot shows it
  const cx = 2 * cell + cell / 2;
  const cy = cell / 2;
  ctx.strokeStyle = 'rgba(239, 68, 68, 0.5)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - 9, cy - 9);
  ctx.lineTo(cx + 9, cy + 9);
  ctx.moveTo(cx + 9, cy - 9);
  ctx.lineTo(cx - 9, cy + 9);
  ctx.stroke();

  // the puyos that are flashing, so they can be drawn differently
  const popping = new Set();
  if (game.popping) {
    for (const g of game.popping.groups) for (const c of g.cells) popping.add(c.y * PUYO_COLS + c.x);
    for (const c of game.popping.nuisance) popping.add(c.y * PUYO_COLS + c.x);
  }
  const t = game.phase === 'pop' ? Math.min(game.timer / 420, 1) : 0;

  for (let y = PUYO_HIDDEN; y < PUYO_ROWS; y++) {
    for (let x = 0; x < PUYO_COLS; x++) {
      const color = game.board[y][x];
      if (color === null) continue;
      const joined = color === NUISANCE ? 0 : joinedTo(game.board, x, y);
      const px = x * cell;
      const py = (y - PUYO_HIDDEN) * cell;
      if (popping.has(y * PUYO_COLS + x)) drawPopping(ctx, color, joined, px, py, cell, t);
      else drawPuyo(ctx, color, joined, px, py, cell);
    }
  }

  // the pair that is falling
  const p = game.pair;
  if (p && game.state === 'playing') {
    const s = satellite(p);
    // a pair of one color is drawn joined. the numbers are the join bits (down 1, up 2, right 4, left 8) for each rotation
    const pivotJoins = [2, 4, 1, 8];
    const satelliteJoins = [1, 8, 2, 4];
    const pj = p.a === p.b ? pivotJoins[p.rot] : 0;
    const sj = p.a === p.b ? satelliteJoins[p.rot] : 0;
    drawPuyo(ctx, p.b, sj, s.x * cell, (s.y - PUYO_HIDDEN) * cell, cell);
    drawPuyo(ctx, p.a, pj, p.x * cell, (p.y - PUYO_HIDDEN) * cell, cell);
  }
}

// the next pairs, drawn stacked in a small canvas. the second puyo of a pair goes on top, like it falls
export function drawPairPreview(ctx, pair, width, height) {
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, width, height);
  if (!pair) return;
  const size = 28;
  const x = (width - size) / 2;
  const top = (height - size * 2) / 2;
  const same = pair[0] === pair[1];
  drawPuyo(ctx, pair[1], same ? 1 : 0, x, top, size);
  drawPuyo(ctx, pair[0], same ? 2 : 0, x, top + size, size);
}

// another player's board from the network (see encodePuyoBoard) as small flat dots
export function drawMiniPuyo(ctx, board, cell) {
  const rows = PUYO_ROWS - PUYO_HIDDEN;
  ctx.clearRect(0, 0, PUYO_COLS * cell, rows * cell);
  for (let i = 0; i < board.length; i++) {
    if (board[i] === '0') continue;
    ctx.fillStyle = board[i] === '5' ? NUISANCE_RGB : PUYO_RGB[Number(board[i]) - 1];
    ctx.fillRect((i % PUYO_COLS) * cell, Math.floor(i / PUYO_COLS) * cell, cell - 1, cell - 1);
  }
}

// the nuisance that is about to land, drawn above the board like in the real game: small (1), large (6), rock (30), star (180), crown (360)
export const INCOMING_H = 34;

function star(ctx, cx, cy, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? r : r * 0.45;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    ctx.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
  }
  ctx.closePath();
  ctx.fill();
}

function drawIcon(ctx, id, x) {
  const mid = INCOMING_H / 2;
  if (id === 'small') {
    sprite(ctx, NUISANCE_FRAME.col, NUISANCE_FRAME.row, x, mid - 11, 22);
    return 24;
  }
  if (id === 'big') {
    sprite(ctx, NUISANCE_FRAME.col, NUISANCE_FRAME.row, x, mid - 16, 32);
    return 34;
  }
  if (id === 'rock') {
    ctx.fillStyle = '#8b8b99';
    ctx.strokeStyle = '#3d3d47';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + 4, mid + 14);
    ctx.lineTo(x, mid);
    ctx.lineTo(x + 8, mid - 14);
    ctx.lineTo(x + 24, mid - 14);
    ctx.lineTo(x + 32, mid);
    ctx.lineTo(x + 28, mid + 14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    return 36;
  }
  if (id === 'star') {
    star(ctx, x + 16, mid, 16, '#facc15');
    return 34;
  }
  // crown
  ctx.fillStyle = '#facc15';
  ctx.beginPath();
  ctx.moveTo(x, mid + 12);
  ctx.lineTo(x + 2, mid - 10);
  ctx.lineTo(x + 11, mid);
  ctx.lineTo(x + 18, mid - 14);
  ctx.lineTo(x + 25, mid);
  ctx.lineTo(x + 34, mid - 10);
  ctx.lineTo(x + 36, mid + 12);
  ctx.closePath();
  ctx.fill();
  return 40;
}

export function drawIncoming(ctx, count, width) {
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, width, INCOMING_H);
  let x = 2;
  for (const id of incomingIcons(count)) {
    if (x > width - 40) {
      ctx.fillStyle = '#f1f1f5';
      ctx.font = '16px Minecraft, monospace';
      ctx.fillText('+', x, INCOMING_H / 2 + 6);
      break;
    }
    x += drawIcon(ctx, id, x);
  }
}
