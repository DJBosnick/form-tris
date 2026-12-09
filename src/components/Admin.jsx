import { useEffect, useState } from 'react';
import Logo from './Logo.jsx';
import PlayerLink, { Badges } from './PlayerLink.jsx';
import AdminPlayers from './AdminPlayers.jsx';
import AdminLobbies from './AdminLobbies.jsx';
import AdminCustom from './AdminCustom.jsx';
import AdminShop from './AdminShop.jsx';
import AdminLogs from './AdminLogs.jsx';
import AdminFun from './AdminFun.jsx';
import { admin } from '../api.js';

const tabs = ['Overview', 'Players', 'Lobbies', 'Shop', 'Custom', 'Fun', 'Logs'];

// harmless and easy to clear, for when the site needs a little life
const presets = ['Free hugs at the leaderboard.', 'Remember to stretch your thumbs.', 'Maintenance soon. Please finish your round.', 'Sale in the shop, go spend those Digipogs.'];

function Overview() {
  const [stats, setStats] = useState(null);
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [style, setStyle] = useState('info');
  const [popup, setPopup] = useState(true);
  const [seconds, setSeconds] = useState(0);
  const [image, setImage] = useState(''); // base64 of a picture to send along
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [roundCost, setRoundCost] = useState('');
  const [multiplayerCost, setMultiplayerCost] = useState('');
  const [priceError, setPriceError] = useState('');
  const [priceMessage, setPriceMessage] = useState('');

  function load() {
    admin('GET', '/stats')
      .then((data) => {
        setStats(data);
        setRoundCost(String(data.prices.roundCost));
        setMultiplayerCost(String(data.prices.multiplayerCost));
      })
      .catch((err) => setError(err.message));
  }
  useEffect(load, []);

  async function savePrices(e) {
    e.preventDefault();
    setPriceError('');
    setPriceMessage('');
    try {
      await admin('PUT', '/prices', { roundCost: Number(roundCost), multiplayerCost: Number(multiplayerCost) });
      setPriceMessage('Prices saved.');
      load();
    } catch (err) {
      setPriceError(err.message);
    }
  }

  function pickImage(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setImage(String(reader.result).split(',')[1]);
    reader.readAsDataURL(file);
  }

  async function run(method, body) {
    setError('');
    setMessage('');
    try {
      await admin(method, '/announcement', body);
      setMessage(method === 'DELETE' ? 'Announcement cleared.' : 'Announcement is live.');
      if (method === 'POST') {
        setText('');
        setTitle('');
        setImage('');
      }
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  if (!stats) return error ? <p className="error">{error}</p> : <p className="loading">LOADING...</p>;

  return (
    <>
      <div className="box">
        <h3 className="box-title">Site</h3>
        <div className="cells">
          <div className="cell"><span className="cell-label">Registered players</span><span className="cell-value">{stats.site.players}</span></div>
          <div className="cell"><span className="cell-label">Rounds played</span><span className="cell-value">{stats.site.rounds}</span></div>
          <div className="cell"><span className="cell-label">Matches</span><span className="cell-value">{stats.site.matches}</span></div>
          <div className="cell"><span className="cell-label">Online now</span><span className="cell-value">{stats.online}</span></div>
          <div className="cell"><span className="cell-label">Open lobbies</span><span className="cell-value">{stats.lobbies}</span></div>
          <div className="cell"><span className="cell-label">Banned</span><span className="cell-value">{stats.site.banned}</span></div>
          <div className="cell"><span className="cell-label">Shop purchases</span><span className="cell-value">{stats.shop.purchases}</span></div>
          <div className="cell"><span className="cell-label">Digipogs spent, all time</span><span className="cell-value">{stats.money.revenue.toLocaleString()}</span></div>
          <div className="cell"><span className="cell-label">Digipogs spent, last 24h</span><span className="cell-value">{stats.money.last24h.toLocaleString()}</span></div>
          <div className="cell"><span className="cell-label">Gifts given</span><span className="cell-value">{stats.shop.gifts}</span></div>
          <div className="cell"><span className="cell-label">Payments to check</span><span className="cell-value">{stats.shop.unresolved}</span></div>
        </div>
      </div>

      <form className="box form" onSubmit={savePrices}>
        <h3 className="box-title">Game prices</h3>
        <p className="fine">What a player pays in Digipogs, before leaderboard discounts. Whole numbers, 1 to 100,000. The new price counts right away.</p>
        <div className="admin-row">
          <label>
            Solo round (Normal, 40L, Block Blast, Puyo Puyo, Sandtris)
            <input type="number" min={1} max={100000} value={roundCost} onChange={(e) => setRoundCost(e.target.value)} />
          </label>
          <label>
            Multiplayer entry
            <input type="number" min={1} max={100000} value={multiplayerCost} onChange={(e) => setMultiplayerCost(e.target.value)} />
          </label>
          <button type="submit" className="btn small">
            Save prices
          </button>
        </div>
        {priceMessage && <p className="fine">{priceMessage}</p>}
        {priceError && <p className="error">{priceError}</p>}
      </form>

      <div className="box form">
        <h3 className="box-title">Announcement</h3>
        {stats.announcement && <p className="fine">Live now: "{stats.announcement.title || stats.announcement.text}" (by {stats.announcement.by}). New logins see it too.</p>}
        <input type="text" maxLength={40} placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
        <input type="text" maxLength={300} placeholder="Message for everyone" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="chips">
          {presets.map((p) => (
            <button key={p} type="button" className="chip pick" onClick={() => setText(p)}>
              {p}
            </button>
          ))}
        </div>
        <div className="admin-row">
          <label>
            Color
            <select value={style} onChange={(e) => setStyle(e.target.value)}>
              <option value="info">Cyan</option>
              <option value="good">Green</option>
              <option value="warn">Yellow</option>
              <option value="alert">Red</option>
            </select>
          </label>
          <label>
            Closes after (seconds, 0 stays)
            <input type="number" min={0} max={600} value={seconds} onChange={(e) => setSeconds(e.target.value)} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={popup} onChange={(e) => setPopup(e.target.checked)} /> Pop up in the middle of the screen (otherwise a bar on top)
        </label>
        <div className="admin-row">
          <label className="btn small ghost file-btn">
            {image ? 'Change picture' : 'Add picture'}
            <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={pickImage} />
          </label>
          {image && <button type="button" className="btn small ghost" onClick={() => setImage('')}>Remove picture</button>}
        </div>
        <div className="admin-row">
          <button className="btn small" disabled={!text.trim() && !image} onClick={() => run('POST', { title, text, style, popup, seconds: Number(seconds), image })}>
            Send
          </button>
          {stats.announcement && (
            <button className="btn small ghost" onClick={() => run('DELETE')}>
              Clear
            </button>
          )}
        </div>
        {message && <p className="fine">{message}</p>}
        {error && <p className="error">{error}</p>}
      </div>

      <div className="box">
        <h3 className="box-title">Achievements, players who earned each</h3>
        <ul className="perks">
          {stats.achievements.map((a) => (
            <li key={a.id}>
              <span>
                {a.name} <small>({a.mode})</small>
              </span>
              <b>{a.earned}</b>
            </li>
          ))}
        </ul>
        <p className="fine">Give or take achievements from a player on the Players tab.</p>
      </div>
    </>
  );
}

export default function Admin({ user, onBack, onProfile, onJoin, overlay }) {
  const [tab, setTab] = useState('Overview');

  return (
    <div className={overlay ? 'menu admin overlay' : 'menu admin'}>
      <header className="topbar">
        <Logo small />
        <div className="user">
          <Badges ids={user.badges} />
          <PlayerLink id={user.id} name={user.name} onProfile={onProfile} className="username" />
          <button className="btn small ghost" onClick={onBack}>
            {overlay ? 'Close' : 'Back'}
          </button>
        </div>
      </header>

      <section className="admin-page">
        <h2 className="heading">Admin panel</h2>
        <div className="tabs">
          {tabs.map((t) => (
            <button key={t} type="button" className={t === tab ? 'tab on' : 'tab'} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>
        {tab === 'Overview' && <Overview />}
        {tab === 'Players' && <AdminPlayers onProfile={onProfile} />}
        {tab === 'Lobbies' && <AdminLobbies onJoin={onJoin} />}
        {tab === 'Shop' && <AdminShop />}
        {tab === 'Custom' && <AdminCustom />}
        {tab === 'Fun' && <AdminFun />}
        {tab === 'Logs' && <AdminLogs />}
      </section>
    </div>
  );
}
