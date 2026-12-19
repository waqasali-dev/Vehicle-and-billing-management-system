import React, { useCallback, useEffect, useRef, useState } from 'react';
import Sidebar from './Sidebar';
import GarageAdminsPanel from './GarageAdminsPanel';
import DeleteGarageDialog from './DeleteGarageDialog';
import { API_BASE_URL } from '../config/api';
import { portalHost, portalUrl } from '../config/portal';
import './css/GarageOwnerDashboard.css';


const number = (value) => Number(value || 0).toLocaleString();
const money = (value, symbol = '') => `${symbol}${Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

const scrollToId = (id) => window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 350);

export default function GarageOwnerDashboard() {
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [garages, setGarages] = useState([]);
    const [company, setCompany] = useState(null);
    const [selectedId, setSelectedId] = useState('');
    const [detail, setDetail] = useState(null);
    const [detailError, setDetailError] = useState('');
    // The garage whose administrators are open, inside that garage's own card.
    const [adminsFor, setAdminsFor] = useState('');
    const [deleting, setDeleting] = useState(null);
    const [showCreate, setShowCreate] = useState(false);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    // quiet: refresh the figures without replacing the cards by a loading message,
    // which would close the administrators panel open inside one of them.
    const loadPortfolio = useCallback(async ({ quiet = false } = {}) => {
        if (!quiet) { setLoading(true); setError(''); }
        try {
            const response = await fetch(`${API_BASE_URL}/portfolio/garages`);
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not load your garages.');
            const rows = data.portfolio?.garages || [];
            setGarages(rows);
            setCompany(data.portfolio?.company || null);
            setSelectedId((current) => rows.some((garage) => String(garage.garage_id) === String(current)) ? current : String(rows[0]?.garage_id || ''));
        } catch (e) { setError(e.message); } finally { setLoading(false); }
    }, []);

    // Only the latest request may fill the details, so a slow answer for one
    // garage never shows under another garage's name.
    const detailRequest = useRef(0);
    const loadGarage = useCallback(async (id) => {
        const request = ++detailRequest.current;
        setDetail(null); setDetailError('');
        if (!id) return;
        try {
            const response = await fetch(`${API_BASE_URL}/portfolio/garages/${id}`);
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not load this garage.');
            if (request === detailRequest.current) setDetail(data);
        } catch (e) { if (request === detailRequest.current) setDetailError(e.message); }
    }, []);

    useEffect(() => { loadPortfolio(); }, [loadPortfolio]);
    useEffect(() => { loadGarage(selectedId); }, [loadGarage, selectedId]);

    const createGarage = async (event) => {
        event.preventDefault(); setError(''); setNotice(''); setSaving(true);
        const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
        payload.tax_percentage = Number(payload.tax_percentage);
        try {
            const response = await fetch(`${API_BASE_URL}/portfolio/garages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not create the garage.');
            await loadPortfolio({ quiet: true });
            setSelectedId(String(data.garage.garage_id));
            setShowCreate(false);
            setAdminsFor(String(data.garage.garage_id));
            scrollToId(`garage-card-${data.garage.garage_id}`);
            setNotice(`${data.garage.display_name} is added. Its team signs in at ${data.garage.portal_slug ? portalHost(data.garage.portal_slug) : 'your company portal'}. Now add its administrator in its card below.`);
        } catch (e) { setError(e.message); } finally { setSaving(false); }
    };

    const closeDelete = useCallback(() => setDeleting(null), []);
    const garageDeleted = async (garage) => {
        setDeleting(null); setAdminsFor(''); setError('');
        setNotice(`${garage.display_name} was deleted. Its past invoices and reports are kept.`);
        await loadPortfolio({ quiet: true });
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const openDetails = (id) => { setSelectedId(String(id)); scrollToId('garage-detail'); };

    const selected = garages.find((garage) => String(garage.garage_id) === String(selectedId));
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
                <div className="garage-owner-welcome"><div><p>{company?.display_name || 'Your company'}</p><h2>One company, every garage.</h2><span>Each garage has its own admin, team, parts and work orders. Customers belong to the company, so their service history follows them to every garage.</span>
                    {company && <span className="garage-owner-company-portal">{company.portal_slug
                        ? <>Everyone signs in at <a href={portalUrl(company.portal_slug)} target="_blank" rel="noreferrer">{portalHost(company.portal_slug)}</a></>
                        : <>No sign-in address yet. Set one in Company profile.</>}</span>}
                    </div><div className="garage-owner-welcome-icon"><span className="material-symbols-outlined">garage_home</span></div></div>
                {error && <div className="garage-owner-alert" role="alert">{error}</div>}
                {notice && <div className="garage-owner-notice" role="status">{notice}<button type="button" onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}

                {showCreate && <section className="garage-owner-form-card">
                    <div className="garage-owner-section-title"><div><span>New garage</span><h2>Add a garage to {company?.display_name || 'your company'}</h2><p>It uses the company's name, logo and sign-in address. You will add its administrator next.</p></div><button type="button" onClick={() => setShowCreate(false)} aria-label="Close">×</button></div>
                    <form onSubmit={createGarage} className="garage-owner-form">
                        <fieldset><legend>Garage</legend><div className="garage-owner-form-grid">
                            <label>Garage name<input name="location_name" required minLength="2" maxLength="180" placeholder="e.g. Gulshan branch" /></label>
                            <label>Garage phone<input name="phone" type="tel" placeholder="Phone number" /></label>
                            <label>Time zone<input name="timezone" defaultValue="Asia/Karachi" /></label>
                            <label className="wide">Address<input name="address" placeholder="Street, city" /></label>
                            <label>Tax rate (%)<input name="tax_percentage" type="number" min="0" max="100" step="0.01" defaultValue="5" /></label>
                            <label>Currency code<input name="currency_code" defaultValue="PKR" maxLength="3" /></label>
                            <label>Currency symbol<input name="currency_symbol" defaultValue="Rs" maxLength="8" /></label>
                        </div></fieldset>
                        <div className="garage-owner-form-actions"><button type="button" className="garage-owner-secondary" onClick={() => setShowCreate(false)}>Cancel</button><button className="garage-owner-primary" disabled={saving}>{saving ? 'Creating…' : 'Create garage'}</button></div>
                    </form>
                </section>}

                <section className="garage-owner-stats">
                    <article><span>Garages</span><strong>{loading ? '—' : number(garages.length)}</strong><small>In {company?.display_name || 'your company'}</small></article>
                    <article><span>Open work orders</span><strong>{loading ? '—' : number(activeOrders)}</strong><small>Combined open orders across every garage</small></article>
                    <article><span>Parts in stock</span><strong>{loading ? '—' : number(partsInStock)}</strong><small>{number(lowStock)} combined low stock alerts</small></article>
                    <article><span>Garage admins</span><strong>{loading ? '—' : number(garages.reduce((sum, garage) => sum + Number(garage.active_admins || 0), 0))}</strong><small>Up to 2 active per garage</small></article>
                </section>

                <section className="garage-owner-section-title garage-owner-list-heading"><div><span>Your portfolio</span><h2>Garage accounts</h2></div><button type="button" className="garage-owner-refresh" onClick={() => { loadPortfolio(); loadGarage(selectedId); }}>Refresh</button></section>
                {loading ? <div className="garage-owner-empty">Loading your garage portfolio…</div> : garages.length === 0 ? <div className="garage-owner-empty">No garages yet. Add your first garage to get started.</div> : <div className="garage-owner-garage-grid">
                    {garages.map((garage) => {
                        const id = String(garage.garage_id);
                        const managing = adminsFor === id;
                        return <article key={id} id={`garage-card-${id}`} className={`garage-owner-garage-card${String(selectedId) === id ? ' selected' : ''}${managing ? ' managing' : ''}`}>
                            <div className="garage-owner-card-top"><span className="garage-owner-garage-icon"><span className="material-symbols-outlined">garage</span></span><span className={`garage-owner-status ${garage.status}`}>{garage.status}</span></div>
                            <h3>{garage.display_name}</h3><p>Garage <b>#{garage.garage_id}</b>{garage.address ? <> · {garage.address}</> : null}</p>
                            <div className="garage-owner-card-admin">{garage.admin_email ? <>Admin <strong>{garage.admin_name || garage.admin_email}</strong>{Number(garage.active_admins) > 1 ? <> +{Number(garage.active_admins) - 1} more</> : null}</> : <span className="admin-missing">No active admin</span>}</div>
                            <div className="garage-owner-card-actions">
                                <button type="button" className="garage-owner-card-open" onClick={() => openDetails(id)}>View garage details <b aria-hidden="true">→</b></button>
                                <button type="button" className="garage-owner-secondary" aria-expanded={managing} onClick={() => setAdminsFor(managing ? '' : id)}>{managing ? 'Close admins' : 'Manage admins'}</button>
                            </div>
                            {managing && <GarageAdminsPanel garageId={garage.garage_id} garageName={garage.display_name} onChanged={() => loadPortfolio({ quiet: true })} />}
                        </article>;
                    })}
                </div>}

                {selected && <section className="garage-owner-detail" id="garage-detail">
                    <div className="garage-owner-section-title"><div><span>Garage #{selected.garage_id}</span><h2>{selected.display_name}</h2><p>{selected.address || selected.location_name || 'Garage workspace overview'}</p></div><span className={`garage-owner-status ${selected.status}`}>{selected.status}</span></div>
                    {detailError ? <div className="garage-owner-alert" role="alert">{detailError}</div> : !detail ? <div className="garage-owner-empty">Loading garage information…</div> : <>
                        <div className="garage-owner-detail-stats">
                            <article><span>All work orders</span><b>{number(detail.metrics?.work_orders)}</b><small>{number(detail.metrics?.active_work_orders)} currently open</small></article>
                            <article><span>Part types</span><b>{number(detail.metrics?.part_types)}</b><small>{number(detail.metrics?.parts_in_stock)} individual units in stock</small></article>
                            <article><span>Low stock alerts</span><b>{number(detail.metrics?.low_stock_parts)}</b><small>At or below reorder level</small></article>
                            <article><span>Customers / vehicles</span><b>{number(detail.metrics?.customers)} / {number(detail.metrics?.vehicles)}</b><small>Served at this garage</small></article>
                            <article><span>Active workers</span><b>{number(detail.metrics?.employees)}</b><small>Garage staff and managers</small></article>
                            <article><span>Paid invoices</span><b>{number(detail.metrics?.paid_invoices)}</b><small>Recorded in this garage</small></article>
                            <article><span>Paid revenue</span><b>{money(detail.metrics?.paid_revenue, detail.metrics?.currency_symbol ? `${detail.metrics.currency_symbol} ` : '')}</b><small>From paid invoices</small></article>
                        </div>
                        <div className="garage-owner-data-grid">
                            <section className="garage-owner-data-card"><div className="garage-owner-data-heading"><div><span>Shop floor</span><h3>Recent work orders</h3></div><b>{number(detail.recent_work_orders?.length)}</b></div>
                                {detail.recent_work_orders?.length ? <div className="garage-owner-table-wrap"><table className="stack-table"><thead><tr><th>Order</th><th>Vehicle</th><th>Status</th><th>Created</th></tr></thead><tbody>{detail.recent_work_orders.map((order) => <tr key={order.work_order_id}><td data-label="Order" data-place="id">{order.work_order_id}</td><td data-label="Vehicle">{[order.make,order.model].filter(Boolean).join(' ') || order.license_plate || 'Vehicle'}</td><td data-label="Status" data-place="top"><span className={`garage-owner-order-status ${String(order.status).replaceAll('_','-')}`}>{String(order.status).replaceAll('_',' ')}</span></td><td data-label="Created">{order.created_at ? new Date(order.created_at).toLocaleDateString() : '—'}</td></tr>)}</tbody></table></div> : <p className="garage-owner-no-data">No work orders recorded for this garage yet.</p>}
                            </section>
                            <section className="garage-owner-data-card"><div className="garage-owner-data-heading"><div><span>Inventory control</span><h3>Parts availability</h3></div><b>{number(detail.inventory?.length)}</b></div>
                                {detail.inventory?.length ? <div className="garage-owner-table-wrap"><table className="stack-table"><thead><tr><th>Part</th><th>SKU</th><th>In stock</th><th>Reorder at</th></tr></thead><tbody>{detail.inventory.map((part) => <tr key={part.part_id}><td data-label="Part" data-place="title">{part.part_name}</td><td data-label="SKU" data-place="third">{part.sku}</td><td data-label="In stock" data-place="third" className={Number(part.stock_quantity)<=Number(part.reorder_threshold) ? 'stock-low' : ''}>{number(part.stock_quantity)}</td><td data-label="Reorder at" data-place="third">{number(part.reorder_threshold)}</td></tr>)}</tbody></table></div> : <p className="garage-owner-no-data">No parts have been added to this garage's inventory.</p>}
                            </section>
                        </div>
                    </>}
                    <div className="garage-owner-delete"><div><strong>Delete this garage</strong><p>For a garage that has closed for good. You will be asked to confirm.</p></div>
                        <button type="button" className="garage-owner-delete-btn" onClick={() => setDeleting(selected)}><span className="material-symbols-outlined">delete</span>Delete garage</button></div>
                </section>}
                {deleting && <DeleteGarageDialog garage={deleting} onClose={closeDelete} onDeleted={garageDeleted} />}
            </main>
        </div>
    </div>;
}
