import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import * as ledger from './ledger.js';
import { charge } from './formbar.js';
import { readImage } from './images.js';
import { grantItem } from './profiles.js';

// custom pictures and ranks players pay for. every one waits here until an admin approves or rejects it.
// an item goes paying -> pending -> approved or rejected. the fee is never given back
const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data');
const file = path.join(dataDir, 'custom.json');
const pendingDir = path.join(dataDir, 'pending'); // not served to the public, only admins and the owner can see these
export const avatarDir = path.join(dataDir, 'avatars');

let state = { nextId: 1, items: [] };

try {
  state = { ...state, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
} catch (err) {
  if (err.code !== 'ENOENT') {
    console.error('could not read data/custom.json, fix or delete it:', err.message);
    process.exit(1);
  }
}

function save() {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(state));
  fs.renameSync(file + '.tmp', file);
}

function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// a payment we never heard back about needs an admin to look at it
let fixed = false;
for (const item of state.items) {
  if (item.status === 'paying') {
    item.status = 'unsure';
    item.note = 'the server stopped before the payment was confirmed';
    fixed = true;
  }
}
if (fixed) save();

function cleanText(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);
}

const hexColor = /^#[0-9a-fA-F]{6}$/;

// what the player sees about one of their own items
function viewOf(item) {
  return { id: item.id, kind: item.kind, title: item.title, status: item.status, at: item.at, reason: item.reason || null, hasImage: !!item.file, key: item.status === 'approved' ? item.key : undefined };
}

export function customOf(userId) {
  return state.items.filter((item) => item.userId === userId).map(viewOf).reverse();
}

// the details of every approved rank, the browsers use them to draw the badge
export function approvedRanks() {
  const ranks = {};
  for (const item of state.items) {
    if (item.kind !== 'rank' || item.status !== 'approved') continue;
    ranks[item.key] = {
      name: item.title,
      text: item.text,
      bg: item.bg,
      color: item.color,
      border: item.border || undefined,
      image: item.file ? `/avatars/${item.file}` : undefined,
    };
  }
  return ranks;
}

const busy = new Set(); // user ids with a submission in progress
const recent = new Map(); // userId:requestId -> the answer already given, so a retry doesn't charge twice

// body: { kind: 'picture' | 'rank', image (base64, optional for a text rank), title, text, bg, color, border }
export async function submit(user, body, pin, requestId) {
  if (typeof requestId !== 'string' || requestId.length < 8 || requestId.length > 64) throw fail(400, 'bad request id');
  if (!/^\d{1,10}$/.test(String(pin))) throw fail(400, 'enter your Formbar PIN (numbers only)');

  const key = `${user.id}:${requestId}`;
  for (const [k, old] of recent) if (Date.now() - old.time > 10 * 60 * 1000) recent.delete(k);
  if (recent.has(key)) return recent.get(key).result;

  const kind = body.kind;
  if (kind !== 'picture' && kind !== 'rank') throw fail(400, 'pick a picture or a rank');

  const image = body.image ? readImage(body.image) : null;
  if (body.image && !image) throw fail(400, 'pictures have to be png, jpg, gif or webp');
  if (kind === 'picture' && !image) throw fail(400, 'a picture needs an image');

  const title = cleanText(body.title, 24);
  const item = { kind, title: title || 'Custom picture' };
  if (kind === 'rank') {
    if (!title) throw fail(400, 'give your rank a name');
    if (!image && (!hexColor.test(body.bg) || !hexColor.test(body.color))) throw fail(400, 'pick the colors for your rank');
    item.text = cleanText(body.text, 80);
    item.bg = hexColor.test(body.bg) ? body.bg : '#000000';
    item.color = hexColor.test(body.color) ? body.color : '#ffffff';
    if (hexColor.test(body.border)) item.border = body.border;
  }

  if (busy.has(user.id)) throw fail(409, 'a payment is already going through');
  busy.add(user.id);

  try {
    const price = config.customPrice[kind];
    const entry = { id: state.nextId++, userId: user.id, name: user.name, ...item, price, at: Date.now(), status: 'paying', file: null };

    // the image is saved before the payment, so a crash can never leave a paid item without its picture
    if (image) {
      entry.file = `c${entry.id}-${crypto.randomBytes(4).toString('hex')}.${image.ext}`;
      fs.mkdirSync(pendingDir, { recursive: true });
      fs.writeFileSync(path.join(pendingDir, entry.file), image.data);
    }
    state.items.push(entry);
    save();

    const record = ledger.begin({ userId: user.id, name: user.name, kind: 'custom', item: `${kind}: ${entry.title}`, amount: price, ref: `custom-${entry.id}` });
    const paid = await charge(user.id, price, String(pin), `Form-Tris! custom ${kind}: ${entry.title}`);
    if (!paid.ok) {
      ledger.finish(record, paid.unsure ? 'unsure' : 'failed', paid.message);
      if (paid.unsure) {
        entry.status = 'unsure';
        entry.note = paid.message;
        save();
        throw fail(502, "We couldn't confirm the payment with Formbar. Check your Digipogs before trying again. If you were charged, an admin can look at your submission.");
      }
      // nothing was charged, so the submission is forgotten
      state.items = state.items.filter((i) => i !== entry);
      if (entry.file) fs.rm(path.join(pendingDir, entry.file), () => {});
      save();
      throw fail(402, paid.message);
    }

    ledger.finish(record, 'paid');
    entry.status = 'pending';
    save();
    const result = { id: entry.id, price };
    recent.set(key, { result, time: Date.now() });
    return result;
  } finally {
    busy.delete(user.id);
  }
}

