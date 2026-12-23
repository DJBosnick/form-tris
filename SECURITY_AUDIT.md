# Form-Tris! security and game-logic audit

Audited commit: `d3ace3e` (branch `main`), 23 December 2026.
Scope: everything in `server/`, the shared game code in `src/game/` that the server imports, the client's network and rendering code, and the dependency tree.

This report only documents the problems and their fixes. No application code was changed.

## How the findings were checked

Findings marked **Reproduced** were run against this code on a local server, with a small fake Formbar standing in for login and Digipog transfers. Nothing touched the real Formbar or any real account. Findings marked **Code review** follow directly from the source but were not run.

Severity is about this app as it is deployed: a school game where players spend real Digipogs.

| Level | Meaning |
|---|---|
| High | Any logged-in player can do it alone, and it costs other players money, takes the site down, or breaks the thing the money pays for |
| Medium | Needs a condition (a second site, a borrowed session, a specific mode) or the damage is limited |
| Low | Small leak, hardening gap or design weakness |

## Summary

| # | Finding | Severity | Status |
|---|---|---|---|
| H1 | Solo scores are whatever the browser says: forged leaderboard places, the 25% discount and achievements | High | Reproduced |
| H2 | Multiplayer results are whatever the browser says: instant rush wins, garbage floods, never dying | High | Reproduced |
| H3 | Any player can upload a body of any size and run the server out of memory | High | Reproduced |
| H4 | Free "quote" requests make the server hash passwords and freeze for everyone | High | Reproduced |
| M1 | Admin actions with no body can be triggered from another website (CSRF) | Medium, High on a shared school domain | Reproduced |
| M2 | Unlimited PIN guesses through the payment routes | Medium | Reproduced |
| M3 | A host can take a player's entry fee by kicking them before the match | Medium | Reproduced |
| M4 | Sandtris Battle boards over 2 KB disconnect honest players mid-match | Medium | Reproduced |
| M5 | A restart forgets paid rounds, lobbies and logins | Medium | Code review |
| M6 | A ban only covers multiplayer, and a removed score can be sent again | Medium | Reproduced |
| M7 | Known vulnerabilities in `ws` and `vite` | Medium | `npm audit` |
| L1 | A hidden ("ghost") admin can be detected, and anyone's online status can be probed | Low | Reproduced |
| L2 | A multiplayer socket stays open after logout or login expiry | Low | Code review |
| L3 | No security headers | Low | Code review |
| L4 | Login has no `state` check, and tokens travel in URLs | Low | Code review |
| L5 | The CSV export's formula protection misses some cases | Low | Code review |
| L6 | Custom rank colors accept arrays, and images have no size or dimension limit | Low | Code review |
| L7 | `server/probe.js` is leftover debug code that sends tokens around | Low | Code review |
| L8 | Any score on an empty board gives the top discount | Low | Code review |
| L9 | No request rate limiting, and large CPU lobbies are cheap | Low | Code review |

---

## High

### H1. Solo scores are trusted from the browser

**Where:** `server/rounds.js` — `checkResult` (line 81), `checkBlast`, `checkPuyo`, `checkSand`, `finishRound` (line 176).

**What is wrong:** the game runs in the browser and `POST /api/scores` accepts the final numbers. The server only checks that they are not impossible, and the limits are far above what a person can do. The README says this "isn't airtight", but the result is tied to money: the top 3 on any solo board pay 25%, 15% or 10% less for every round and every multiplayer entry (`server/leaderboard.js`, `getDiscount`).

**How the exploit works:**

1. Pay for one round normally: `POST /api/rounds` with your own PIN.
2. Wait about 13 seconds. Do not play.
3. Send a made-up result:

```json
POST /api/scores
{ "roundId": "<from step 1>", "won": true, "time": 10000, "lines": 40,
  "score": 0, "level": 5, "tspins": 0, "tetrises": 10, "perfects": 20, "combo": 39, "b2bs": 10 }
```

The only sprint limits are `time >= 10000` (line 106) and `time <= how long the round has been open`. The world record for 40 lines is around 13 seconds, so 10.000 is first place forever.

