import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { config } from './config.js';
import { isExpired } from './formbar.js';
import { readImage } from './images.js';
import { clients, sendMany } from './hub.js';
import * as ledger from './ledger.js';
import { removeScore } from './leaderboard.js';
import { adminLobbies, adminJoin, adminStart, adminRename, adminHost, adminMove, closeLobby, removeFromLobby } from './lobbies.js';
import { ACHIEVEMENTS } from '../src/game/achievements.js';
import { PICTURES, DEFAULT_PICTURE } from '../src/game/pictures.js';
import {
  adminProfile, profileName, searchProfiles, banOf, setBan, setPicture, setAchievement, siteStats, achievementCounts,
} from './profiles.js';
import { pendingList, approve, reject } from './custom.js';
import { gift, takeBack, adminShop, setItem, setSale, shopStats, transactions, resolveEntry, addCredit, creditsOf, MAX_PRICE } from './shop.js';

const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data');
const file = path.join(dataDir, 'admin.json');
export const avatarDir = path.join(dataDir, 'avatars');

const MAX_LOG = 10000;

// the action log, the announcement everybody sees, and the game prices an admin has set (null means the ones in config.js)
let state = { log: [], announcement: null, prices: null };

try {
  state = { ...state, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
} catch (err) {
  if (err.code !== 'ENOENT') {
    console.error('could not read data/admin.json, fix or delete it:', err.message);
    process.exit(1);
  }
}

// prices saved from the admin panel win over config.js
if (state.prices) {
  config.roundCost = state.prices.roundCost;
  config.multiplayerCost = state.prices.multiplayerCost;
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

function logAction(admin, action, target, detail) {
  const targetName = /^\d{1,10}$/.test(target || '') ? profileName(Number(target)) || '' : '';
  state.log.push({ at: Date.now(), adminId: admin.id, admin: admin.name, action, target: target || '', targetName, detail: detail || '' });
  if (state.log.length > MAX_LOG) state.log = state.log.slice(-MAX_LOG);
  save();
}

export function getAnnouncement() {
  return state.announcement;
}

// admin rights come from the verified formbar user id in config.js and nothing else, never from a title the player shows
function requireAdmin(req, res, next) {
  const { user, tokenExp } = req.session;
  if (!user || isExpired(tokenExp)) return res.status(401).json({ error: 'not logged in' });
  if (!config.adminIds.includes(user.id)) return res.status(403).json({ error: 'admins only' });
  next();
}

function targetId(req) {
  if (!/^\d{1,10}$/.test(req.params.id)) throw fail(404, 'no such player');
  const id = Number(req.params.id);
  if (!adminProfile(id)) throw fail(404, 'no such player');
  return id;
}

// admins can't be banned, kicked or have their scores removed, not even by each other
function notAdmin(id) {
  if (config.adminIds.includes(id)) throw fail(403, 'you can not do that to an admin');
}

function cleanText(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);
}

// ---- uploaded pictures

function saveUpload(userId, base64) {
  const image = readImage(base64);
  if (!image) throw fail(400, 'pictures have to be png, jpg, gif or webp');

  const name = `${userId}-${Date.now()}.${image.ext}`;
  fs.mkdirSync(avatarDir, { recursive: true });
  fs.writeFileSync(path.join(avatarDir, name), image.data);
  return `upload:${name}`;
}

// ---- the routes

export const adminRouter = Router();
adminRouter.use(requireAdmin);
adminRouter.use((req, res, next) => {
  req.body = req.body || {};
  next();
});

adminRouter.get('/stats', (req, res) => {
  res.json({
    site: siteStats(),
    shop: shopStats(),
    money: ledger.spending(siteStats().players),
    online: clients.size,
    lobbies: adminLobbies().length,
    achievements: ACHIEVEMENTS.map((a) => ({ id: a.id, name: a.name, mode: [].concat(a.mode).join(', '), earned: achievementCounts()[a.id] || 0 })),
    announcement: state.announcement,
    prices: { roundCost: config.roundCost, multiplayerCost: config.multiplayerCost },
  });
});

adminRouter.get('/players', (req, res) => {
  const found = searchProfiles(req.query.q, Number(req.query.offset));
  found.profiles = found.profiles.map((p) => ({ ...p, banned: !!banOf(p.id) }));
  res.json(found);
});

adminRouter.get('/players/:id', (req, res) => {
  const id = targetId(req);
  const profile = adminProfile(id);
  profile.purchases = transactions(3000).filter((e) => e.userId === id).slice(0, 20);
  profile.entries = creditsOf(id);
  profile.spending = ledger.spentBy(id);
  res.json(profile);
});

// ---- moderation

adminRouter.post('/players/:id/ban', (req, res) => {
  const id = targetId(req);
  notAdmin(id);
  const hours = req.body.hours;
  if (!Number.isInteger(hours) || hours < 0 || hours > 24 * 365) throw fail(400, 'hours is 0 (forever) to 8760');
  const reason = cleanText(req.body.reason, 80);

  const ban = { until: hours === 0 ? null : Date.now() + hours * 3600 * 1000, reason, by: req.session.user.name, at: Date.now() };
  setBan(id, ban);
  removeFromLobby(id, 'You were banned from multiplayer.');
  logAction(req.session.user, 'ban', String(id), `${hours === 0 ? 'forever' : `${hours}h`}${reason ? `: ${reason}` : ''}`);
  res.json({ ban });
});

adminRouter.post('/players/:id/unban', (req, res) => {
  const id = targetId(req);
  setBan(id, null);
  logAction(req.session.user, 'unban', String(id));
  res.json({ ban: null });
});

adminRouter.post('/players/:id/kick', (req, res) => {
  const id = targetId(req);
  notAdmin(id);
  const kicked = removeFromLobby(id, 'An admin removed you from the lobby.');
  logAction(req.session.user, 'kick', String(id), kicked ? '' : 'was not in a lobby');
  res.json({ kicked });
});

adminRouter.post('/players/:id/scores/remove', (req, res) => {
  const id = targetId(req);
  notAdmin(id);
  const mode = req.body.mode;
  if (!['normal', 'sprint', 'blast', 'puyo', 'sand'].includes(mode)) throw fail(400, 'bad mode');
  const removed = removeScore(id, mode);
  logAction(req.session.user, 'remove score', String(id), `${mode}${removed ? '' : ' (had none)'}`);
  res.json({ removed });
});

// ---- profile pictures, anyone's and anything. it stays until an admin takes it off, the player's own choice is kept underneath

adminRouter.post('/players/:id/picture', (req, res) => {
  const id = targetId(req);
  const { picture, upload, reset } = req.body;

  let value;
  if (reset === true) {
    value = DEFAULT_PICTURE;
  } else if (typeof upload === 'string') {
    value = saveUpload(id, upload);
  } else if (typeof picture === 'string' && Object.hasOwn(PICTURES, picture)) {
    value = picture;
  } else {
    throw fail(400, 'pick a picture or upload one');
  }

  setPicture(id, value);
  logAction(req.session.user, reset === true ? 'reset picture' : 'set picture', String(id), value);
  res.json({ picture: value });
});

// ---- items and achievements

adminRouter.post('/players/:id/items', (req, res) => {
  const id = targetId(req);
  const target = { id, name: adminProfile(id).name };
  const { item, give } = req.body;
  const changed = give === false ? takeBack(req.session.user, target, item) : gift(req.session.user, target, item);
  if (changed) logAction(req.session.user, give === false ? 'take item' : 'give item', String(id), item);
  res.json({ changed });
});

adminRouter.post('/players/:id/achievements', (req, res) => {
  const id = targetId(req);
  const { id: achievement, give } = req.body;
  if (typeof give !== 'boolean') throw fail(400, 'bad request');
  const changed = setAchievement(id, achievement, give);
  if (changed) logAction(req.session.user, give ? 'give achievement' : 'take achievement', String(id), achievement);
  res.json({ changed });
});

// a saved entry makes someone's next multiplayer entry free. for putting right a payment problem
adminRouter.post('/players/:id/entry', (req, res) => {
  const id = targetId(req);
  addCredit(id);
  ledger.add({ userId: id, name: profileName(id) || '', kind: 'saved-entry', item: 'multiplayer-entry', amount: 0, status: 'free', note: `given by ${req.session.user.name}` });
  logAction(req.session.user, 'give saved entry', String(id));
  res.json({ ok: true });
});

// ---- lobbies

adminRouter.get('/lobbies', (req, res) => {
  res.json({ lobbies: adminLobbies() });
});

adminRouter.post('/lobbies/:code/close', (req, res) => {
  const code = String(req.params.code).toUpperCase();
  const closed = closeLobby(code);
  if (!closed) throw fail(404, 'that lobby is already gone');
  logAction(req.session.user, 'close lobby', code);
  res.json({ closed });
});

// the admin steps into any lobby. they have to be connected to multiplayer, since the lobby is shown over the socket
adminRouter.post('/lobbies/:code/join', (req, res) => {
  const code = String(req.params.code).toUpperCase();
  if (!clients.has(req.session.user.id)) throw fail(400, 'you are not connected to multiplayer, try again in a moment');
  let spectate;
  try {
    spectate = adminJoin(req.session.user, code, req.body.spectate === true, req.body.ghost === true);
  } catch (err) {
    throw fail(400, err.message);
  }
  logAction(req.session.user, 'join lobby', code, req.body.ghost === true ? 'in secret' : spectate ? 'as spectator' : 'as player');
  res.json({ joined: true, spectate });
});

// lobby powers. the lobby code is in the url, the lobby code errors come back as plain messages
function lobbyPower(name, run, detail) {
  adminRouter.post(`/lobbies/:code/${name}`, (req, res) => {
    const code = String(req.params.code).toUpperCase();
    try {
      run(code, req.body || {});
    } catch (err) {
      throw fail(400, err.message);
    }
    logAction(req.session.user, `lobby ${name}`, '', `${code}${detail ? ` ${detail(req.body || {})}` : ''}`);
    res.json({ ok: true });
  });
}
lobbyPower('start', (code) => adminStart(code));
lobbyPower('rename', (code, body) => adminRename(code, body.name), (body) => `to ${cleanText(body.name, 24)}`);
lobbyPower('host', (code, body) => adminHost(code, body.id), (body) => `to player ${Number(body.id)}`);
lobbyPower('move', (code, body) => adminMove(body.id, code), (body) => `player ${Number(body.id)} moved in`);

// ---- the shop

adminRouter.get('/shop', (req, res) => {
  res.json(adminShop());
});

adminRouter.put('/shop/items/:id', (req, res) => {
  const { price, text, enabled } = req.body;
  const item = setItem(req.params.id, { price, text, enabled });
  logAction(req.session.user, 'edit item', req.params.id, JSON.stringify({ price, text, enabled }));
  res.json({ item });
});

adminRouter.put('/shop/sale', (req, res) => {
  const sale = setSale(req.body.percent, req.body.label);
  logAction(req.session.user, 'set sale', '', `${sale.percent}%${sale.label ? ` ${sale.label}` : ''}`);
  res.json({ sale });
});

// ---- game prices, the solo round fee and the multiplayer entry fee. leaderboard discounts still come off these

adminRouter.put('/prices', (req, res) => {
  const { roundCost, multiplayerCost } = req.body;
  for (const price of [roundCost, multiplayerCost]) {
    if (!Number.isInteger(price) || price < 1 || price > MAX_PRICE) throw fail(400, `prices are whole Digipogs, 1 to ${MAX_PRICE}`);
  }

  config.roundCost = roundCost;
  config.multiplayerCost = multiplayerCost;
  state.prices = { roundCost, multiplayerCost };
  logAction(req.session.user, 'set prices', '', `rounds ${roundCost}, multiplayer ${multiplayerCost}`); // this also saves state
  res.json({ prices: state.prices });
});

// ---- announcements, they pop up on every screen at once and stay until cleared. new logins get the live one from /api/announcement

const NOTE_STYLES = ['info', 'good', 'warn', 'alert'];
const MAX_NOTE_IMAGE = 10 * 1024 * 1024;

// an image sent with an announcement, kept next to the other uploads
function saveNoteImage(base64) {
  const image = readImage(base64);
  if (!image) throw fail(400, 'pictures have to be png, jpg, gif or webp');
  if (image.data.length > MAX_NOTE_IMAGE) throw fail(400, 'announcement pictures can be up to 10 MB');
  const name = `note-${Date.now()}.${image.ext}`;
  fs.mkdirSync(avatarDir, { recursive: true });
  fs.writeFileSync(path.join(avatarDir, name), image.data);
  return `/avatars/${name}`;
}

function dropNoteImage() {
  const old = state.announcement && state.announcement.image;
  if (old) fs.rmSync(path.join(avatarDir, path.basename(old)), { force: true });
}

adminRouter.post('/announcement', (req, res) => {
  const text = cleanText(req.body.text, 300);
  const title = cleanText(req.body.title, 40);
  if (!text && !req.body.image) throw fail(400, 'write something or add a picture');
  const style = NOTE_STYLES.includes(req.body.style) ? req.body.style : 'info';
  const seconds = Math.min(Math.max(Math.floor(Number(req.body.seconds)) || 0, 0), 600); // 0 stays until closed
  const image = req.body.image ? saveNoteImage(req.body.image) : '';

  dropNoteImage();
  state.announcement = { id: Date.now(), title, text, style, popup: req.body.popup !== false, seconds, image, by: req.session.user.name };
  logAction(req.session.user, 'announce', '', `${title ? `${title}: ` : ''}${text}${image ? ' (with picture)' : ''}`);
  sendMany([...clients.keys()], { type: 'announce', announcement: state.announcement });
  res.json({ announcement: state.announcement });
});

adminRouter.delete('/announcement', (req, res) => {
  dropNoteImage();
  state.announcement = null;
  logAction(req.session.user, 'clear announcement');
  sendMany([...clients.keys()], { type: 'announce', announcement: null });
  res.json({ announcement: null });
});

// the Baldi button: a picture fades onto the chosen players' screens and away again. the client never lets it block play
adminRouter.post('/baldi', (req, res) => {
  const seconds = Math.min(Math.max(Number(req.body.seconds) || 6, 2), 30);
  const ids = req.body.everyone === true ? [...clients.keys()] : (Array.isArray(req.body.ids) ? req.body.ids : []).map(Number);
  const hit = ids.filter((id) => clients.has(id));
  if (hit.length === 0) throw fail(400, 'nobody you picked is online right now');
  sendMany(hit, { type: 'baldi', seconds });
  const names = hit.slice(0, 5).map((id) => profileName(id) || id).join(', ');
  logAction(req.session.user, 'baldi', '', req.body.everyone === true ? `everyone online (${hit.length})` : `${names}${hit.length > 5 ? ` and ${hit.length - 5} more` : ''}`);
  res.json({ sent: hit.length });
});

// ---- logs

// the ledger: every payment and free grant. filters come from the query string and are all optional
function dayStart(value, end) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return 0;
  const time = new Date(`${value}T00:00:00`).getTime();
  return Number.isNaN(time) ? 0 : end ? time + 86399999 : time;
}

