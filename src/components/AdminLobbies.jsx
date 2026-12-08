import { useEffect, useState } from 'react';
import ConfirmButton from './ConfirmButton.jsx';
import { admin } from '../api.js';

export default function AdminLobbies({ onJoin }) {
  const [open, setOpen] = useState(''); // the lobby whose powers are showing
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [to, setTo] = useState('');
  const [lobbies, setLobbies] = useState(null);
  const [error, setError] = useState('');

  function load() {
    admin('GET', '/lobbies')
      .then((data) => {
        setLobbies(data.lobbies);
        setError('');
      })
      .catch((err) => setError(err.message));
  }

  // lobbies come and go, so the list refreshes by itself
  useEffect(() => {
    load();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, []);

  // one lobby power, the server logs it
  async function power(code, what, body) {
    setError('');
    try {
      await admin('POST', `/lobbies/${code}/${what}`, body);
    } catch (err) {
      setError(err.message);
    }
    load();
  }

  async function close(code) {
    try {
      await admin('POST', `/lobbies/${code}/close`);
      load();
    } catch (err) {
      setError(err.message);
      load();
    }
  }

  return (
    <div className="box">
      <h3 className="box-title">Open lobbies</h3>
      {error && <p className="error">{error}</p>}
      {lobbies && lobbies.length === 0 && <p className="fine">No lobbies right now.</p>}
      <ul className="admin-list">
        {(lobbies || []).map((l) => (
          <li key={l.id}>
            <div>
              <b>{l.name}</b> <small>{l.id} · {l.kind} · {l.status} · {l.isPrivate ? 'private' : 'public'}</small>
              <div className="fine">
                Host {l.host || '--'} · {l.members.filter((m) => m.role === 'player').length}/{l.max} players ·{' '}
                {l.members.map((m) => (m.bot ? 'CPU' : m.name)).join(', ')}
              </div>
            </div>
            <span className="admin-row">
              <button type="button" className="btn small ghost" onClick={() => onJoin(l.id, true)}>Watch</button>
              <button type="button" className="btn small ghost" title="Watch without showing in the member list" onClick={() => onJoin(l.id, true, true)}>Secret</button>
              <button type="button" className="btn small ghost" onClick={() => setOpen(open === l.id ? '' : l.id)}>Powers</button>
              {l.status === 'waiting' && <button type="button" className="btn small ghost" onClick={() => onJoin(l.id, false)}>Join</button>}
              <ConfirmButton ask="Close it?" onConfirm={() => close(l.id)}>
                Close
              </ConfirmButton>
            </span>
            {open === l.id && (
              <div className="lobby-powers">
                <div className="admin-row">
                  <input type="text" maxLength={24} placeholder="New name" value={name} onChange={(e) => setName(e.target.value)} />
                  <button type="button" className="btn small ghost" disabled={!name.trim()} onClick={() => power(l.id, 'rename', { name })}>Rename</button>
                  <button type="button" className="btn small ghost" disabled={l.status !== 'waiting'} onClick={() => power(l.id, 'start')}>Force start</button>
                </div>
                <div className="admin-row">
                  <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Player">
                    <option value="">Pick a player</option>
                    {l.members.filter((m) => !m.bot && !m.ghost).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                  <button type="button" className="btn small ghost" disabled={!target} onClick={() => power(l.id, 'host', { id: target })}>Make host</button>
                  <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Move to">
                    <option value="">Move to...</option>
                    {lobbies.filter((o) => o.id !== l.id).map((o) => <option key={o.id} value={o.id}>{o.name} ({o.id})</option>)}
                  </select>
                  <button type="button" className="btn small ghost" disabled={!target || !to} onClick={() => power(to, 'move', { id: target })}>Move player</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="fine">Joining skips the password and the entry fee. Secret watching keeps you out of the member list. Closing a lobby sends everyone back to the lobby list. Players who paid to get in are given a saved entry, so their next entry is free.</p>
    </div>
  );
}
