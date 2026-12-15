import crypto from 'node:crypto';
import { config } from './config.js';
import * as ledger from './ledger.js';
import { charge } from './formbar.js';
import { getPrice, addScore } from './leaderboard.js';
import { recordSolo } from './profiles.js';
import { SPRINT_LINES } from '../src/game/constants.js';

const modes = ['normal', 'sprint', 'blast', 'puyo', 'sand'];
const busy = new Set(); // user ids with a payment in progress
const recent = new Map(); // userId:requestId -> the round we already gave out
const openRounds = new Map(); // roundId -> who paid for it and when, until its score comes in
const MIN_SPRINT_MS = 10000; // nobody clears 40 lines faster than this

function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function forgetOld() {
  for (const [key, entry] of recent) {
    if (Date.now() - entry.time > 10 * 60 * 1000) recent.delete(key);
  }

  // an open round only lives as long as the login cookie does
  for (const [id, round] of openRounds) {
    if (Date.now() - round.start > 8 * 60 * 60 * 1000) openRounds.delete(id);
  }
}

export async function startRound(user, mode, pin, requestId, expectedCost) {
  if (!modes.includes(mode)) throw fail(400, 'unknown game mode');
  if (typeof requestId !== 'string' || requestId.length < 8 || requestId.length > 64) {
    throw fail(400, 'bad request id');
  }

  // the user comes from the server-side session (set at login), never from an id sent by the browser

  // a retry of the same request gets the same round back instead of a second charge
  forgetOld();
  const key = `${user.id}:${requestId}`;
  if (recent.has(key)) return recent.get(key).round;

  // stops double clicks and two tabs from charging twice at the same moment
  if (busy.has(user.id)) throw fail(409, 'a payment is already going through');
  busy.add(user.id);

  try {
    const free = user.id === config.ownerId;
    const cost = free ? 0 : getPrice(user.id);

    if (!free) {
      if (!/^\d{1,10}$/.test(String(pin))) throw fail(400, 'enter your Formbar PIN (numbers only)');

      // rankings change, so only charge the price the player was actually shown
      if (expectedCost !== cost) throw fail(409, `the price is now ${cost} Digipogs, please check it and try again`);

      // formbar RC wants the pin as a string (it can start with 0). the payment is written in the ledger before and after
      const record = ledger.begin({ userId: user.id, name: user.name, kind: 'round', item: mode, amount: cost });
      const paid = await charge(user.id, cost, String(pin));
      if (!paid.ok) {
        ledger.finish(record, paid.unsure ? 'unsure' : 'failed', paid.message);
        throw fail(402, paid.message);
      }
      ledger.finish(record, 'paid');
    } else {
      ledger.add({ userId: user.id, name: user.name, kind: 'round', item: mode, amount: 0, status: 'free', note: 'owner plays free' });
    }

    const round = { roundId: crypto.randomUUID(), mode, paid: cost };
    recent.set(key, { round, time: Date.now() });
    openRounds.set(round.roundId, { userId: user.id, mode, start: Date.now() });
    return round;
  } finally {
    busy.delete(user.id);
  }
}

// the game runs in the browser so the server can't replay it, these checks just throw out results that can't be real
function checkResult(round, r) {
  for (const n of [r.score, r.lines, r.level, r.time, r.tspins, r.tetrises, r.perfects, r.combo]) {
    if (!Number.isInteger(n) || n < 0) return 'bad numbers';
  }
  if (typeof r.won !== 'boolean') return 'bad numbers';
  if (r.b2bs !== undefined && (!Number.isInteger(r.b2bs) || r.b2bs < 0 || r.b2bs > r.tspins + r.tetrises)) return 'too many back-to-backs';

  // the game clock can't run longer than the round has been open, minus the 3 second countdown
  const elapsed = Date.now() - round.start;
  if (r.time > elapsed - 2500) return 'time is longer than the round';

  // the clear counts have to fit inside the lines. a perfect clear takes at least 2 lines, a combo of n takes n + 1 clears
  if (r.tspins + r.tetrises * 4 > r.lines) return 'more clears than lines';
  if (r.perfects * 2 > r.lines) return 'too many perfect clears';
  if (r.combo > Math.max(0, r.lines - 1)) return 'combo is longer than the lines';

  if (round.mode === 'sprint') {
    if (!r.won) {
      // a failed race never reaches 40 lines, since reaching them ends it as a win
      if (r.lines >= SPRINT_LINES) return 'race was not lost';
      if (r.lines > (r.time / 1000) * 4 + 4) return 'too many lines for the time';
      return null;
    }
    // the last clear can overshoot 40 by up to 3 lines
    if (r.lines < SPRINT_LINES || r.lines > SPRINT_LINES + 3) return 'sprint was not finished';
    if (r.time < MIN_SPRINT_MS) return 'sprint is too fast to be real';
    return null;
  }

  if (r.won) return 'normal rounds can not be won';
  if (r.level !== Math.floor(r.lines / 10) + 1) return 'level does not match lines';
  if (r.lines > (r.time / 1000) * 4 + 4) return 'too many lines for the time';
  if (r.score > (r.lines * 2000 + 3000) * r.level) return 'score is too high for the lines';
  return null;
}

