// the small drawing helpers the editor tools use. everything works on whole pixels, so pixel art stays crisp

// one brush dab, a square or a round blob, centered on x, y
export function stamp(ctx, x, y, size, round) {
  const r = Math.floor(size / 2);
  if (!round || size <= 2) {
    ctx.fillRect(x - r, y - r, size, size);
    return;
  }
  // one rectangle per row, as wide as the circle is at that height
  const half = size / 2;
  for (let j = 0; j < size; j++) {
    const dy = j + 0.5 - half;
    const dx = Math.sqrt(Math.max(half * half - dy * dy, 0));
    const left = Math.ceil(half - dx - 0.5);
    const right = Math.floor(half + dx - 0.5);
    if (right >= left) ctx.fillRect(x - r + left, y - r + j, right - left + 1, 1);
  }
}

// calls plot for every pixel on the line between two points
export function line(x0, y0, x1, y1, plot) {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  while (true) {
    plot(x0, y0);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
}

// the outline of an ellipse that fits in the box from x0, y0 to x1, y1 (inclusive)
export function ellipseOutline(x0, y0, x1, y1, plot) {
  let a = Math.abs(x1 - x0);
  const b = Math.abs(y1 - y0);
  let b1 = b & 1;
  let dx = 4 * (1 - a) * b * b;
  let dy = 4 * (b1 + 1) * a * a;
  let err = dx + dy + b1 * a * a;
  if (x0 > x1) {
    x0 = x1;
    x1 += a;
  }
  if (y0 > y1) y0 = y1;
  y0 += (b + 1) >> 1;
  y1 = y0 - b1;
  a = 8 * a * a;
  b1 = 8 * b * b;
  do {
    plot(x1, y0);
    plot(x0, y0);
    plot(x0, y1);
    plot(x1, y1);
    const e2 = 2 * err;
    if (e2 <= dy) {
      y0++;
      y1--;
      err += dy += a;
    }
    if (e2 >= dx || 2 * err > dy) {
      x0++;
      x1--;
      err += dx += b1;
    }
  } while (x0 <= x1);
  while (y0 - y1 < b) {
    plot(x0 - 1, y0);
    plot(x1 + 1, y0++);
    plot(x0 - 1, y1);
    plot(x1 + 1, y1--);
  }
}

// a filled ellipse, one rectangle per row
export function ellipseFill(ctx, x0, y0, x1, y1) {
  if (x0 > x1) [x0, x1] = [x1, x0];
  if (y0 > y1) [y0, y1] = [y1, y0];
  const rx = (x1 - x0 + 1) / 2;
  const ry = (y1 - y0 + 1) / 2;
  const cx = x0 + rx;
  const cy = y0 + ry;
  for (let y = y0; y <= y1; y++) {
    const t = (y + 0.5 - cy) / ry;
    const dx = rx * Math.sqrt(Math.max(1 - t * t, 0));
    const left = Math.ceil(cx - dx - 0.5);
    const right = Math.floor(cx + dx - 0.5);
    if (right >= left) ctx.fillRect(left, y, right - left + 1, 1);
  }
}

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

// the pixels a flood fill or the magic wand would reach. returns a Uint8Array (1 = reached), compares against ref's pixels
// ref is the ImageData to look at, tolerance 0-255 is how different a color may be, contiguous false means every similar pixel
export function floodMask(ref, sx, sy, tolerance, contiguous) {
  const { width: w, height: h, data } = ref;
  const mask = new Uint8Array(w * h);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return mask;

  const start = (sy * w + sx) * 4;
  const target = [data[start], data[start + 1], data[start + 2], data[start + 3]];
  const same = (i) => {
    for (let c = 0; c < 4; c++) if (Math.abs(data[i * 4 + c] - target[c]) > tolerance) return false;
    return true;
  };

  if (!contiguous) {
    for (let i = 0; i < w * h; i++) if (same(i)) mask[i] = 1;
    return mask;
  }
  const stack = [sy * w + sx];
  while (stack.length) {
    const i = stack.pop();
    if (mask[i] || !same(i)) continue;
    mask[i] = 1;
    const x = i % w;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (i >= w) stack.push(i - w);
    if (i < w * (h - 1)) stack.push(i + w);
  }
  return mask;
}
