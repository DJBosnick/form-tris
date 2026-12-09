import { SHAPES } from './constants.js';
import { SAND_COLS, SAND_ROWS, BLOCK, DANGER_ROW, landingY, decodeSandBoard } from './sand.js';

export const SAND_CELL = 6; // one grain is 6 pixels, so a piece block is 36
export const SAND_CANVAS = { width: SAND_COLS * SAND_CELL, height: SAND_ROWS * SAND_CELL };

// the four sand colors, they match the colors the other modes use
export const SAND_RGB = [null, [239, 68, 68], [250, 204, 21], [74, 222, 128], [59, 130, 246]];
const SHADES = [0.88, 0.96, 1.04, 1.12]; // every grain is a touch lighter or darker, which is what makes it look like sand
const FLASH_MS = 280;

// the colors as numbers the pixel buffer takes: little endian, so alpha first and then blue, green, red
const PALETTE = new Uint32Array(8 * 4);
for (let color = 1; color <= 4; color++) {
  for (let shade = 0; shade < 4; shade++) {
    const [r, g, b] = SAND_RGB[color].map((c) => Math.min(255, Math.round(c * SHADES[shade])));
    PALETTE[color | (shade << 3)] = ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
  }
}
const MINI = [0, ...SAND_RGB.slice(1).map(([r, g, b]) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0)];

function makeBuffer() {
  const canvas = document.createElement('canvas');
  canvas.width = SAND_COLS;
  canvas.height = SAND_ROWS;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(SAND_COLS, SAND_ROWS);
  return { canvas, ctx, image, pixels: new Uint32Array(image.data.buffer) };
}

function drawBlock(ctx, x, y, size, color) {
  const [r, g, b] = SAND_RGB[color];
  ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.fillRect(x, y, size, 3);
  ctx.fillRect(x, y, 3, size);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.fillRect(x, y + size - 3, size, 3);
  ctx.fillRect(x + size - 3, y, 3, size);
}

// one board that is drawn every frame. the grains are drawn into a small buffer, one pixel each, and scaled up
export function makeSandRenderer() {
  const buf = makeBuffer();
  let flashes = []; // { cells, at } the grains that were just cleared, they flash white for a moment

  function flash(cells) {
    flashes.push({ cells, at: performance.now() });
  }

  function draw(ctx, game) {
    const { pixels, image } = buf;
    const grid = game.grid;
    for (let i = 0; i < grid.length; i++) pixels[i] = grid[i] === 0 ? 0 : PALETTE[grid[i]];

    const now = performance.now();
    flashes = flashes.filter((f) => now - f.at < FLASH_MS);
    for (const f of flashes) {
      const a = 1 - (now - f.at) / FLASH_MS;
      const w = Math.round(255 * a);
      for (const idx of f.cells) {
        if (grid[idx] === 0) pixels[idx] = ((Math.round(200 * a) << 24) | (w << 16) | (w << 8) | w) >>> 0;
      }
    }
    buf.ctx.putImageData(image, 0, 0);

    ctx.clearRect(0, 0, SAND_CANVAS.width, SAND_CANVAS.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(buf.canvas, 0, 0, SAND_CANVAS.width, SAND_CANVAS.height);

    // the line where a new piece starts, sand above it means the game is about to end
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.45)';
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(0, DANGER_ROW * SAND_CELL + 0.5);
    ctx.lineTo(SAND_CANVAS.width, DANGER_ROW * SAND_CELL + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);

    const p = game.piece;
    if (!p || game.state !== 'playing') return;
    const shape = SHAPES[p.type][p.rot];
    const size = BLOCK * SAND_CELL;

    // where it will land
    const ghostY = landingY(game);
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = `rgb(${SAND_RGB[p.color].join(',')})`;
    ctx.lineWidth = 2;
    for (let r = 0; r < shape.length; r++) {
      for (let c = 0; c < shape.length; c++) {
        if (shape[r][c]) ctx.strokeRect((p.x + c * BLOCK) * SAND_CELL + 2, (ghostY + r * BLOCK) * SAND_CELL + 2, size - 4, size - 4);
      }
    }
    ctx.globalAlpha = 1;

    for (let r = 0; r < shape.length; r++) {
      for (let c = 0; c < shape.length; c++) {
        if (shape[r][c]) drawBlock(ctx, (p.x + c * BLOCK) * SAND_CELL, (p.y + r * BLOCK) * SAND_CELL, size, p.color);
      }
    }
  }

  return { draw, flash };
}

// a piece for the next and hold boxes
export function drawSandPiece(ctx, piece, width, height) {
  ctx.clearRect(0, 0, width, height);
  if (!piece) return;
  const shape = SHAPES[piece.type][0];
  const rows = shape.filter((row) => row.some(Boolean));
  const first = shape.findIndex((row) => row.some(Boolean));
  const cols = shape[0].map((_, c) => shape.some((row) => row[c]));
  const left = cols.indexOf(true);
  const wide = cols.lastIndexOf(true) - left + 1;
  const cell = Math.min(20, Math.floor((width - 10) / Math.max(wide, rows.length)));
  const ox = (width - wide * cell) / 2;
  const oy = (height - rows.length * cell) / 2;
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < wide; c++) {
      if (shape[first + r][left + c]) drawBlock(ctx, ox + c * cell, oy + r * cell, cell, piece.color);
    }
  }
}

// the small preview of another player's board, from the string the server sends
const mini = makeLazyBuffer();

function makeLazyBuffer() {
  let buf = null;
  return () => buf || (buf = makeBuffer());
}

export function drawMiniSand(ctx, board, cell) {
  const grains = board ? decodeSandBoard(board) : null;
  ctx.clearRect(0, 0, SAND_COLS * cell, SAND_ROWS * cell);
  if (!grains) return;
  const buf = mini();
  for (let i = 0; i < grains.length; i++) buf.pixels[i] = MINI[grains[i]];
  buf.ctx.putImageData(buf.image, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(buf.canvas, 0, 0, SAND_COLS * cell, SAND_ROWS * cell);
}