// block blast has no levels or t-spins, so it gets its own checks
function checkBlast(round, r) {
  for (const n of [r.score, r.lines, r.moves, r.time, r.perfects, r.combo]) {
    if (!Number.isInteger(n) || n < 0) return 'bad numbers';
  }
  if (r.time > Date.now() - round.start) return 'time is longer than the round';

  // nobody places more than a few pieces a second
  if (r.moves < 1 || r.moves > (r.time / 1000) * 5 + 3) return 'too many moves for the time';
  // the biggest piece can finish 6 lines at once
  if (r.lines > r.moves * 6) return 'too many lines for the moves';
  if (r.combo > Math.max(0, r.lines - 1)) return 'combo is longer than the lines';
  if (r.perfects > r.lines) return 'too many perfect clears';

  // a piece adds 9 points at most, a clear is worth up to 60 per line plus 10 per combo level, and a perfect clear 100
  const most = r.moves * 9 + r.lines * 60 + r.combo * 10 * r.lines + r.perfects * 100;
  if (r.score > most) return 'score is too high for the moves';
  return null;
}

// puyo puyo has no lines. lines is the number of puyos popped and combo is the longest chain
function checkPuyo(round, r) {
  for (const n of [r.score, r.lines, r.level, r.time, r.perfects, r.combo]) {
    if (!Number.isInteger(n) || n < 0) return 'bad numbers';
  }
  if (r.time > Date.now() - round.start - 2500) return 'time is longer than the round';

  // every pop is 4 puyos or more, and a chain step takes about half a second
  if (r.combo > r.lines / 4) return 'chain is longer than the puyos popped';
  if (r.perfects > r.lines / 4) return 'too many all clears';
  if (r.lines > (r.time / 1000) * 8 + 8) return 'too many puyos for the time';
  if (r.level !== Math.min(Math.floor(r.lines / 30) + 1, 15)) return 'level does not match the puyos';

  // the biggest step of a chain is worth about 10 points per puyo for every 700 of bonus, plus dropping and all clears
  if (r.score > r.lines * 7000 + (r.time / 1000) * 40 + r.perfects * 2100 + 100) return 'score is too high for the puyos';
  return null;
}

// sandtris has no lines either. lines is the number of grains cleared and combo is the longest chain
function checkSand(round, r) {
  for (const n of [r.score, r.lines, r.level, r.time, r.perfects, r.combo]) {
    if (!Number.isInteger(n) || n < 0) return 'bad numbers';
  }
  if (r.time > Date.now() - round.start - 2500) return 'time is longer than the round';

  // a piece is 144 grains and the rain is slow, so only so many grains can be there to clear
  if (r.lines > (r.time / 1000) * 700 + 400) return 'too many grains for the time';
  // a clear is at least a row of 60 grains, and a chain is a run of clears
  if (r.combo > r.lines / 60) return 'chain is longer than the grains cleared';
  if (r.perfects > r.lines / 60) return 'too many all clears';
  if (r.level !== Math.min(Math.floor(r.lines / 1500) + 1, 20)) return 'level does not match the grains';

  // a grain is worth its chain step times the level, and an all clear adds 5000 per level
  if (r.score > r.lines * r.combo * r.level + r.perfects * 5000 * r.level) return 'score is too high for the grains';
  return null;
}

// records a finished round, only for a round this player paid for. every finished round counts toward the
// profile, but only a score (or a finished race) goes on the leaderboard
export function finishRound(user, roundId, result) {
  const round = openRounds.get(roundId);
  if (!round || round.userId !== user.id) throw fail(400, 'there is no open round for this score');
  openRounds.delete(roundId); // one result per round, even a rejected one uses it up

  const checks = { blast: checkBlast, puyo: checkPuyo, sand: checkSand };
  const problem = (checks[round.mode] || checkResult)(round, result);
  if (problem) {
    console.log(`score from user ${user.id} rejected: ${problem}`);
    throw fail(400, 'that score could not be verified, so it was not saved');
  }

  // the profile expects the fields the other modes send, block blast has none of them
  const stats = round.mode === 'blast' ? { ...result, level: 1, tspins: 0, tetrises: 0, won: false } : result;
  const earned = recordSolo(user, round.mode, stats);

  let saved = { rank: null, isNewBest: false };
  if (round.mode === 'sprint' && result.won) saved = addScore(user, 'sprint', result.time);
  if (round.mode === 'normal' && result.score > 0) saved = addScore(user, 'normal', result.score);
  if (round.mode === 'blast' && result.score > 0) saved = addScore(user, 'blast', result.score);
  if (round.mode === 'puyo' && result.score > 0) saved = addScore(user, 'puyo', result.score);
  if (round.mode === 'sand' && result.score > 0) saved = addScore(user, 'sand', result.score);

  return { ...saved, ...earned };
}
