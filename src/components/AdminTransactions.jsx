import { useEffect, useState } from 'react';
import ConfirmButton from './ConfirmButton.jsx';
import { admin } from '../api.js';

const STATUSES = ['paid', 'failed', 'unsure', 'pending', 'free'];
const EMPTY = { q: '', kind: '', status: '', from: '', to: '', min: '' };
// the status names the page shows, and the style each one borrows
const STYLE = { paid: 'done', failed: 'failed', unsure: 'unknown', pending: 'pending', free: 'free' };

function when(time) {
  return new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// every payment and free grant, with filters, pages and a spreadsheet download
export default function AdminTransactions({ player, onClearPlayer }) {
  const [filters, setFilters] = useState(EMPTY);
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  function params() {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
    if (player) p.set('userId', player);
    return p;
  }

  function load() {
    const p = params();
    p.set('page', String(page));
    admin('GET', `/ledger?${p}`)
      .then(setData)
      .catch((err) => setError(err.message));
  }

  // a short pause after typing, so every key doesn't ask the server
  useEffect(() => {
    const id = setTimeout(load, 250);
    return () => clearTimeout(id);
  }, [filters, page, player]);

  function set(name, value) {
    setPage(1);
    setFilters({ ...filters, [name]: value });
  }

  async function resolve(id, action) {
    setError('');
    try {
      await admin('POST', `/transactions/${id}/resolve`, { action });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="box">
      <h3 className="box-title">Transactions</h3>
      <div className="filters">
        <input type="text" placeholder="Search player, id, item or note" value={filters.q} onChange={(e) => set('q', e.target.value)} />
        <select value={filters.kind} onChange={(e) => set('kind', e.target.value)} aria-label="Type">
          <option value="">All types</option>
          {data && Object.entries(data.kinds).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select value={filters.status} onChange={(e) => set('status', e.target.value)} aria-label="Status">
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <label>From <input type="date" value={filters.from} onChange={(e) => set('from', e.target.value)} /></label>
        <label>To <input type="date" value={filters.to} onChange={(e) => set('to', e.target.value)} /></label>
        <input type="number" min={0} placeholder="Min DP" value={filters.min} onChange={(e) => set('min', e.target.value)} />
        <button type="button" className="btn small ghost" onClick={() => { setFilters(EMPTY); setPage(1); onClearPlayer(); }}>Reset</button>
        <a className="btn small" href={`/api/admin/ledger.csv?${params()}`}>Download CSV</a>
      </div>
      {player && <p className="fine">Showing only player {player}.</p>}
      {error && <p className="error">{error}</p>}
      <p className="fine">
        "unsure" means Formbar never confirmed the payment. Check the player's Digipogs on Formbar, then give the item if they were charged or dismiss it if not.
      </p>

      {!data ? (
        <p className="loading">LOADING...</p>
      ) : (
        <>
          <p className="fine">
            {data.total.toLocaleString()} entries · {data.paidTotal.toLocaleString()} DP paid in this view
          </p>
          <ul className="admin-list log">
            {data.items.map((t) => (
              <li key={t.id}>
                <div>
                  <span className={`status ${STYLE[t.status] || ''}`}>{t.status}</span> <b>{t.name || `Player ${t.userId}`}</b> · {data.kinds[t.kind] || t.kind}
                  {t.item ? ` · ${t.item}` : ''}
                  {t.amount > 0 ? ` · ${t.amount.toLocaleString()} DP` : ''}
                  <div className="fine">
                    {when(t.at)} · player {t.userId}
                    {t.note ? ` · ${t.note}` : ''}
                  </div>
                </div>
                {t.status === 'unsure' && (t.kind === 'shop' || t.kind === 'entry') && (
                  <span className="admin-row">
                    <ConfirmButton ask="Give item?" onConfirm={() => resolve(t.ref, 'grant')}>Give item</ConfirmButton>
                    <ConfirmButton ask="Dismiss?" onConfirm={() => resolve(t.ref, 'dismiss')}>Dismiss</ConfirmButton>
                  </span>
                )}
                {t.status === 'unsure' && t.kind === 'custom' && <span className="fine">Settle it in the Custom tab</span>}
              </li>
            ))}
            {data.items.length === 0 && <li className="fine">Nothing matches.</li>}
          </ul>
          <div className="admin-row pager">
            <button type="button" className="btn small ghost" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>Newer</button>
            <span className="fine">Page {data.page} of {data.pages}</span>
            <button type="button" className="btn small ghost" disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)}>Older</button>
          </div>
        </>
      )}
    </div>
  );
}
