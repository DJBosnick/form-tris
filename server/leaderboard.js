import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';

const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data');
const file = path.join(dataDir, 'leaderboard.json');

// one best result per player in each mode, keyed by formbar user id
// normal, blast, puyo and sand keep the score, sprint keeps the time in ms
const boards = { normal: {}, sprint: {}, blast: {}, puyo: {}, sand: {} };

try {
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  boards.normal = saved.normal || {};
  boards.sprint = saved.sprint || {};
  boards.blast = saved.blast || {};
  boards.puyo = saved.puyo || {};
  boards.sand = saved.sand || {};
} catch (err) {
  // no file just means nobody has played yet, anything else we don't want to overwrite
  if (err.code !== 'ENOENT') {
    console.error('could not read data/leaderboard.json, fix or delete it:', err.message);
    process.exit(1);
  }
}

function save() {
  fs.mkdirSync(dataDir, { recursive: true });
  // write a temp file and swap it in, so a crash can't leave half a file behind
  fs.writeFileSync(file + '.tmp', JSON.stringify(boards, null, 2));
  fs.renameSync(file + '.tmp', file);
}

// best first: highest score for normal, blast, puyo and sand, lowest time for sprint. a tie goes to whoever got there first
function sorted(mode) {
  const list = Object.values(boards[mode]);
  list.sort((a, b) => {
    const diff = mode === 'sprint' ? a.value - b.value : b.value - a.value;
    return diff || a.date - b.date;
  });
  return list;
}

export function addScore(user, mode, value) {
  const old = boards[mode][user.id];
  const better = !old || (mode === 'sprint' ? value < old.value : value > old.value);

  if (better) {
    boards[mode][user.id] = { userId: user.id, name: user.name, value, date: Date.now() };
  } else {
    old.name = user.name; // formbar names can change
  }
  save();

  const rank = sorted(mode).findIndex((entry) => entry.userId === user.id) + 1;
  return { rank, isNewBest: better };
}

// the biggest discount a player has earned on either board, as a percent
export function getDiscount(userId) {
  let best = 0;
  for (const mode of Object.keys(boards)) {
    const place = sorted(mode).findIndex((entry) => entry.userId === userId);
    if (place >= 0 && place < config.discounts.length) best = Math.max(best, config.discounts[place]);
  }
  return best;
}

// what the player pays right now. formbar only takes whole digipogs (it rounds down anything else),
// so the discounted price is rounded to the nearest whole one here, where we can see it
export function getPrice(userId, base = config.roundCost) {
  return Math.round((base * (100 - getDiscount(userId))) / 100);
}

// the multiplayer entry fee has its own base price, with the same discounts
export function getEntryPrice(userId) {
  return getPrice(userId, config.multiplayerCost);
}

// takes a player off a board (an admin does this for cheated scores). returns true if they were on it
export function removeScore(userId, mode) {
  if (!boards[mode] || !boards[mode][userId]) return false;
  delete boards[mode][userId];
  save();
  return true;
}

// a player's best result and place on each board, null where they have none. the profile page reads this
export function getBests(userId) {
  const result = {};
  for (const mode of Object.keys(boards)) {
    const place = sorted(mode).findIndex((entry) => entry.userId === userId);
    result[mode] = place >= 0 ? { value: boards[mode][userId].value, rank: place + 1 } : null;
  }
  return result;
}

export function getBoards(userId) {
  const result = {};

  for (const mode of Object.keys(boards)) {
    const list = sorted(mode);
    const entries = list.slice(0, config.boardSize).map((entry, i) => ({
      rank: i + 1,
      userId: entry.userId,
      name: entry.name,
      value: entry.value,
      discount: config.discounts[i] || 0,
    }));

    // players outside the top rows still get to see where they are
    const place = list.findIndex((entry) => entry.userId === userId);
    const you = place >= config.boardSize ? { rank: place + 1, value: list[place].value } : null;

    result[mode] = { entries, you };
  }
  return result;
}
