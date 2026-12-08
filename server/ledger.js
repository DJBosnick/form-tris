import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// every Digipog payment and every free grant, in one place, forever. it is a file with one JSON line per event
// ("add" makes an entry, "set" changes one), so nothing ever gets cut off and a crash can't damage the old lines
const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data');
const file = path.join(dataDir, 'ledger.jsonl');

export const KINDS = {
  round: 'Round',
  entry: 'Multiplayer entry',
  shop: 'Shop',
  custom: 'Custom item',
  gift: 'Gift',
  takeback: 'Taken back',
  'saved-entry': 'Saved entry',
  review: 'Custom review',
};

// status is pending (waiting for Formbar), paid, failed, unsure (Formbar never said) or free (nothing was charged)
const entries = []; // oldest first
const byId = new Map();
let fresh = !fs.existsSync(file);

function append(line) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.appendFileSync(file, JSON.stringify(line) + '\n');
}

function load() {
  if (fresh) return;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((text, i) => {
    if (!text.trim()) return;
    try {
      const line = JSON.parse(text);
      if (line.op === 'add') {
        const { op, ...entry } = line;
        entries.push(entry);
        byId.set(entry.id, entry);
      } else if (line.op === 'set' && byId.has(line.id)) {
        Object.assign(byId.get(line.id), line.changes);
      }
    } catch {
      console.error(`ledger.jsonl line ${i + 1} is damaged and was skipped`);
    }
  });
}
load();

// a payment that was waiting when the server stopped is unknown now
for (const entry of entries) {
  if (entry.status === 'pending') change(entry, { status: 'unsure', note: 'the server stopped before the payment was confirmed' });
}

function change(entry, changes) {
  Object.assign(entry, changes);
  append({ op: 'set', id: entry.id, changes });
}

// userId, name, kind, item (what it was for), amount, status, note, ref (an id from another log, if there is one)
export function add(info) {
  const entry = { id: crypto.randomUUID(), at: Date.now(), amount: 0, status: 'paid', note: '', ...info };
  entries.push(entry);
  byId.set(entry.id, entry);
  append({ op: 'add', ...entry });
  return entry;
}

// written before the charge, so a crash can never lose a payment
export function begin(info) {
  return add({ ...info, status: 'pending' });
}

export function finish(entry, status, note) {
  change(entry, note === undefined ? { status } : { status, note });
}

// changes the newest entry that points at the same id in another log
export function finishByRef(ref, status, note) {
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].ref === ref) return change(entries[i], { status, note });
  }
}

// the first time the ledger exists, the older shop log is copied in so no history is lost
export function backfill(oldLog, entryItem) {
  if (!fresh) return;
  fresh = false;
  for (const e of oldLog) {
    const base = { at: e.at, userId: e.userId, name: e.name, item: e.item, amount: e.price || 0, note: e.note || '', ref: e.id };
    if (e.status === 'gift') add({ ...base, kind: 'gift', status: 'free' });
    else if (e.status === 'taken') add({ ...base, kind: 'takeback', status: 'free' });
    else if (e.item === entryItem && !e.price) add({ ...base, kind: 'saved-entry', status: 'free' });
    else {
      const status = e.status === 'done' || e.status === 'paid' ? 'paid' : e.status === 'failed' ? 'failed' : 'unsure';
      add({ ...base, kind: e.item === entryItem ? 'entry' : 'shop', status });
    }
    entries[entries.length - 1].at = e.at; // keeps the old date, the file keeps the order they were written in
  }
}

// ---- looking things up

function matches(e, f) {
  if (f.kind && e.kind !== f.kind) return false;
  if (f.status && e.status !== f.status) return false;
  if (f.userId && String(e.userId) !== String(f.userId)) return false;
  if (f.from && e.at < f.from) return false;
  if (f.to && e.at > f.to) return false;
  if (f.min && e.amount < f.min) return false;
  if (f.q) {
    const hay = `${e.name} ${e.userId} ${e.item} ${e.note}`.toLowerCase();
    if (!hay.includes(f.q.toLowerCase())) return false;
  }
  return true;
}

function filtered(f) {
  const out = [];
  for (let i = entries.length - 1; i >= 0; i--) if (matches(entries[i], f)) out.push(entries[i]);
  return out.sort((a, b) => b.at - a.at);
}

export function query(f, page = 1, size = 50) {
  const list = filtered(f);
  const pages = Math.max(Math.ceil(list.length / size), 1);
  const at = Math.min(Math.max(page, 1), pages);
  const paid = list.filter((e) => e.status === 'paid');
  return {
    items: list.slice((at - 1) * size, at * size),
    total: list.length,
    page: at,
    pages,
    paidTotal: paid.reduce((sum, e) => sum + e.amount, 0),
  };
}

function csvCell(value) {
  const text = String(value ?? '');
  // a leading = + - or @ would run as a formula in a spreadsheet
  const safe = /^[=+@-]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(f) {
  const rows = [['time', 'player id', 'player', 'type', 'item', 'amount', 'status', 'note']];
  for (const e of filtered(f).slice(0, 100000)) {
    rows.push([new Date(e.at).toISOString(), e.userId, e.name, KINDS[e.kind] || e.kind, e.item, e.amount, e.status, e.note]);
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
}

const day = (time) => new Date(time).toLocaleDateString('en-CA');

// who spent what. only payments that went through count
export function spending(playerCount) {
  const players = new Map();
  const kinds = {};
  const daily = new Map();
  let revenue = 0;
  let count = 0;
  let unsure = 0;
  let unsureAmount = 0;

  for (const e of entries) {
    if (e.status === 'unsure') {
      unsure++;
      unsureAmount += e.amount;
    }
    if (e.status !== 'paid' || e.amount <= 0) continue;
    revenue += e.amount;
    count++;
    kinds[e.kind] = kinds[e.kind] || { count: 0, amount: 0 };
    kinds[e.kind].count++;
    kinds[e.kind].amount += e.amount;
    const d = day(e.at);
    const today = daily.get(d) || { day: d, amount: 0, count: 0 };
    today.amount += e.amount;
    today.count++;
    daily.set(d, today);

    const p = players.get(e.userId) || { userId: e.userId, name: e.name, spent: 0, count: 0, first: e.at, last: e.at, byKind: {} };
    p.name = e.name;
    p.spent += e.amount;
    p.count++;
    p.last = Math.max(p.last, e.at);
    p.byKind[e.kind] = (p.byKind[e.kind] || 0) + e.amount;
    players.set(e.userId, p);
  }

  const list = [...players.values()].sort((a, b) => b.spent - a.spent);
  const now = Date.now();
  const since = (ms) => entries.filter((e) => e.status === 'paid' && e.at >= now - ms).reduce((s, e) => s + e.amount, 0);

  // the last 14 days, empty days included
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = day(now - i * 86400000);
    days.push(daily.get(d) || { day: d, amount: 0, count: 0 });
  }

  return {
    revenue,
    count,
    spenders: list.length,
    never: Math.max(playerCount - list.length, 0),
    average: list.length ? Math.round(revenue / list.length) : 0,
    last24h: since(86400000),
    last7d: since(7 * 86400000),
    last30d: since(30 * 86400000),
    unsure,
    unsureAmount,
    kinds,
    days,
    top: list.slice(0, 10),
    bottom: list.slice(-10).reverse(),
  };
}

export function spentBy(userId) {
  let spent = 0;
  let count = 0;
  for (const e of entries) {
    if (e.userId === userId && e.status === 'paid' && e.amount > 0) {
      spent += e.amount;
      count++;
    }
  }
  return { spent, count };
}
