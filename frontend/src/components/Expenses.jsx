import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Sidebar from './Sidebar';
import { API_BASE_URL } from '../config/api';
import './css/Reports.css';

// The user's own calendar date (not UTC), so late-evening entries land on the right day.
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const monthStart = () => `${today().slice(0, 8)}01`;
// What an entry can be. Only an expense lowers the profit; the others are money
// changing place, so the cash box stays right.
const TYPES = [
    { id: 'expense', label: 'Expense', hint: 'Rent, pay, bills, small things', icon: 'receipt_long' },
    { id: 'stock', label: 'Parts for stock', hint: 'Only if not paid on the stock page', icon: 'inventory_2' },
    { id: 'to_bank', label: 'Cash to the bank', hint: 'Taken out of the cash box', icon: 'account_balance' },
    { id: 'cash_in', label: 'Cash added', hint: 'Put into the cash box', icon: 'add_card' },
];
const MOVES = ['Parts for stock', 'Cash moved to the bank', 'Cash added to the box'];
const OWN = '__own__';
const blank = (garageId) => ({ entry_type: 'expense', reference: '', expense_date: today(), category: '', amount: '', payment_method: '', vendor: '', description: '', garage_id: garageId || '' });

// Expenses log: what the garage spends besides parts (rent, wages, bills...).
// Feeds net profit on the Reports page.
export default function Expenses() {
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [filters, setFilters] = useState({ from: monthStart(), to: today(), garage: 'all', category: '' });
    const [data, setData] = useState(null);
    const [form, setForm] = useState(null); // null | { ...fields, expense_id? }
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [confirmDelete, setConfirmDelete] = useState(null);
    const [params, setParams] = useSearchParams();
    const opened = useRef(false);

    const load = useCallback(async () => {
        setError('');
        try {
            const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
            const res = await fetch(`${API_BASE_URL}/expenses?${qs}`);
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || 'The expenses could not be loaded.');
            setData(json);
        } catch (e) { setError(e.message); }
    }, [filters]);
    useEffect(() => { load(); }, [load]);

    const money = (v) => Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 });
    const setField = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.value }));
    const setFilter = (e) => setFilters((f) => ({ ...f, [e.target.name]: e.target.value }));

    const save = async (e) => {
        e.preventDefault(); setSaving(true); setError(''); setNotice('');
        try {
            const editing = Boolean(form.expense_id);
            const res = await fetch(`${API_BASE_URL}/expenses${editing ? `/${form.expense_id}` : ''}`, {
                method: editing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...form, amount: Number(form.amount) }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || 'The expense could not be saved.');
            setNotice(editing ? 'Entry updated.' : `${money(form.amount)} recorded: ${form.entry_type === 'expense' ? form.category : TYPES.find((x) => x.id === form.entry_type).label}.`);
            setForm(null); await load();
        } catch (err) { setError(err.message); } finally { setSaving(false); }
    };

    const remove = async (row) => {
        setSaving(true); setError(''); setNotice('');
        try {
            const res = await fetch(`${API_BASE_URL}/expenses/${row.expense_id}`, { method: 'DELETE' });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || 'The expense could not be deleted.');
            setNotice('Entry deleted.'); setConfirmDelete(null); await load();
        } catch (err) { setError(err.message); } finally { setSaving(false); }
    };

    const owner = data?.can_choose_garage;
    const openGarages = (data?.garages || []).filter((g) => !g.deleted);
    const defaultGarage = owner ? (openGarages.find((g) => String(g.garage_id) === String(filters.garage)) || openGarages[0])?.garage_id || '' : '';

    // "Record" on the reports page opens the form straight away.
    useEffect(() => {
        if (!data || opened.current || !params.get('new')) return;
        opened.current = true;
        setForm(blank(defaultGarage)); setParams({}, { replace: true });
    }, [data, params, setParams, defaultGarage]);

    const type = form?.entry_type || 'expense';
    const boxOnly = type === 'to_bank' || type === 'cash_in';
    const typing = Boolean(form && (form.own || (form.category && data && !data.categories.includes(form.category))));
    const total = MOVES.includes(filters.category) ? (data?.expenses || []).reduce((s, r) => s + Number(r.amount), 0) : data?.total;

    return <div className="reports-layout">
        <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        <div className="reports-main">
            <header className="reports-header">
                <div className="header-left"><div><span className="rpt-kicker">Insights</span><h1>Expenses</h1></div></div>
                <div className="header-right">
                    <Link className="rpt-btn" aria-label="Reports" to="/reports"><span className="material-symbols-outlined">monitoring</span><span>Reports</span></Link>
                    <button type="button" className="rpt-btn primary" onClick={() => { setError(''); setForm(blank(defaultGarage)); }}><span className="material-symbols-outlined">add</span>Record</button>
                </div>
            </header>
            <main className="reports-content">
                <p className="exp-intro">Write down every time money goes out and what it was for. Parts you mark as paid in Inventory or on a job are written here for you.</p>
                {error && <div className="rpt-alert" role="alert">{error}</div>}
                {notice && <div className="exp-notice" role="status">{notice}</div>}

                {form && <form className="exp-form" onSubmit={save}>
                    <h2>{form.expense_id ? 'Edit entry' : 'What happened?'}</h2>
                    <div className="exp-types" role="radiogroup" aria-label="What happened?">{TYPES.map((x) => <button key={x.id} type="button" role="radio" aria-checked={type === x.id} className={type === x.id ? 'on' : ''}
                        onClick={() => setForm((f) => ({ ...f, entry_type: x.id, category: x.id === 'expense' && !MOVES.includes(f.category) ? f.category : '', own: false }))}><span className="material-symbols-outlined">{x.icon}</span><b>{x.label}</b><small>{x.hint}</small></button>)}</div>
                    <div className="exp-grid">
                        {owner && <label>Garage *<select name="garage_id" value={form.garage_id} onChange={setField} required>
                            <option value="" disabled>Choose a garage</option>
                            {data.garages.filter((g) => !g.deleted || (form.expense_id && String(g.garage_id) === String(form.garage_id))).map((g) => <option key={g.garage_id} value={g.garage_id}>{g.name}</option>)}</select></label>}
                        <label>Date *<input type="date" name="expense_date" value={form.expense_date} max={today()} onChange={setField} required /></label>
                        {type === 'expense' && <label>What for *<select value={typing ? OWN : form.category} onChange={(e) => setForm((f) => (e.target.value === OWN ? { ...f, own: true, category: '' } : { ...f, own: false, category: e.target.value }))} required>
                            <option value="" disabled>Choose a type</option>
                            <option value={OWN}>+ Type your own</option>
                            {(data?.categories || []).map((c) => <option key={c}>{c}</option>)}</select></label>}
                        {type === 'expense' && typing && <label>Your own type *<input name="category" value={form.category} onChange={(e) => setForm((f) => ({ ...f, own: true, category: e.target.value }))} maxLength={40} placeholder="e.g. Staff flat electricity" required autoFocus /></label>}
                        <label>Amount *<input type="number" name="amount" min="0.001" step="0.001" inputMode="decimal" value={form.amount} onChange={setField} required /></label>
                        {!boxOnly && <label>Paid with *<select name="payment_method" value={form.payment_method || ''} onChange={setField} required>
                            <option value="" disabled>Choose how it was paid</option>
                            {(data?.payment_methods || []).map((m) => <option key={m} value={m}>{m === 'Cash' ? 'Cash (from the box)' : m}</option>)}</select></label>}
                        {!boxOnly && <label>Paid to<input name="vendor" value={form.vendor || ''} onChange={setField} maxLength={150} placeholder="Person or shop" /></label>}
                        {!boxOnly && <label>Receipt number<input name="reference" value={form.reference || ''} onChange={setField} maxLength={60} /></label>}
                        <label className="wide">Note<input name="description" value={form.description || ''} onChange={setField} maxLength={300} placeholder="e.g. December rent" /></label>
                    </div>
                    <div className="exp-actions">
                        <button type="button" className="rpt-btn" onClick={() => setForm(null)} disabled={saving}>Cancel</button>
                        <button className="rpt-btn primary" disabled={saving}>{saving ? 'Saving…' : form.expense_id ? 'Save changes' : 'Save'}</button>
                    </div>
                </form>}

                <div className="rpt-controls">
                    <label className="exp-filter">From<input type="date" name="from" value={filters.from} onChange={setFilter} /></label>
                    <label className="exp-filter">To<input type="date" name="to" value={filters.to} onChange={setFilter} /></label>
                    <label className="exp-filter">What for<select name="category" value={filters.category} onChange={setFilter}>
                        <option value="">All</option>{[...(data?.categories || []), ...MOVES].map((c) => <option key={c}>{c}</option>)}</select></label>
                    {owner && <label className="exp-filter">Garage<select name="garage" value={filters.garage} onChange={setFilter}>
                        <option value="all">All garages</option>{data.garages.map((g) => <option key={g.garage_id} value={g.garage_id}>{g.name}</option>)}</select></label>}
                    {data && <div className="exp-total"><span className="rpt-kicker">{MOVES.includes(filters.category) ? 'Total' : 'Expenses'}</span><strong>{money(total)}</strong><small>{data.expenses.length} entries</small></div>}
                </div>

                <div className="rpt-sheet">
                    {!data ? <p className="rpt-loading">Loading expenses…</p> : !data.expenses.length ? <p className="rpt-empty">Nothing recorded for these dates.</p> :
                        <div className="rpt-table-wrap"><table className="rpt-table stack-table">
                            <thead><tr><th>Date</th><th>What for</th><th>Note</th><th>Paid to</th>{owner && <th>Garage</th>}<th>Paid with</th><th className="r">Amount</th><th /></tr></thead>
                            <tbody>{data.expenses.map((row) => <tr key={row.expense_id}>
                                <td data-label="Date" data-place="top">{new Date(`${row.expense_date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                                <td data-label="What for" data-place="id">{row.category}{row.entry_type !== 'expense' && <small className="exp-move">Not an expense</small>}</td><td data-label="Note" data-place="title">{[row.description, row.reference && `No. ${row.reference}`].filter(Boolean).join(' · ') || '—'}</td><td data-label="Paid to" data-place="third">{row.vendor || '—'}</td>{owner && <td data-label="Garage" data-place="third">{row.garage_name}</td>}
                                <td data-label="Paid with" data-place="third">{row.payment_method || '—'}</td><td data-label="Amount" data-place="third" className="r">{money(row.amount)}</td>
                                <td data-label="Actions" data-place="actions" className="r exp-row-actions">{confirmDelete === row.expense_id
                                    ? <><button type="button" className="rpt-link" onClick={() => setConfirmDelete(null)} disabled={saving}>Keep</button><button type="button" className="rpt-link danger" onClick={() => remove(row)} disabled={saving}>Delete</button></>
                                    : <><button type="button" className="rpt-link" onClick={() => { setError(''); setForm({ ...row, garage_id: row.garage_id, amount: String(row.amount) }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Edit</button>
                                        <button type="button" className="rpt-link danger" onClick={() => setConfirmDelete(row.expense_id)}>Delete</button></>}</td>
                            </tr>)}</tbody>
                        </table></div>}
                </div>
            </main>
        </div>
    </div>;
}
