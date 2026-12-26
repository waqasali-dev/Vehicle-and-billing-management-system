import React, { useEffect, useState } from 'react';
import { API_BASE_URL } from '../config/api';
import './css/PaymentDialog.css';

export const PAYMENT_METHODS = [
    { id: 'cash', label: 'Cash', hint: 'Goes into the cash box', icon: 'payments' },
    { id: 'bank', label: 'Bank card', hint: 'Paid on the card machine', icon: 'credit_card' },
    { id: 'transfer', label: 'Bank transfer', hint: 'Sent to your account', icon: 'account_balance' },
];
export const methodLabel = (id) => (id === 'split' ? 'Split payment' : PAYMENT_METHODS.find((m) => m.id === id)?.label || 'Not recorded');

export const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// Asked every time an invoice is marked paid. Nothing is saved until a way of
// paying is chosen. Also used to correct how a paid invoice was paid.
export default function PaymentDialog({ invoice, formatCurrency, onClose, onSaved }) {
    const total = Number(invoice.total_amount || 0);
    const alreadyPaid = invoice.status === 'paid';
    const [method, setMethod] = useState(alreadyPaid ? invoice.payment_method || '' : '');
    const [split, setSplit] = useState(invoice.payment_method === 'split'
        ? Object.fromEntries(PAYMENT_METHODS.map((m) => [m.id, Number(invoice[`paid_${m.id}`]) ? String(Number(invoice[`paid_${m.id}`])) : '']))
        : { cash: '', bank: '', transfer: '' });
    const [date, setDate] = useState((alreadyPaid && invoice.date_paid?.slice(0, 10)) || localToday());
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape' && !saving) onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose, saving]);

    const entered = PAYMENT_METHODS.reduce((s, m) => s + (Number(split[m.id]) || 0), 0);
    const left = Math.round((total - entered) * 1000) / 1000;
    const splitReady = left === 0 && PAYMENT_METHODS.filter((m) => Number(split[m.id]) > 0).length > 1;
    const ready = method && date && (method !== 'split' || splitReady);

    const save = async (e) => {
        e.preventDefault();
        if (!ready || saving) return;
        setSaving(true); setError('');
        try {
            const res = await fetch(`${API_BASE_URL}/invoices/${encodeURIComponent(invoice.invoice_id)}/status`, {
                method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: 'paid', payment_method: method, date_paid: date, ...(method === 'split' ? { payment_split: split } : {}) }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || 'The payment could not be saved.');
            onSaved(json.data, method);
        } catch (err) { setError(err.message); setSaving(false); }
    };

    return <div className="modal-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}>
        <form className="modal-content pay-dialog" role="dialog" aria-modal="true" aria-labelledby="pay-title" onSubmit={save}>
            <div className="modal-header">
                <div><h2 id="pay-title">How did the customer pay?</h2><p className="pay-sub">{invoice.invoice_id}{invoice.owner_name ? ` · ${invoice.owner_name}` : ''}</p></div>
                <strong className="pay-total">{formatCurrency(total)}</strong>
            </div>
            <div className="modal-body">
                {error && <p className="pay-error" role="alert">{error}</p>}
                <div role="radiogroup" aria-label="Payment method">
                    <div className="pay-options">
                        {PAYMENT_METHODS.map((m) => <button key={m.id} type="button" role="radio" aria-checked={method === m.id} className={method === m.id ? 'on' : ''} onClick={() => setMethod(m.id)}>
                            <span className="material-symbols-outlined">{m.icon}</span><b>{m.label}</b><small>{m.hint}</small>
                        </button>)}
                    </div>
                    <button type="button" role="radio" aria-checked={method === 'split'} className={`pay-split-toggle ${method === 'split' ? 'on' : ''}`} onClick={() => setMethod('split')}>
                        <span className="material-symbols-outlined">call_split</span>Paid in two ways, for example part cash and part card
                    </button>
                </div>
                {method === 'split' && <div className="pay-split">
                    {PAYMENT_METHODS.map((m) => <label key={m.id}>{m.label}<input type="number" inputMode="decimal" min="0" step="any" placeholder="0" value={split[m.id]} onChange={(e) => setSplit((s) => ({ ...s, [m.id]: e.target.value }))} /></label>)}
                    <p className={splitReady ? 'ok' : ''} role="status">{left > 0 ? `${formatCurrency(left)} still to enter.` : left < 0 ? `${formatCurrency(-left)} too much.` : splitReady ? 'The amounts add up.' : 'Enter two amounts, or choose one way above.'}</p>
                </div>}
                <label className="pay-date">Paid on<input type="date" value={date} max={localToday()} onChange={(e) => setDate(e.target.value)} required /></label>
            </div>
            <div className="modal-footer">
                <button type="button" className="secondary-btn" onClick={onClose} disabled={saving}>Cancel</button>
                <button className="primary-btn" disabled={!ready || saving}>{saving ? 'Saving…' : !method ? 'Choose how they paid' : alreadyPaid ? 'Save' : 'Mark as paid'}</button>
            </div>
        </form>
    </div>;
}
