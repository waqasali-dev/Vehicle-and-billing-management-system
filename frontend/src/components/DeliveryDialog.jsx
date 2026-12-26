import React, { useState } from 'react';
import { API_BASE_URL } from '../config/api';
import { localToday } from './PaymentDialog';
import './css/PaymentDialog.css';

// Correct a delivery of stock that was typed wrong.
export default function DeliveryDialog({ batch, part, currencyCode, onClose, onSaved }) {
    const [form, setForm] = useState({
        quantity_received: String(batch.quantity_received), unit_cost: String(Number(batch.unit_cost)), received_date: batch.received_day || '',
        supplier_name: batch.supplier_name || '', supplier_invoice: batch.supplier_invoice || '',
    });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const field = (name) => ({ name, value: form[name], onChange: (e) => setForm((f) => ({ ...f, [name]: e.target.value })) });
    const used = batch.quantity_received - batch.quantity_remaining;

    const save = async (e) => {
        e.preventDefault(); setSaving(true); setError('');
        try {
            const res = await fetch(`${API_BASE_URL}/inventory/batches/${batch.batch_id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || 'The delivery could not be corrected.');
            onSaved();
        } catch (err) { setError(err.message); setSaving(false); }
    };

    return <div className="modal-overlay over-modal" role="presentation" onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget && !saving) onClose(); }}>
        <form className="modal-content pay-dialog" role="dialog" aria-modal="true" aria-labelledby="dlv-title" onSubmit={save}>
            <div className="modal-header"><div><h2 id="dlv-title">Correct this delivery</h2><p className="pay-sub">{part?.part_name}</p></div></div>
            <div className="modal-body">
                {error && <p className="pay-error" role="alert">{error}</p>}
                <div className="line-fields">
                    <label>How many came in *<input type="number" inputMode="numeric" min={Math.max(1, used)} step="1" required {...field('quantity_received')} /></label>
                    <label>Cost of one ({currencyCode}) *<input type="number" inputMode="decimal" min="0" step="any" required {...field('unit_cost')} /></label>
                    <label>Day it came in *<input type="date" max={localToday()} required {...field('received_date')} /></label>
                    <label>Bought from<input maxLength={150} {...field('supplier_name')} /></label>
                    <label>Supplier invoice no.<input maxLength={60} {...field('supplier_invoice')} /></label>
                    <p className="wide hint">{used > 0 ? `${used} already used on jobs. Their cost, and so the profit, will follow.` : 'None of these has been used yet.'}</p>
                </div>
            </div>
            <div className="modal-footer">
                <button type="button" className="secondary-btn" onClick={onClose} disabled={saving}>Cancel</button>
                <button className="primary-btn" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
            </div>
        </form>
    </div>;
}
