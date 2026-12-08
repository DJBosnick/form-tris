import { useState } from 'react';
import AdminSpending from './AdminSpending.jsx';
import AdminTransactions from './AdminTransactions.jsx';
import AdminActions from './AdminActions.jsx';

const views = ['Spending', 'Transactions', 'Admin actions'];

// the three logs: who spent what, every payment and free grant, and what the admins did
export default function AdminLogs() {
  const [view, setView] = useState('Spending');
  const [player, setPlayer] = useState(''); // a player id, when someone clicked History in the spending list

  function history(id) {
    setPlayer(String(id));
    setView('Transactions');
  }

  return (
    <>
      <div className="tabs">
        {views.map((v) => (
          <button key={v} type="button" className={v === view ? 'tab on' : 'tab'} onClick={() => setView(v)}>
            {v}
          </button>
        ))}
      </div>
      {view === 'Spending' && <AdminSpending onHistory={history} />}
      {view === 'Transactions' && <AdminTransactions player={player} onClearPlayer={() => setPlayer('')} />}
      {view === 'Admin actions' && <AdminActions />}
    </>
  );
}
