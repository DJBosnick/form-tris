import crypto from 'node:crypto';
import { config } from './config.js';

// formbar RC rate limits callers by account, and asks for an X-Anonymous-Client-Id (32 hex) when it can't tell who is calling,
// for example with a bad token or key. it answers 428 and hands out an id in the response, so we retry once with that id
const ANON_HEADER = 'X-Anonymous-Client-Id';
const ANON_RE = /^[a-f0-9]{32}$/;
const cleanAnonId = (v) => (ANON_RE.test(String(v || '').trim()) ? String(v).trim() : null);
let anonymousClientId = cleanAnonId(process.env.FORMBAR_ANONYMOUS_CLIENT_ID) || crypto.randomBytes(16).toString('hex');

async function formbarFetch(url, options = {}) {
  const send = (id) => fetch(url, { ...options, headers: { ...(options.headers || {}), [ANON_HEADER]: id } });
  let res = await send(anonymousClientId);
  const given = cleanAnonId(res.headers.get(ANON_HEADER));
  if (given) anonymousClientId = given;
  // 428 is sent before the request is handled, so repeating a payment here can't charge twice
  if (res.status === 428 && given) res = await send(given);
  return res;
}

// the token formbar sends back after login is a jwt. on RC we no longer trust it just because it decodes:
// the server asks the formbar API who it belongs to (GET /api/v1/user/me with the token as Bearer, never as the api header)
// the jwt is still decoded afterwards, only for the expiry and the refresh token, which /user/me doesn't return
function decodePayload(loginToken) {
  try {
    return JSON.parse(Buffer.from(loginToken.split('.')[1], 'base64url').toString()) || {};
  } catch {
    return {};
  }
}

async function fetchMe(loginToken) {
  const url = config.formbarApiUrl + config.apiPrefix + '/user/me';
  try {
    const res = await formbarFetch(url, {
      headers: { Authorization: `Bearer ${loginToken}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.success !== true || !body.data || body.data.id == null) {
      console.log('formbar rejected the login token:', res.status, url);
      return null;
    }
    return body.data;
  } catch (err) {
    console.log('could not verify the login token with formbar:', url, err.message);
    return null;
  }
}

// async now, returns null when formbar doesn't accept the token
export async function readLoginToken(loginToken) {
  const me = await fetchMe(loginToken);
  if (!me) return null;

  // the name shown in the game is the formbar name, never the id
  const name = me.displayName || me.username;
  if (!name) return null;

  const payload = decodePayload(loginToken);
  const digipogs = payload.digipogs; // same as before: only known if formbar put it in the token

  return {
    user: { id: Number(me.id), name: String(name) },
    balance: Number.isFinite(digipogs) ? digipogs : null,
    refreshToken: payload.refreshToken || null,
    exp: payload.exp ? Number(payload.exp) : null, // seconds
  };
}

// formbar has no documented balance lookup. if the login token carries the balance we remember it and take off what we charge,
// otherwise it stays unknown and formbar itself refuses a payment the player can't afford
const balances = new Map();

export function rememberBalance(userId, balance) {
  if (balance == null) balances.delete(userId);
  else balances.set(userId, balance);
}

export function getBalance(userId) {
  return balances.has(userId) ? balances.get(userId) : null;
}

export function isExpired(exp) {
  return exp != null && Date.now() >= exp * 1000;
}

// where to send the player to log in, or to quietly renew an expired login using their refresh token
// (formbar's /oauth accepts ?refreshToken= and sends back a fresh login token)
export function oauthUrl(refreshToken) {
  const url = new URL('/oauth', config.formbarClientUrl);
  if (refreshToken) url.searchParams.set('refreshToken', refreshToken);
  url.searchParams.set('redirectURL', `${config.appUrl}/login/callback`);
  return url.toString();
}

// digipog transfers are a POST to /api/v1/digipogs/transfer. on RC it must be authenticated: we send the server's own
// API key in the api header and formbar still checks the sender's pin. (the player's login token is not used here,
// formbar skips the pin check for those)
// unsure is true when we can't tell if formbar took the money (no answer, or an error it didn't explain)
export async function charge(userId, amount, pin, reason = 'Form-Tris! round') {
  const url = config.formbarApiUrl + config.apiPrefix + '/digipogs/transfer';

  let res;
  let body = {};
  try {
    res = await formbarFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', api: config.apiKey },
      body: JSON.stringify({
        from: { id: Number(userId), type: 'user' },
        to: { id: Number(config.poolId), type: 'pool' }, // the destination is a pool, not a user
        amount: Number(amount),
        pin: String(pin), // RC pins are 4-6 digit strings and can start with 0
        reason,
      }),
      signal: AbortSignal.timeout(15000),
    });
    body = await res.json().catch(() => ({}));
  } catch (err) {
    console.log('formbar transfer request failed:', url, err.message);
    return { ok: false, unsure: true, message: 'could not reach Formbar, please try again' };
  }

  // formbar answers { success: true, data } when it worked, and { success: false, error: { message } } (400, 401...) when it didn't
  const ok = res.ok && body.success === true;
  if (!ok) console.log('formbar transfer failed:', res.status, url, JSON.stringify(body).slice(0, 300));

  // only a clear "no" from formbar means nothing was taken
  const unsure = !ok && !(res.status < 500 && body.success === false);
  if (ok && balances.has(userId)) balances.set(userId, Math.max(0, balances.get(userId) - Number(amount)));
  const message = (body.error && body.error.message) || body.message || (typeof body.error === 'string' ? body.error : null);
  return { ok, unsure, message: message || 'the payment was declined' };
}
