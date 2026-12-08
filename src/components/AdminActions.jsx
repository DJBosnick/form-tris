import { useEffect, useState } from 'react';
import { admin } from '../api.js';

const EMPTY = { q: '', admin: '', action: '', from: '', to: '' };

function when(time) {
  return new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// what the admins did, with filters, pages and a spreadsheet download
export default function AdminActions() {
  const [filters, setFilters] = useState(EMPTY);
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  function params() {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
    return p;
  }

  useEffect(() => {
    const id = setTimeout(() => {
      const p = params();
      p.set('page', String(page));
      admin('GET', `/actions?${p}`)
        .then(setData)
        .catch((err) => setError(err.message));
    }, 250);
    return () => clearTimeout(id);
  }, [filters, page]);

  function set(name, value) {
    setPage(1);
    setFilters({ ...filters, [name]: value });
  }

  return (
    <div className="box">
      <h3 className="box-title">Admin actions</h3>
      <div className="filters">
        <input type="text" placeholder="Search admin, player or details" value={filters.q} onChange={(e) => set('q', e.target.value)} />
        <select value={filters.admin} onChange={(e) => set('admin', e.target.value)} aria-label="Admin">
          <option value="">All admins</option>
          {data && data.admins.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <select value={filters.action} onChange={(e) => set('action', e.target.value)} aria-label="Action">
          <option value="">All actions</option>
          {data && data.actions.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <label>From <input type="date" value={filters.from} onChange={(e) => set('from', e.target.value)} /></label>
        <label>To <input type="date" value={filters.to} onChange={(e) => set('to', e.target.value)} /></label>
        <button type="button" className="btn small ghost" onClick={() => { setFilters(EMPTY); setPage(1); }}>Reset</button>
        <a className="btn small" href={`/api/admin/actions.csv?${params()}`}>Download CSV</a>
      </div>
      {error && <p className="error">{error}</p>}
      {!data ? (
        <p className="loading">LOADING...</p>
      ) : (
        <>
          <p className="fine">{data.total.toLocaleString()} actions</p>
          <ul className="admin-list log">
            {data.items.map((a, i) => (
              <li key={`${a.at}-${i}`}>
                <div>
                  <b>{a.admin}</b> · {a.action}
                  {a.target ? ` · ${a.targetName ? `${a.targetName} (${a.target})` : a.target}` : ''}
                  {a.detail ? ` · ${a.detail}` : ''}
                  <div className="fine">{when(a.at)}</div>
                </div>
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
