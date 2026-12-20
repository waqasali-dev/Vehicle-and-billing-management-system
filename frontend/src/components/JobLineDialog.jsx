import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { API_BASE_URL } from '../config/api';
import SupplierPayment from './SupplierPayment';
import './css/PaymentDialog.css';

const plain = (v) => (v === null || v === undefined || v === '' ? '' : String(Number(v)));

// Add a part or labour to a job, or correct a line already on it. A part that
// was bought for this one car also takes what it cost, so the profit is right.
export default function JobLineDialog({ orderId, type, line, locked, parts = [], currencyCode, formatCurrency, onClose, onSaved }) {
    const editing = Boolean(line);
    const isPart = type === 'part';
    const [source, setSource] = useState(editing ? (line.part_id ? 'stock' : 'bought') : 'stock');
    const [search, setSearch] = useState('');
    const [form, setForm] = useState({
        part_id: line?.part_id ? String(line.part_id) : '', description: line?.description || '', quantity_or_hours: plain(line?.quantity_or_hours) || '1',
        unit_price: plain(line?.unit_price), bought_cost: plain(line?.bought_cost), paid_with: '', supplier_name: '',
    });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const set = (patch) => setForm((f) => ({ ...f, ...patch }));
    const fromStock = isPart && source === 'stock';

    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape' && !saving) onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose, saving]);

    const choose = (id) => {
        const part = parts.find((p) => String(p.part_id) === id);
        set(part ? { part_id: id, description: `${part.part_name} (${part.sku})`, unit_price: plain(part.selling_price) } : { part_id: '', description: '', unit_price: '' });
    };
    const q = search.trim().toLowerCase();
    const found = parts.filter((p) => !q || [p.part_name, p.sku, p.category].some((v) => String(v || '').toLowerCase().includes(q)));

    const save = async (e) => {
        e.preventDefault();
        setSaving(true); setError('');
        const cost = fromStock ? {} : { bought_cost: form.bought_cost, paid_with: form.paid_with, supplier_name: form.supplier_name };
        const body = locked ? cost : {
            description: form.description, unit_price: form.unit_price, ...(editing && line.part_id ? {} : { quantity_or_hours: form.quantity_or_hours }),
            ...(editing ? {} : { item_type: type, part_id: fromStock ? form.part_id : null }), ...cost,
        };
        try {
            const res = await fetch(`${API_BASE_URL}/work-orders/${orderId}/items${editing ? `/${line.item_id}` : ''}`, {
                method: editing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || 'The line could not be saved.');
            onSaved(editing ? 'Line updated.' : isPart ? 'Part added.' : 'Labour added.');
        } catch (err) { setError(err.message); setSaving(false); }
    };

    const title = editing ? (locked ? 'What did this cost you?' : 'Edit line') : isPart ? 'Add a part' : 'Add labour';
    return <div className="modal-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}>
        <form className="modal-content pay-dialog" role="dialog" aria-modal="true" aria-labelledby="line-title" onSubmit={save}>
            <div className="modal-header"><div><h2 id="line-title">{title}</h2>{locked && <p className="pay-sub">{line.description}</p>}</div></div>
            <div className="modal-body">
                {error && <p className="pay-error" role="alert">{error}</p>}
                {isPart && !editing && <div className="pay-options two" role="radiogroup" aria-label="Where is the part from?">
                    {[['stock', 'inventory_2', 'From my stock', 'Taken off the stock count'], ['bought', 'shopping_bag', 'Bought for this car', 'Not kept in stock']].map(([id, icon, label, hint]) =>
                        <button key={id} type="button" role="radio" aria-checked={source === id} className={source === id ? 'on' : ''} onClick={() => { setSource(id); set({ part_id: '', description: '', unit_price: '' }); }}>
                            <span className="material-symbols-outlined">{icon}</span><b>{label}</b><small>{hint}</small></button>)}
                </div>}
                <div className="line-fields">
                    {fromStock && !editing && <label className="wide">Part *
                        <input type="search" placeholder="Find by name or code" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Find a part" />
                        <select value={form.part_id} onChange={(e) => choose(e.target.value)} required>
                            <option value="">Choose a part ({found.length})</option>
                            {found.map((p) => { const n = Number(p.stock_quantity ?? p.stock) || 0; return <option key={p.part_id} value={p.part_id} disabled={n <= 0}>{p.part_name} ({p.sku}), {n > 0 ? `${n} in stock` : 'none left'}, {formatCurrency(p.selling_price)}</option>; })}
                        </select></label>}
                    {!locked && <>
                        <label className="wide">Description *<input value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder={isPart ? 'e.g. Alternator' : 'e.g. Change front brake pads'} required /></label>
                        <label>{isPart ? 'Quantity' : 'Hours'} *<input type="number" inputMode="decimal" min={fromStock ? 1 : 0.01} step={fromStock ? 1 : 'any'} value={form.quantity_or_hours} disabled={editing && Boolean(line.part_id)} onChange={(e) => set({ quantity_or_hours: e.target.value })} required /></label>
                        <label>{isPart ? 'Price for the customer, each' : 'Price per hour'} ({currencyCode}) *<input type="number" inputMode="decimal" min="0" step="any" value={form.unit_price} onChange={(e) => set({ unit_price: e.target.value })} required /></label>
                    </>}
                    {fromStock && editing && <p className="wide hint">Its cost ({formatCurrency(line.stock_cost ?? line.bought_cost ?? 0)}) comes from your stock. To correct it, open the part in <Link to="/inventory">Inventory</Link>.</p>}
                    {!fromStock && <>
                        <label>{isPart ? 'What it cost you, in total' : 'Paid to someone outside'} ({currencyCode})<input type="number" inputMode="decimal" min="0" step="any" value={form.bought_cost} onChange={(e) => set({ bought_cost: e.target.value })} placeholder={isPart ? 'Needed for the profit' : 'Leave empty if your own staff did it'} /></label>
                        {Number(form.bought_cost) > 0 && <SupplierPayment value={form.paid_with} supplier={form.supplier_name} onChange={set} editing={editing && Number(line.bought_cost) > 0} />}
                        <p className="wide hint">The customer never sees this cost. It only lowers the profit in your reports.</p>
                    </>}
                </div>
            </div>
            <div className="modal-footer">
                <button type="button" className="secondary-btn" onClick={onClose} disabled={saving}>Cancel</button>
                <button className="primary-btn" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save' : 'Add to the job'}</button>
            </div>
        </form>
    </div>;
}
