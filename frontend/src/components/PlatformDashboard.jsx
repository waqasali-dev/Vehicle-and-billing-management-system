import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../config/api';
import AppShell from './AppShell';
import { formatPlatformAction } from '../utils/activityLog';

const card = { padding: 16, border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg-surface)' };
const button = { padding: '9px 12px', borderRadius: 6, border: '1px solid var(--line-strong)', background: 'var(--bg-subtle)', color: 'var(--ink)', cursor: 'pointer' };

function PlatformDashboard() {
    const { user } = useAuth();
    const [overview, setOverview] = useState(null);
    const [companies, setCompanies] = useState([]);
    const [audit, setAudit] = useState([]);
    const [search, setSearch] = useState('');
    const [adminEmail, setAdminEmail] = useState('');
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [loading, setLoading] = useState(true);

    const load = useCallback(async (term = search) => {
        setLoading(true); setError('');
        try {
            const [overviewResponse, companyResponse, auditResponse] = await Promise.all([
                fetch(`${API_BASE_URL}/platform/overview`),
                fetch(`${API_BASE_URL}/platform/companies?search=${encodeURIComponent(term)}`),
                fetch(`${API_BASE_URL}/platform/audit?limit=100`),
            ]);
            const [o,c,a] = await Promise.all([overviewResponse.json(),companyResponse.json(),auditResponse.json()]);
            if (!overviewResponse.ok || !companyResponse.ok || !auditResponse.ok) throw new Error(o.error || c.error || a.error || 'Platform data could not be loaded.');
            setOverview(o); setCompanies(c.companies || []); setAudit(a.audit || []);
        } catch (e) { setError(e.message); } finally { setLoading(false); }
    }, [search]);
    useEffect(() => { load(''); }, [load]);

    const changeStatus = async (company) => {
        const status = company.status === 'suspended' ? 'active' : 'suspended';
        const reason = window.prompt(`Reason to ${status} ${company.display_name}:`);
        if (!reason) return;
        try {
            const response = await fetch(`${API_BASE_URL}/platform/companies/${company.company_id}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status, reason }) });
            const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Company status could not be changed.');
            setMessage(`${company.display_name} is now ${status}.`); await load();
        } catch (e) { setError(e.message); }
    };

    const togglePlatform = async () => {
        if (!overview?.platform) return;
        const is_enabled = !overview.platform.is_enabled;
        const reason = window.prompt(`Reason to ${is_enabled ? 'resume' : 'pause'} the full platform:`);
        if (!reason) return;
        const maintenance_message = is_enabled ? overview.platform.maintenance_message : (window.prompt('Message garage users will see while the platform is paused:', overview.platform.maintenance_message) || overview.platform.maintenance_message);
        try {
            const response = await fetch(`${API_BASE_URL}/platform/state`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ is_enabled, reason, maintenance_message }) });
            const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Platform state could not be changed.');
            setMessage(is_enabled ? 'Platform service resumed.' : 'Platform paused for all garage users.'); await load();
        } catch (e) { setError(e.message); }
    };

    const grantAdmin = async (event) => {
        event.preventDefault(); setError(''); setMessage('');
        try {
            const response = await fetch(`${API_BASE_URL}/platform/admins`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: adminEmail }) });
            const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Platform admin could not be added.');
            setAdminEmail(''); setMessage(`Platform access granted to existing user ${data.user_id}.`); await load();
        } catch (e) { setError(e.message); }
    };

    if (!user?.is_platform_admin) return <main style={{ padding: 28 }}><h1>Platform controls</h1><p>Only a separately authorized platform administrator can open this page.</p></main>;
    if (loading && !overview) return <main style={{ padding: 28 }}>Loading platform overview…</main>;
    const counts = overview?.counts || {};
    return <main style={{ maxWidth: 1240, margin: '24px auto', padding: '0 20px', color: 'var(--ink)' }}>
        <h1>Platform control center</h1>
        <p>Account summaries and service controls for the whole garage platform.</p>
        {message && <p role="status" style={{ color: 'var(--accent)' }}>{message}</p>}{error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
        <section style={{ ...card, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
            <div><strong>Full platform:</strong> {overview?.platform?.is_enabled ? 'Running' : 'Paused'}<p style={{ marginBottom: 0 }}>{overview?.platform?.maintenance_message}</p></div>
            <button style={{ ...button, background: overview?.platform?.is_enabled ? 'var(--bg-subtle)' : 'var(--success)' }} onClick={togglePlatform}>{overview?.platform?.is_enabled ? 'Pause all garage accounts' : 'Resume the platform'}</button>
        </section>
        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(145px,1fr))', gap: 12, marginTop: 16 }}>
            {Object.entries({ 'Garage accounts': counts.total_companies, 'Active': counts.active_companies, 'Suspended': counts.suspended_companies, 'Workshop locations': counts.active_locations, 'Team memberships': counts.active_members, 'Vehicles': counts.vehicles, 'Work orders': counts.work_orders, 'Qualified referrals': counts.qualified_referrals }).map(([label,value]) => <article key={label} style={card}><div style={{ fontSize: 13, opacity: .75 }}>{label}</div><strong style={{ fontSize: 25 }}>{value ?? '—'}</strong></article>)}
        </section>
        <form onSubmit={grantAdmin} style={{ ...card, marginTop: 16, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}><label style={{ flex: 1, minWidth: 240 }}>Add platform administrator (existing verified account)<input type="email" required value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} style={{ display: 'block', width: '100%', boxSizing: 'border-box', padding: 10, marginTop: 6, borderRadius: 8 }} /></label><button style={button}>Grant platform access</button></form>
        <section style={{ ...card, marginTop: 16 }}>
            <h2 style={{ marginTop: 0 }}>Garage accounts</h2>
            <form onSubmit={(e) => { e.preventDefault(); load(search); }} style={{ display: 'flex', gap: 8, marginBottom: 14 }}><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search company or owner email" style={{ ...button, flex: 1, cursor: 'text' }} /><button style={button}>Search</button></form>
            <div style={{ overflowX: 'auto' }}><table className="stack-table" style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th align="left">Garage</th><th align="left">Owner email</th><th align="left">Status</th><th>Locations</th><th>Members</th><th>Joined</th><th>Action</th></tr></thead><tbody>{companies.map((company) => <tr key={company.company_id}><td data-label="Garage" data-place="id" style={{ padding: 10 }}>{company.display_name} <small>#{company.company_id}</small></td><td data-label="Owner email" data-place="full">{company.owner_email || '—'}</td><td data-label="Status" data-place="top">{company.status}</td><td data-label="Locations" data-place="third" align="center">{company.locations}</td><td data-label="Members" data-place="third" align="center">{company.members}</td><td data-label="Joined" data-place="third">{new Date(company.created_at).toLocaleDateString()}</td><td data-label="Action" data-place="actions"><button style={button} disabled={company.status === 'closed'} onClick={() => changeStatus(company)}>{company.status === 'suspended' ? 'Restore' : 'Suspend'}</button></td></tr>)}</tbody></table></div>
        </section>
        <section style={{ ...card, marginTop: 16 }}><h2 style={{ marginTop: 0 }}>Recent platform actions</h2>{audit.length ? audit.map((entry) => <div key={entry.log_id} style={{ padding: '9px 0', borderTop: '1px solid var(--line)' }}><strong title={entry.action}>{formatPlatformAction(entry.action)}</strong> · {entry.company_name || 'whole platform'} · {entry.actor_email || 'system'} · {entry.reason} · {new Date(entry.created_at).toLocaleString()}</div>) : <p>No actions recorded yet.</p>}</section>
    </main>;
}

export default function PlatformDashboardPage() {
    return <AppShell title="Platform control"><PlatformDashboard /></AppShell>;
}