**Result in the test:** rank 1 on the sprint board, nine achievements and a new rank from one request, and the player's price dropped from 30 to 23 for solo rounds and multiplayer. A second forged request took first place on the Normal board and five more achievements. The other modes are the same: Normal allows `(lines * 2000 + 3000) * level` points at 4 lines per second, and Sandtris allows about 10^14 points if the round is left open for a few hours.

**Fix:**

- Proper fix: make the server the judge. `src/game/engine.js`, `puyo.js` and `sand.js` already run on the server for the CPU players. Give each round a server-made seed in `startRound`, have the browser record its inputs with frame times, send that log with the score, and replay it on the server with the same engine. Save only the score the replay produces.
- Until then, make the limits realistic and stop a forged score from paying out automatically:

```js
// rounds.js
const MIN_SPRINT_MS = 25000;            // far faster than any player on this site
// in checkResult, sprint win:
if (r.lines / (r.time / 1000) > 2.2) return 'too fast';
// normal: lines per second 4 -> 1.5, and cap the round length
if (r.time > 3 * 60 * 60 * 1000) return 'round is too long';
```

- Hold any score that would enter the top 3 for an admin to approve before it is shown or earns a discount.
- Do not award achievements from a result that was held.

### H2. Multiplayer results are trusted from the browser

**Where:** `server/match.js`, `matchMessage` — `lines` (line 401), `attack` (line 409), `dead` (line 428).

**What is wrong:** in a match the server believes three things from each browser: how many lines it cleared (rush), how much garbage it sends, and when it has lost. Incoming garbage is only a message to the browser (`deliver`), so a changed client can ignore it.

**How the exploits work:** open the socket with a normal login cookie and send messages by hand.

- Rush: after the countdown, send `{"type":"lines","lines":1}`, then 2, 3 and so on, ten per second. The limit is 12 lines per second plus 4 (line 405), about five times faster than the best players.
- Standard, Battle Royale, Puyo, Sand: send `{"type":"attack","lines":10}` twice a second. The budget is 6 lines per second plus 12.
- Any mode: never send `dead`. Send a clean `board` every 30 seconds so the 40 second idle check never fires. Sudden-death garbage never lands because the client ignores it.

**Result in the test:** a 40-line rush was "won" 4.1 seconds after the countdown with no pieces placed. In a standard match the victim was sent 40 lines of garbage in 6 seconds, twice the height of the board. Every other player in that lobby paid an entry fee for a match they could not win, and the wins and KOs count toward the win and KO leaderboards and their achievements.

**Fix:**

- Proper fix: same as H1. The server already simulates full games for bots. Send inputs, not results, and let the server run each human's game on the shared engine. Lines, attacks and top-outs then come from the server.
- Until then, tighten what is accepted and cross-check it:

```js
// match.js
// rush: nobody sustains more than ~2.5 lines a second
if (total > Math.max(0, (now - match.startAt) / 1000) * 2.5 + 4) return;
// attack budget for tetris boards
attackPerSecond: 2, attackExtra: 8,
```

- Track the garbage the server delivered to each player. If the boards they send never show it within a few seconds, eliminate them.
- Reject a `board` whose block count jumps in a way one piece or one garbage delivery cannot explain.
- After sudden death has delivered more rows than fit on a board, eliminate anyone still alive.

### H3. Any player can run the server out of memory

**Where:** `server/index.js` lines 29 to 34 and 53: `express.json({ limit: Infinity })` on `POST /api/shop/custom` for every logged-in player.

**What is wrong:** the whole body is read into memory and parsed before anything is checked, including the PIN. The comment says only logged-in players can do it, but every student has a login.

**How the exploit works:**

```bash
python3 -c "print('{\"kind\":\"picture\",\"pin\":\"1\",\"requestId\":\"aaaaaaaa\",\"image\":\"' + 'A'*400000000 + '\"}')" \
  | curl -s -X POST https://SITE/api/shop/custom -H 'Content-Type: application/json' -H 'Cookie: connect.sid=<own cookie>' --data-binary @-
```

