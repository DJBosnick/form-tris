import { useEffect, useState } from 'react';
import { admin } from '../api.js';

function when(time) {
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function Spenders({ title, list, onHistory, empty }) {
  return (
    <div className="box">
      <h3 className="box-title">{title}</h3>
      <ol className="admin-list spenders">
        {list.map((p, i) => (
          <li key={p.userId}>
            <b className="spender-rank">{i + 1}</b>
            <div>
              <b>{p.name || `Player ${p.userId}`}</b> · {p.spent.toLocaleString()} DP
              <div className="fine">
                {p.count} payment{p.count === 1 ? '' : 's'} · last {when(p.last)}
              </div>
            </div>
            <button type="button" className="btn small ghost" onClick={() => onHistory(p.userId)}>
              History
            </button>
          </li>
        ))}
        {list.length === 0 && <li className="fine">{empty}</li>}
      </ol>
    </div>
  );
}

export default function AdminSpending({ onHistory }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    admin('GET', '/spending')
      .then(setData)
      .catch((err) => setError(err.message));
  }, []);

  if (!data) return error ? <p className="error">{error}</p> : <p className="loading">LOADING...</p>;

  const biggest = Math.max(...data.days.map((d) => d.amount), 1);
  const kinds = Object.entries(data.kinds).sort((a, b) => b[1].amount - a[1].amount);

  return (
    <>
      <div className="box">
        <h3 className="box-title">Money</h3>
        <div className="cells">
          <div className="cell"><span className="cell-label">Spent, all time</span><span className="cell-value">{data.revenue.toLocaleString()}</span></div>
          <div className="cell"><span className="cell-label">Last 24 hours</span><span className="cell-value">{data.last24h.toLocaleString()}</span></div>
          <div className="cell"><span className="cell-label">Last 7 days</span><span className="cell-value">{data.last7d.toLocaleString()}</span></div>
          <div className="cell"><span className="cell-label">Last 30 days</span><span className="cell-value">{data.last30d.toLocaleString()}</span></div>
          <div className="cell"><span className="cell-label">Payments</span><span className="cell-value">{data.count.toLocaleString()}</span></div>
          <div className="cell"><span className="cell-label">Players who paid</span><span className="cell-value">{data.spenders}</span></div>
          <div className="cell"><span className="cell-label">Never paid</span><span className="cell-value">{data.never}</span></div>
          <div className="cell"><span className="cell-label">Average per payer</span><span className="cell-value">{data.average.toLocaleString()}</span></div>
          <div className="cell"><span className="cell-label">Not confirmed</span><span className="cell-value">{data.unsure}</span></div>
        </div>
        <p className="fine">Only payments Formbar confirmed are counted. Payments it never answered ("not confirmed") are on the Transactions tab.</p>
      </div>

      <div className="box">
        <h3 className="box-title">Last 14 days</h3>
        <div className="spend-days">
          {data.days.map((d) => (
            <div key={d.day} className="spend-day" title={`${d.day}: ${d.amount.toLocaleString()} DP in ${d.count} payments`}>
              <span className="spend-bar" style={{ height: `${(d.amount / biggest) * 100}%` }} />
              <small>{d.day.slice(8)}</small>
            </div>
          ))}
        </div>
      </div>

      <div className="box">
        <h3 className="box-title">What it was spent on</h3>
        <ul className="perks">
          {kinds.map(([kind, k]) => (
            <li key={kind}>
              <span>
                {data.kindNames[kind] || kind} <small>({k.count})</small>
              </span>
              <b>{k.amount.toLocaleString()} DP</b>
            </li>
          ))}
          {kinds.length === 0 && <li className="fine">No payments yet.</li>}
        </ul>
      </div>

      <Spenders title="Top spenders" list={data.top} onHistory={onHistory} empty="Nobody has paid yet." />
      <Spenders title="Lowest spenders" list={data.bottom} onHistory={onHistory} empty="Nobody has paid yet." />
    </>
  );
}
