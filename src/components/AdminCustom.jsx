import { useEffect, useState } from 'react';
import { admin } from '../api.js';

function when(time) {
  return new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// the queue of paid custom pictures and ranks. approving makes it live, rejecting never refunds
export default function AdminCustom() {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [reasons, setReasons] = useState({});

  function load() {
    admin('GET', '/custom')
      .then(setList)
      .catch((err) => setError(err.message));
  }
  useEffect(load, []);

  async function act(id, action) {
    setError('');
    try {
      await admin('POST', `/custom/${id}/${action}`, { reason: reasons[id] });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  if (!list) return error ? <p className="error">{error}</p> : <p className="loading">LOADING...</p>;

  const art = (item) => {
    const style = { background: item.bg, color: item.color, borderColor: item.border || item.bg };
    if (item.kind === 'picture') return <img className="avatar" src={`/api/custom/${item.id}/image`} width={64} height={64} alt="" />;
    return (
      <span className="badge cosmetic big" style={style}>
        {item.hasImage ? <img className="rank-image" src={`/api/custom/${item.id}/image`} alt="" /> : item.title}
      </span>
    );
  };

  return (
    <>
      <div className="box">
        <h3 className="box-title">Waiting for review</h3>
        {error && <p className="error">{error}</p>}
        <p className="fine">The fee is never refunded. "unsure" means Formbar never confirmed the payment, check it before approving.</p>
        {list.open.length === 0 && <p className="fine">Nothing is waiting.</p>}
        <ul className="admin-list custom-queue">
          {list.open.map((item) => (
            <li key={item.id}>
              {art(item)}
              <div>
                <b>{item.player}</b> · {item.kind} · {item.title}
                <div className="fine">
                  {when(item.at)} {item.status === 'unsure' && <span className="status unknown">unsure</span>}
                  {item.text ? ` · "${item.text}"` : ''}
                </div>
              </div>
              <span className="admin-row">
                <input type="text" maxLength={200} placeholder="Reason (shown to the player)" value={reasons[item.id] || ''} onChange={(e) => setReasons({ ...reasons, [item.id]: e.target.value })} />
                <button type="button" className="btn small" onClick={() => act(item.id, 'approve')}>Approve</button>
                <button type="button" className="btn small ghost" onClick={() => act(item.id, 'reject')}>Reject</button>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className="box">
        <h3 className="box-title">Recently reviewed</h3>
        <ul className="admin-list log">
          {list.done.map((item) => (
            <li key={item.id}>
              <div>
                <span className={`status ${item.status === 'approved' ? 'done' : 'failed'}`}>{item.status}</span> <b>{item.player}</b> · {item.kind} · {item.title}
                <div className="fine">{when(item.at)}{item.reviewedBy ? ` · ${item.reviewedBy}` : ''}{item.reason ? ` · ${item.reason}` : ''}</div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