// ---- for admins

export function pendingList() {
  const wanted = ['pending', 'unsure'];
  const open = state.items.filter((item) => wanted.includes(item.status));
  const done = state.items.filter((item) => !wanted.includes(item.status) && item.status !== 'paying').slice(-20);
  const show = (item) => ({ ...viewOf(item), userId: item.userId, player: item.name, text: item.text, bg: item.bg, color: item.color, border: item.border, note: item.note, reviewedBy: item.reviewedBy });
  return { open: open.map(show), done: done.reverse().map(show) };
}

function find(id) {
  const item = state.items.find((i) => i.id === Number(id));
  if (!item) throw fail(404, 'no such submission');
  return item;
}

// the image of a submission that is still waiting, or null if it has none
export function imagePath(id) {
  const item = find(id);
  if (!item.file) return null;
  const folder = item.status === 'approved' ? avatarDir : pendingDir;
  return path.join(folder, item.file);
}

export function canSeeImage(id, user, isAdmin) {
  const item = find(id);
  return isAdmin || item.userId === user.id;
}

export function approve(id, admin) {
  const item = find(id);
  if (item.status !== 'pending' && item.status !== 'unsure') throw fail(409, 'that one was already reviewed');

  // the picture moves to the public folder, from here on anybody can load it
  if (item.file) {
    fs.mkdirSync(avatarDir, { recursive: true });
    fs.renameSync(path.join(pendingDir, item.file), path.join(avatarDir, item.file));
  }
  item.key = item.kind === 'rank' ? `custom-${item.id}` : `upload:${item.file}`;
  item.status = 'approved';
  item.reviewedBy = admin.name;
  item.reviewedAt = Date.now();
  grantItem(item.userId, item.key);
  save();
  ledger.finishByRef(`custom-${item.id}`, 'paid');
  ledger.add({ userId: item.userId, name: item.name, kind: 'review', item: `${item.kind}: ${item.title}`, amount: 0, status: 'free', note: `approved by ${admin.name}` });
  return item.key;
}

// the fee stays with the pool, the player is told why
export function reject(id, admin, reason) {
  const item = find(id);
  if (item.status !== 'pending' && item.status !== 'unsure') throw fail(409, 'that one was already reviewed');
  if (item.file) fs.rm(path.join(pendingDir, item.file), () => {});
  item.file = null;
  item.status = 'rejected';
  item.reason = cleanText(reason, 200) || null;
  item.reviewedBy = admin.name;
  item.reviewedAt = Date.now();
  save();
  ledger.add({ userId: item.userId, name: item.name, kind: 'review', item: `${item.kind}: ${item.title}`, amount: 0, status: 'free', note: `rejected by ${admin.name}, fee kept${item.reason ? `: ${item.reason}` : ''}` });
}