function ledgerFilter(query) {
  return {
    kind: String(query.kind || ''),
    status: String(query.status || ''),
    q: String(query.q || '').slice(0, 60),
    userId: /^\d{1,10}$/.test(String(query.userId || '')) ? String(query.userId) : '',
    from: dayStart(query.from, false),
    to: dayStart(query.to, true),
    min: Number(query.min) > 0 ? Number(query.min) : 0,
  };
}

adminRouter.get('/ledger', (req, res) => {
  res.json({ ...ledger.query(ledgerFilter(req.query), Number(req.query.page) || 1), kinds: ledger.KINDS });
});

adminRouter.get('/ledger.csv', (req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="form-tris-transactions.csv"');
  res.send(ledger.toCsv(ledgerFilter(req.query)));
});

adminRouter.get('/spending', (req, res) => {
  res.json({ ...ledger.spending(siteStats().players), kindNames: ledger.KINDS });
});

// the admin action log, with filters and pages
function actionList(query) {
  const q = String(query.q || '').toLowerCase().slice(0, 60);
  const who = String(query.admin || '');
  const what = String(query.action || '');
  const from = dayStart(query.from, false);
  const to = dayStart(query.to, true);
  return state.log
    .filter((a) => (!who || a.admin === who) && (!what || a.action === what) && (!from || a.at >= from) && (!to || a.at <= to))
    .filter((a) => !q || `${a.admin} ${a.action} ${a.target} ${a.targetName || ''} ${a.detail}`.toLowerCase().includes(q))
    .reverse();
}