No payment is needed. The request is rejected only after it has been read.

**Result in the test:** one 150 MB request took the server from 122 MB to 628 MB of memory. `ecosystem.config.cjs` restarts the process at 500 MB, and a restart is expensive here (see M5): every login, lobby, running match and paid-but-unfinished round is lost. A few larger or parallel requests crash it without PM2's help.

**Fix:**

```js
// index.js
const bigJson = express.json({ limit: '8mb' });   // a 5 MB picture is ~6.7 MB as base64
```

```js
// images.js, in readImage
if (base64.length > 7_000_000) return null;
```

Keep a larger limit only for the two admin routes if admins really need it. Better still, take uploads as `multipart/form-data` streamed to disk with a size cap, not base64 inside JSON.

### H4. Free quote requests freeze the server

**Where:** `server/lobbies.js` — `hashPassword` (line 51) called from `readSettings` (line 74), which runs in `checkCreate` (line 122) and `updateSettings`. Reached from `POST /api/multiplayer/enter` in `server/entry.js` and from the `settings` socket message.

**What is wrong:** `crypto.scryptSync` blocks the one thread the whole server runs on. It is called every time lobby settings with a password are read, including the price quote, which costs nothing and has no limit.

**How the exploit works:** send many of these at once, with no `confirm` and no PIN:

```json
POST /api/multiplayer/enter
{ "action": "create", "settings": { "isPrivate": true, "password": "x" } }
```

A host can do the same over the socket with `{"type":"settings","isPrivate":true,"password":"x"}`, which the socket limiter allows 40 times a second.

**Result in the test:** with one client sending 40 quote requests at a time, another player's `/api/me` went from 2 ms to between 1 and 12 seconds. Matches run on a 50 ms timer on the same thread, so every running match stalls too.

**Fix:**

- Do not hash while only checking. Validate the password's type and length in `readSettings`, and hash once in `createLobby` / `updateSettings` when the change is really applied.
- Use the async `crypto.scrypt` so a hash never blocks other players.
- In `updateSettings`, skip the hash when the password did not change, and allow one settings change per second per lobby.
- A lobby password is short-lived and guessing is already limited to 6 tries a minute, so a lighter setting is reasonable: `crypto.scrypt(password, salt, 32, { N: 4096 }, cb)`.

---

## Medium

### M1. Admin actions can be triggered from another website

