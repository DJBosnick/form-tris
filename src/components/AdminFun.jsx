import { useEffect, useState } from 'react';
import { admin } from '../api.js';

// small things for the admins to enjoy
export default function AdminFun() {
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const [picked, setPicked] = useState([]); // { id, name }
  const [everyone, setEveryone] = useState(false);
  const [seconds, setSeconds] = useState(6);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // a short pause after typing, so every key doesn't ask the server
  useEffect(() => {
    if (!q.trim()) return setFound([]);
    const id = setTimeout(() => {
      admin('GET', `/players?q=${encodeURIComponent(q.trim())}`)
        .then((data) => setFound(data.profiles.slice(0, 8)))
        .catch((err) => setError(err.message));
    }, 250);
    return () => clearTimeout(id);
  }, [q]);

  function pick(p) {
    if (!picked.some((x) => x.id === p.id)) setPicked([...picked, { id: p.id, name: p.name }]);
    setQ('');
  }

  async function send() {
    setError('');
    setMessage('');
    try {
      const data = await admin('POST', '/baldi', { ids: picked.map((p) => p.id), everyone, seconds: Number(seconds) });
      setMessage(`Sent to ${data.sent} player${data.sent === 1 ? '' : 's'}.`);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="box form">
      <h3 className="box-title">Baldi</h3>
      <p className="fine">Fades a picture onto the screens of the players you pick, up to 93% see through and then away again. It never blocks clicks or keys, so nobody's game is interrupted. Only players who are online get it.</p>
      <label className="check">
        <input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} /> Everyone online
      </label>
      {!everyone && (
        <>
          <input type="text" placeholder="Search a player to add" value={q} onChange={(e) => setQ(e.target.value)} />
          {found.length > 0 && (
            <div className="chips">
              {found.map((p) => (
                <button key={p.id} type="button" className="chip pick" onClick={() => pick(p)}>
                  {p.name}
                </button>
              ))}
            </div>
          )}
          <div className="chips">
            {picked.map((p) => (
              <button key={p.id} type="button" className="chip pick" title="Take off" onClick={() => setPicked(picked.filter((x) => x.id !== p.id))}>
                {p.name} x
              </button>
            ))}
            {picked.length === 0 && <span className="fine">Nobody picked yet.</span>}
          </div>
        </>
      )}
      <div className="admin-row">
        <label>
          Seconds
          <input type="number" min={2} max={30} value={seconds} onChange={(e) => setSeconds(e.target.value)} />
        </label>
        <button type="button" className="btn small" disabled={!everyone && picked.length === 0} onClick={send}>
          Send Baldi
        </button>
      </div>
      {message && <p className="fine">{message}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
