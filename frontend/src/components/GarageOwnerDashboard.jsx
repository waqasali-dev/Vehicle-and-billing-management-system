import React, { useCallback, useEffect, useState } from 'react';
import Sidebar from './Sidebar';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../config/api';
import { PortalSlugField } from './PortalSlugField';
import { portalHost, portalUrl } from '../config/portal';
import './css/GarageOwnerDashboard.css';

const blankGarage = {
    company_name: '', location_name: '', country_code: 'PK', address: '', phone: '', timezone: 'Asia/Karachi',
    currency_code: 'PKR', currency_symbol: 'Rs', tax_percentage: 5,
    admin_name: '', admin_email: '', admin_password: '',
};

const number = (value) => Number(value || 0).toLocaleString();
const money = (value, symbol = '') => `${symbol}${Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

export default function GarageOwnerDashboard() {
    const { user } = useAuth();
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [garages, setGarages] = useState([]);
    const [selectedId, setSelectedId] = useState('');
    const [detail, setDetail] = useState(null);
    const [showCreate, setShowCreate] = useState(false);
    const [adminTargetId, setAdminTargetId] = useState('');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [newSlug, setNewSlug] = useState('');
    const [newSlugStatus, setNewSlugStatus] = useState('idle');

    const loadPortfolio = useCallback(async () => {
        setLoading(true);
        try {
            const response = await fetch(`${API_BASE_URL}/portfolio/garages`);
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not load your garages.');
            const rows = data.portfolio?.garages || [];
            setGarages(rows);
            setSelectedId((current) => rows.some((garage) => String(garage.company_id) === String(current)) ? current : String(rows[0]?.company_id || ''));
        } catch (e) { setError(e.message); } finally { setLoading(false); }
    }, []);

    const loadGarage = useCallback(async (id) => {
        if (!id) { setDetail(null); return; }
        setDetail(null);
        try {
            const response = await fetch(`${API_BASE_URL}/portfolio/garages/${id}`);
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not load this garage.');
            setDetail(data);
        } catch (e) { setError(e.message); }
    }, []);

    useEffect(() => { loadPortfolio(); }, [loadPortfolio]);
    useEffect(() => { loadGarage(selectedId); }, [loadGarage, selectedId]);

    const createGarage = async (event) => {
        event.preventDefault(); setError(''); setNotice(''); setSaving(true);
        const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
        payload.tax_percentage = Number(payload.tax_percentage);
        payload.portal_slug = newSlug;
        if (newSlugStatus === 'unavailable') { setSaving(false); setError('Choose a different portal address.'); return; }
        try {
            const response = await fetch(`${API_BASE_URL}/portfolio/garages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not create the garage.');
            await loadPortfolio();
            setSelectedId(String(data.garage.company_id));
            setShowCreate(false);
            setAdminTargetId(String(data.garage.company_id));
            setNewSlug('');
            setNotice(`${data.garage.display_name} is ready at ${portalHost(data.garage.portal_slug)}. Set up its administrator in the garage card.`);
        } catch (e) { setError(e.message); } finally { setSaving(false); }
    };

    const createAdmin = async (event) => {
        event.preventDefault(); setError(''); setNotice(''); setSaving(true);
        const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
        const targetId = adminTargetId;
        try {
            const response = await fetch(`${API_BASE_URL}/portfolio/garages/${targetId}/admin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not create the garage administrator.');
            setAdminTargetId('');
            setNotice(`Garage administrator created. They sign in with ${data.admin_login}.`);
            await loadPortfolio();
            if (String(selectedId) === String(targetId)) await loadGarage(targetId);
        } catch (e) { setError(e.message); } finally { setSaving(false); }
    };

    const selected = garages.find((garage) => String(garage.company_id) === String(selectedId));
    const ownerBrand = garages.find((garage) => String(garage.company_id) === String(user?.company_id)) || garages[garages.length - 1] || garages[0] || null;
    const activeOrders = garages.reduce((sum, garage) => sum + Number(garage.active_work_orders || 0), 0);
    const lowStock = garages.reduce((sum, garage) => sum + Number(garage.low_stock_parts || 0), 0);
    const partsInStock = garages.reduce((sum, garage) => sum + Number(garage.parts_in_stock || 0), 0);

    return <div className="garage-owner-layout">
        <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        <div className="garage-owner-main">
            <header className="garage-owner-header">
                <button type="button" className="garage-owner-menu" aria-label="Open navigation" onClick={() => setSidebarOpen(true)}>☰</button>
                <div><span className="garage-owner-kicker">Portfolio</span><h1>My garages</h1></div>
                <button className="garage-owner-primary" type="button" disabled={loading} onClick={() => { setError(''); setShowCreate((open) => !open); }}><span className="material-symbols-outlined">add</span>Add a garage</button>
            </header>

            <main className="garage-owner-content">
                <div className="garage-owner-welcome"><div><p>Super admin workspace</p><h2>One view across every garage.</h2><span>Choose a garage to see its operations. Each garage keeps its own admin, team, parts, and work orders.</span></div><div className="garage-owner-welcome-icon"><span className="material-symbols-outlined">garage_home</span></div></div>
                {error && <div className="garage-owner-alert" role="alert">{error}</div>}
                {notice && <div className="garage-owner-notice" role="status">{notice}<button type="button" onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}

                {showCreate && <section className="garage-owner-form-card">
                    <div className="garage-owner-section-title"><div><span>New garage</span><h2>Create a garage workspace</h2><p>Set up the garage first. You will add its admin account as a separate step.</p></div><button type="button" onClick={() => setShowCreate(false)} aria-label="Close">×</button></div>
                    <form onSubmit={createGarage} className="garage-owner-form">
                        <fieldset><legend>Garage and workshop</legend><div className="garage-owner-form-grid">
                            <label>Company name<input name="company_name" required minLength="2" maxLength="180" defaultValue={ownerBrand?.display_name || blankGarage.company_name} placeholder="e.g. Kashif Motor Works" /></label>
                            <label>Garage name<input name="location_name" required minLength="2" maxLength="180" defaultValue={ownerBrand?.location_name || ownerBrand?.display_name || blankGarage.location_name} placeholder="e.g. Main Workshop" /></label>
                            <label>Country code<input name="country_code" maxLength="2" defaultValue={blankGarage.country_code} /></label>
                            <label>Business phone<input name="phone" type="tel" placeholder="Phone number" /></label>
                            <label className="wide">Address<input name="address" placeholder="Street, city" /></label>
                            <label>Time zone<input name="timezone" defaultValue={blankGarage.timezone} /></label>
                            <label>Tax rate (%)<input name="tax_percentage" type="number" min="0" max="100" step="0.01" defaultValue="5" /></label>
                            <label>Currency code<input name="currency_code" defaultValue="PKR" /></label>
                            <label>Currency symbol<input name="currency_symbol" defaultValue="Rs" /></label>
                            <div className="wide"><PortalSlugField id="new-garage-portal" value={newSlug} onChange={setNewSlug} onStatus={setNewSlugStatus} /></div>
                        </div></fieldset>
                        <div className="garage-owner-form-actions"><button type="button" className="garage-owner-secondary" onClick={() => setShowCreate(false)}>Cancel</button><button className="garage-owner-primary" disabled={saving}>{saving ? 'Creating…' : 'Create garage'}</button></div>
                    </form>
                </section>}

                <section className="garage-owner-stats">
                    <article><span>Garages</span><strong>{loading ? '—' : number(garages.length)}</strong><small>Under your ownership</small></article>
                    <article><span>Open work orders</span><strong>{loading ? '—' : number(activeOrders)}</strong><small>Combined open orders across every garage</small></article>
                    <article><span>Parts in stock</span><strong>{loading ? '—' : number(partsInStock)}</strong><small>{number(lowStock)} combined low stock alerts</small></article>
                    <article><span>Garage admins</span><strong>{loading ? '—' : number(garages.filter((garage) => garage.admin_email).length)}</strong><small>One account per garage</small></article>
                </section>

                <section className="garage-owner-section-title garage-owner-list-heading"><div><span>Your portfolio</span><h2>Garage accounts</h2></div><button type="button" className="garage-owner-refresh" onClick={loadPortfolio}>Refresh</button></section>
                {loading ? <div className="garage-owner-empty">Loading your garage portfolio…</div> : garages.length === 0 ? <div className="garage-owner-empty">No garages yet. Add your first garage to get started.</div> : <div className="garage-owner-garage-grid">
                    {garages.map((garage) => <article key={garage.company_id} className={`garage-owner-garage-card ${String(selectedId) === String(garage.company_id) ? 'selected' : ''}`}>
                        <div className="garage-owner-card-top"><span className="garage-owner-garage-icon"><span className="material-symbols-outlined">garage</span></span><span className={`garage-owner-status ${garage.status}`}>{garage.status}</span></div>
                        <h3>{garage.display_name}</h3><p>Garage ID <b>#{garage.company_id}</b> · {garage.location_name || 'No workshop location'}</p>
                        <p className="garage-owner-portal">{garage.portal_slug
                            ? <a href={portalUrl(garage.portal_slug)} target="_blank" rel="noreferrer"><span className="material-symbols-outlined" aria-hidden="true">language</span>{portalHost(garage.portal_slug)}</a>
                            : <span className="admin-missing">No portal address yet. Set one in Company profile.</span>}</p>
                        <div className="garage-owner-card-admin">{garage.admin_email ? <>Admin <strong>{garage.admin_email}</strong></> : <span className="admin-missing">Admin not set up</span>}</div>
                        <div className="garage-owner-card-actions">
                            <button type="button" className="garage-owner-card-open" onClick={() => { setSelectedId(String(garage.company_id)); setError(''); }}>View garage details <b aria-hidden="true">→</b></button>
                            {!garage.admin_email && <button type="button" className="garage-owner-secondary" onClick={() => { setAdminTargetId((current) => current === String(garage.company_id) ? '' : String(garage.company_id)); setError(''); }}>{adminTargetId === String(garage.company_id) ? 'Cancel setup' : 'Set up admin'}</button>}
                        </div>
                        {adminTargetId === String(garage.company_id) && !garage.admin_email && <form className="garage-owner-inline-admin" onSubmit={createAdmin}>
                            <label>Admin name<input name="admin_name" required minLength="2" maxLength="150" /></label><label>Mobile number<input name="admin_phone" type="tel" inputMode="tel" required placeholder="0300 1234567" /></label><label>Email (optional)<input name="admin_email" type="email" /></label><label>Password<input name="admin_password" type="password" required minLength="10" maxLength="72" /></label>
                            <button className="garage-owner-primary" disabled={saving}>{saving ? 'Saving…' : 'Create this garage admin'}</button>
                        </form>}
                    </article>)}
                </div>}

                {selected && <section className="garage-owner-detail">
                    <div className="garage-owner-section-title"><div><span>Garage #{selected.company_id}</span><h2>{selected.display_name}</h2><p>{selected.address || selected.location_name || 'Garage workspace overview'}</p></div><span className={`garage-owner-status ${selected.status}`}>{selected.status}</span></div>
                    {!detail ? <div className="garage-owner-empty">Loading garage information…</div> : <>
                        <div className="garage-owner-detail-stats">
                            <article><span>All work orders</span><b>{number(detail.metrics?.work_orders)}</b><small>{number(detail.metrics?.active_work_orders)} currently open</small></article>
                            <article><span>Part types</span><b>{number(detail.metrics?.part_types)}</b><small>{number(detail.metrics?.parts_in_stock)} individual units in stock</small></article>
                            <article><span>Low stock alerts</span><b>{number(detail.metrics?.low_stock_parts)}</b><small>At or below reorder level</small></article>
                            <article><span>Customers / vehicles</span><b>{number(detail.metrics?.customers)} / {number(detail.metrics?.vehicles)}</b><small>Registered for this garage</small></article>
                            <article><span>Active workers</span><b>{number(detail.metrics?.employees)}</b><small>Garage staff and managers</small></article>
                            <article><span>Paid invoices</span><b>{number(detail.metrics?.paid_invoices)}</b><small>Recorded in this garage</small></article>
                            <article><span>Paid revenue</span><b>{money(detail.metrics?.paid_revenue, '')}</b><small>From paid invoices</small></article>
                        </div>
                        <div className="garage-owner-admin-row"><div><span>Administrator</span><strong>{detail.garage.admin_email || 'No separate administrator yet'}</strong><small>{detail.garage.admin_email ? 'This admin account belongs to this garage only.' : 'Use “Set up admin” on this garage’s card above.'}</small></div></div>
                        <div className="garage-owner-data-grid">
                            <section className="garage-owner-data-card"><div className="garage-owner-data-heading"><div><span>Shop floor</span><h3>Recent work orders</h3></div><b>{number(detail.recent_work_orders?.length)}</b></div>
                                {detail.recent_work_orders?.length ? <div className="garage-owner-table-wrap"><table><thead><tr><th>Order</th><th>Vehicle</th><th>Status</th><th>Created</th></tr></thead><tbody>{detail.recent_work_orders.map((order) => <tr key={order.work_order_id}><td>{order.work_order_id}</td><td>{[order.make,order.model].filter(Boolean).join(' ') || order.license_plate || 'Vehicle'}</td><td><span className={`garage-owner-order-status ${String(order.status).replaceAll('_','-')}`}>{String(order.status).replaceAll('_',' ')}</span></td><td>{order.created_at ? new Date(order.created_at).toLocaleDateString() : '—'}</td></tr>)}</tbody></table></div> : <p className="garage-owner-no-data">No work orders recorded for this garage yet.</p>}
                            </section>
                            <section className="garage-owner-data-card"><div className="garage-owner-data-heading"><div><span>Inventory control</span><h3>Parts availability</h3></div><b>{number(detail.inventory?.length)}</b></div>
                                {detail.inventory?.length ? <div className="garage-owner-table-wrap"><table><thead><tr><th>Part</th><th>SKU</th><th>In stock</th><th>Reorder at</th></tr></thead><tbody>{detail.inventory.map((part) => <tr key={part.part_id}><td>{part.part_name}</td><td>{part.sku}</td><td className={Number(part.stock_quantity)<=Number(part.reorder_threshold) ? 'stock-low' : ''}>{number(part.stock_quantity)}</td><td>{number(part.reorder_threshold)}</td></tr>)}</tbody></table></div> : <p className="garage-owner-no-data">No parts have been added to this garage's inventory.</p>}
                            </section>
                        </div>
                    </>}
                </section>}
            </main>
        </div>
    </div>;
}