**Where:** `server/index.js` line 50 (the only protection is the cookie's `sameSite: 'lax'`), and the admin routes in `server/admin.js` that need no body.

**What is wrong:** there is no CSRF token and no `Origin` check on HTTP routes (the socket has one, `originAllowed` in `server/socket.js`). `SameSite=Lax` stops other *sites*, but a different subdomain of the same parent domain counts as the same site. The example config points at `formbeta.yorktechapps.com`; if Form-Tris and other student-made apps are all hosted under `yorktechapps.com`, any of those apps can send requests that carry an admin's Form-Tris cookie. I could not confirm where the site is hosted, which is why this is Medium and not High.

The body cannot be JSON in such a request, so routes that read a JSON body are safe. These need none:

| Route | What an attacker gets |
|---|---|
| `POST /api/admin/players/:id/entry` (line 224) | free multiplayer entries for themselves, repeatable |
| `POST /api/admin/custom/:id/approve` (line 455) | their own custom picture or rank goes live with no review |
| `POST /api/admin/players/:id/unban` (line 156) | their ban is lifted |
| `POST /api/admin/lobbies/:code/close`, `/start`, `POST /api/admin/players/:id/kick`, `POST /api/admin/custom/:id/reject` | disruption |
| `POST /api/logout` (line 271) | logs any player out |

**How the exploit works:** a page on a sibling subdomain, opened by an admin who is logged in to Form-Tris:

```html
<form method="POST" action="https://FORMTRIS/api/admin/players/500/entry"></form>
<script>document.forms[0].submit()</script>
```

**Result in the test:** requests sent with an admin cookie, `Content-Type: text/plain` and a foreign `Origin` header returned 200. The attacker's saved entries went from 0 to 1, and a pending custom rank titled "Owner" was approved.

**Fix:** refuse state-changing requests that do not come from the site itself, before any route:

```js
// index.js, right after app.use(sessionMiddleware)
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  const site = req.headers['sec-fetch-site'];
  const sameOrigin = origin ? origin === config.appUrl : site === 'same-origin';
  if (!sameOrigin) return res.status(403).json({ error: 'bad origin' });
  next();
});
```

Also require `Content-Type: application/json` on every POST, PUT and DELETE under `/api`, and name the cookie with the `__Host-` prefix so a sibling subdomain cannot set or overwrite it.

### M2. Unlimited PIN guesses

**Where:** `server/formbar.js`, `charge` (line 101), reached from `/api/rounds`, `/api/shop/buy`, `/api/shop/custom` and `/api/multiplayer/enter`.

**What is wrong:** every PIN sent is passed to Formbar, and a wrong one comes back as a clear "Invalid PIN". There is no limit on wrong tries. The per-player `busy` lock only makes the guesses go one at a time.

**How the exploit works:** someone using a session that is not theirs (an unlocked school computer, a shared device) loops `POST /api/rounds` with PINs `0000` to `9999`. The first success costs the victim one round and tells the attacker the PIN, which then works for any transfer on Formbar itself.

**Result in the test:** 40 wrong PINs in a row were all sent on, with no slowdown or lockout. Formbar may have its own limit, but this app should not depend on it.

**Fix:** count clear declines per user in `charge` and lock payments for a while:

```js
const declines = new Map(); // userId -> times of recent declines
// at the start of charge():
const recent = (declines.get(userId) || []).filter((t) => Date.now() - t < 15 * 60 * 1000);
if (recent.length >= 5) return { ok: false, unsure: false, message: 'too many failed payments, wait 15 minutes' };
// after a clear "no" from formbar:
declines.set(userId, [...recent, Date.now()]);
// after a success:
declines.delete(userId);
```

### M3. A host can take a player's fee by kicking them

**Where:** `server/lobbies.js`, `kick` (line 370) and `leaveLobby` (line 227).

**What is wrong:** a player pays to join, and the fee is only "used" when a match ends. If the host kicks them first, the fee is gone. An admin closing the lobby gives a saved entry back (`closeLobby`), a host kick does not.

**How the exploit works:** create a public lobby (one fee), wait for players to pay and join, kick each one, repeat. Changing the lobby type or making it private after people paid is a milder version of the same thing.

**Result in the test:** the victim paid 30, was kicked before any match, and had 0 saved entries afterwards.

**Fix:** in `kick`, give the entry back the same way `closeLobby` does:

```js
if (target.paid && !target.noCredit && Number(target.id) !== config.ownerId) addCredit(target.id);
```

Consider the same for a player who is dropped by a lost connection while the lobby is still waiting, and lock the lobby type once a second paying player has joined.

### M4. Sandtris Battle boards over 2 KB disconnect honest players

**Where:** `server/socket.js` line 118 (`maxPayload: 2048`) against `isSandBoardString` in `src/game/sand.js`, which allows 30,000 characters.

**What is wrong:** a sand board is run-length encoded, and a messy board is longer than 2,048 bytes. The socket library closes a connection that sends a larger message, and a closed connection is a forfeit (`leaveLobby` → `playerLeft`).

**Result in the test:** simulating the CPU player's sand games, 61 of 1,053 boards were over the limit, the largest 2,635 bytes. A 2.6 KB `board` message closed the socket with code 1009. A real player in a long Sandtris Battle will lose a paid match this way without doing anything wrong.

**Fix:**

```js
const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 });
```

The existing per-connection message limiter still applies. Lower the cap in `isSandBoardString` to match what a real board can reach.

### M5. A restart forgets paid rounds, lobbies and logins

**Where:** `server/index.js` (`session.MemoryStore`), `server/rounds.js` (`openRounds`), `server/lobbies.js` (`lobbies`).

**What is wrong:** all of these live only in memory. After any restart (a deploy, a crash, PM2's 500 MB limit, or H3 used on purpose) every player is logged out, a round that was paid for can no longer post its score ("there is no open round for this score"), and players who paid a lobby entry lose it. Nothing is refunded. The same in-memory stores mean the app cannot run as more than one process.

**Fix:**

- Write `openRounds` to `data/` the way the ledger is written, and load it on start.
- On start, give a saved entry to every member who was `paid` in a lobby that was open (persist that small list when it changes).
- Use a file or SQLite session store.
- Fix H3 and H4 so restarts are rare.

### M6. A ban only covers multiplayer

**Where:** `checkBan` in `server/lobbies.js` is the only place a ban is read. `server/rounds.js` and `server/shop.js` never look at it.

**What is wrong:** a player banned for cheating can keep buying solo rounds and posting scores. When an admin removes a forged score, the player sends it again.

**Result in the test:** right after "ban forever" and "remove score", the banned player started a new paid sprint round, still at the discounted price of 23.

**Fix:** add a separate leaderboard ban, or a ban scope (`multiplayer`, `leaderboards`, `everything`), and check it in `startRound` and before `addScore`. A leaderboard-banned player can still play, but nothing is recorded and no discount applies.

### M7. Known vulnerabilities in dependencies

`npm audit` on the committed `package-lock.json` reports:

| Package | Installed | Advisory | Notes |
|---|---|---|---|
| `ws` | 8.22.0 | GHSA-37g9-w4hg-h9qr, high: memory exhaustion through automatic pong replies | Used in production for every multiplayer socket |
| `vite` | 8.3.5 | GHSA-p4f5-76q4-ffq7, critical: remote code execution on a network-exposed dev server | Development only. Matters if `npm run dev` is ever run with `--host` or on a shared network |

I have not verified either advisory beyond what `npm audit` reports.

**Fix:**

```bash
npm audit fix
```

Never expose the Vite dev server to the school network; production should only ever run `npm start`.

---

## Low

### L1. A hidden admin can be detected

**Where:** `server/invites.js` lines 46 and 47, and `server/lobbies.js` line 243.

A ghost admin is left out of the member list, but inviting that admin's id answers "Admin is already in your lobby" (reproduced). The same route answers "X is offline right now" for any id, so anyone's online status can be checked. From the code, if the host leaves and the ghost is the first person left, the ghost becomes host and their id is sent to everyone as `hostId`.

**Fix:** treat a ghost as not present in `sendInvite` (answer as if they were simply invited or offline), and skip ghosts when choosing the new host in `leaveLobby`.

### L2. A socket stays open after logout or expiry

**Where:** `server/socket.js`, `connect` (line 92). The session is checked once, when the socket opens.

Logging out, or the Formbar login expiring, does not close the socket, so that browser can keep sending lobby and match messages.

**Fix:** on `POST /api/logout`, close `clients.get(user.id)`. In the 30 second ping loop, close any client whose `tokenExp` has passed.

### L3. No security headers

The server sends no `Content-Security-Policy`, `X-Frame-Options` / `frame-ancestors`, `Strict-Transport-Security` or `Referrer-Policy`, and it sends `X-Powered-By: Express`. React escapes everything it renders and I found no `dangerouslySetInnerHTML` or similar, so there is no injection today; this is a second layer. Without `frame-ancestors`, the admin panel can be put in a frame by a page on a sibling subdomain.

**Fix:** add `helmet` with a policy that fits the app: `default-src 'self'; img-src 'self' data: blob:; connect-src 'self' wss:; frame-ancestors 'none'`. Call `app.disable('x-powered-by')`.

### L4. Login has no `state` check, and tokens travel in URLs

**Where:** `server/index.js` lines 60 to 88, `server/formbar.js` `oauthUrl` (line 90).

`/login/callback` accepts any valid Formbar token, so a link can log a victim in to the attacker's account. The harm is small because payments need the attacker's PIN. The login token arrives in the query string and the refresh token is sent in the redirect URL, so both can end up in browser history and proxy logs. That part is how Formbar's flow works.

**Fix:** put a random `state` in the session at `/login`, add it to `redirectURL`, and compare it in the callback. Set `Referrer-Policy: no-referrer`, and make sure the reverse proxy does not log query strings for `/login/callback`.

### L5. CSV formula protection is incomplete

**Where:** `server/ledger.js` `csvCell` (line 141) and the copy in `server/admin.js` (line 432).

Cells starting with `=`, `+`, `-` or `@` get a quote in front, but a cell starting with a tab, a carriage return or spaces followed by `=` does not, and `\r` does not trigger quoting. Player names come from Formbar and custom item titles come from players, and both end up in the file an admin opens in a spreadsheet.

**Fix:** use one shared function and widen the tests:

```js
const safe = /^[\s]*[=+\-@\t\r]/.test(text) ? `'${text}` : text;
return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
```

### L6. Custom submissions: array colors and unlimited images

**Where:** `server/custom.js` lines 99 to 111, `server/images.js`.

`hexColor.test(body.bg)` turns its input into a string first, so `["#ff0000"]` passes and the array is what gets saved and sent to every browser. It is harmless at the moment but it is not the type the rest of the code expects. Images are checked by their first bytes only and have no limit on file size or pixel dimensions, so an approved picture can be very large or a decompression bomb that slows every browser that shows it. `X-Content-Type-Options: nosniff` already stops a disguised file from running as a page.

**Fix:** check `typeof body.bg === 'string'` before the regex. In `readImage`, cap the byte size (H3) and read the width and height from the header, rejecting anything over about 1024 by 1024. Re-encoding uploads with an image library would remove hidden content completely.

### L7. Leftover debug code

`server/probe.js` is not imported anywhere. If it were called, it would send a login token and refresh token to several paths in several headers, including as a cookie. Its own comment says to delete it.

**Fix:** delete the file.

### L8. Any score on an empty board gives the top discount

**Where:** `server/leaderboard.js`, `getDiscount`.

The best place on any of five boards counts. On a board with fewer than three players, finishing one round with any score above zero gives 25% off everything, and across the five boards fifteen players can hold a discount. This is a design choice, noted because it makes H1 pay off even with a modest fake score.

**Fix:** require a minimum number of players on a board, or a minimum score, before its places give a discount.

### L9. No request rate limiting

No HTTP route has a rate limit. `/api/profiles` and `/api/leaderboards` sort every profile on each call, and the payment routes can be called as fast as Formbar answers. Separately, a host can fill a Battle Royale lobby with 98 level 9 CPU players for one entry fee, and up to 100 lobbies can exist; those matches count for nothing but still run on the server's one thread.

**Fix:** add a small per-session and per-IP limiter (for example `express-rate-limit`: 10 requests a second for reads, 1 a second for payment routes). Cap CPU players per lobby (for example 15) and the total across all lobbies.

---

## What is already done well

These were checked and are in good shape:

- The player's identity always comes from the server-side session, never from the request. Login tokens are verified with Formbar before they are trusted.
- A new session id is issued at login. Cookies are `httpOnly`, and `secure` in production.
- Every price is worked out on the server, with an "expected price" check so nobody is charged a price they were not shown.
- Payments are written to the ledger before the charge, are idempotent per request id, and are locked per player so a double click cannot charge twice.
- Admin rights come only from the Formbar user id in `server/config.js`, checked on every admin route.
- The multiplayer socket checks the `Origin` header, limits message size and rate, and only one connection per player is live.
- Lobby passwords are hashed and compared in constant time, and code or password guessing is limited to 6 tries a minute.
- Uploaded files get server-chosen names, are served with `nosniff`, and pending submissions are only visible to their owner and admins.
- No user-supplied text is rendered as HTML anywhere in the client.

## Suggested order of work

1. H3 and H4: two small changes that stop any student from taking the site down.
2. M1: one middleware.
3. M7: `npm audit fix`.
4. M3, M4, M2: a few lines each, and they stop players losing Digipogs.
5. H1 and H2 interim limits, plus admin approval for top 3 scores.
6. M5, M6 and the Low items.
7. Server-side replay for solo and multiplayer, which is the real fix for H1 and H2.