adminRouter.get('/actions', (req, res) => {
  const list = actionList(req.query);
  const size = 50;
  const pages = Math.max(Math.ceil(list.length / size), 1);
  const page = Math.min(Math.max(Number(req.query.page) || 1, 1), pages);
  res.json({
    items: list.slice((page - 1) * size, page * size),
    total: list.length,
    page,
    pages,
    admins: [...new Set(state.log.map((a) => a.admin))],
    actions: [...new Set(state.log.map((a) => a.action))].sort(),
  });
});

adminRouter.get('/actions.csv', (req, res) => {
  const cell = (v) => {
    const text = /^[=+@-]/.test(String(v ?? '')) ? `'${v}` : String(v ?? '');
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows = [['time', 'admin', 'action', 'player id', 'player', 'detail']];
  for (const a of actionList(req.query)) rows.push([new Date(a.at).toISOString(), a.admin, a.action, a.target, a.targetName || '', a.detail]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="form-tris-admin-actions.csv"');
  res.send(rows.map((r) => r.map(cell).join(',')).join('\n'));
});

adminRouter.post('/transactions/:id/resolve', (req, res) => {
  const entry = resolveEntry(req.params.id, req.body.action, req.session.user);
  logAction(req.session.user, `${req.body.action} payment`, String(entry.userId), entry.item);
  res.json({ entry });
});

// ---- custom pictures and ranks players paid for, nothing goes live until it is approved here

adminRouter.get('/custom', (req, res) => {
  res.json(pendingList());
});

adminRouter.post('/custom/:id/approve', (req, res) => {
  const key = approve(req.params.id, req.session.user);
  logAction(req.session.user, 'approved custom', req.params.id, key);
  res.json({ ok: true });
});

adminRouter.post('/custom/:id/reject', (req, res) => {
  reject(req.params.id, req.session.user, req.body.reason);
  logAction(req.session.user, 'rejected custom', req.params.id, cleanText(req.body.reason, 100));
  res.json({ ok: true });
});
