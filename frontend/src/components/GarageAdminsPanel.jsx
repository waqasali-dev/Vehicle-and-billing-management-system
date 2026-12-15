import React, { useCallback, useEffect, useState } from 'react';
import { API_BASE_URL } from '../config/api';

const when = (value) => (value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');

// Administrators of one garage: up to `max_admins` active at a time. The
// owner can add, disable or enable, replace (the new admin comes in and the
// old one is disabled in the same step), reset a password, or remove.
export default function GarageAdminsPanel({ garageId, garageName, onChanged }) {
    const [admins, setAdmins] = useState([]);
    const [maxAdmins, setMaxAdmins] = useState(2);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    // form: null | { mode: 'add' } | { mode: 'replace', admin } | { mode: 'password', admin }
    const [form, setForm] = useState(null);
    const [confirmRemove, setConfirmRemove] = useState(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res = await fetch(`${API_BASE_URL}/portfolio/garages/${garageId}/admins`);
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not load the administrators.');
            setAdmins(data.admins || []);
            setMaxAdmins(data.max_admins || 2);
        } catch (e) { setError(e.message); } finally { setLoading(false); }
    }, [garageId]);

    useEffect(() => { setForm(null); setConfirmRemove(null); setError(''); setNotice(''); load(); }, [load]);

    const call = async (key, url, options, success) => {
        setBusy(key); setError(''); setNotice('');
        try {
            const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...options });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'That did not work. Try again.');
            setNotice(typeof success === 'function' ? success(data) : success);
            setForm(null); setConfirmRemove(null);
            await load();
            onChanged?.();
            return true;
        } catch (e) { setError(e.message); return false; } finally { setBusy(''); }
    };

    const base = `${API_BASE_URL}/portfolio/garages/${garageId}`;
    const active = admins.filter((admin) => admin.is_active);
    const canAdd = active.length < maxAdmins;
    const label = (admin) => admin.full_name || admin.email || admin.phone;

    const submitForm = (event) => {
        event.preventDefault();
        const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
        if (form.mode === 'password') {
            call('password', `${base}/admins/${form.admin.user_id}/password`, { method: 'POST', body: JSON.stringify({ password: payload.password }) },
                `New password set for ${label(form.admin)}. They were signed out everywhere.`);
            return;
        }
        if (form.mode === 'replace') payload.replace_user_id = form.admin.user_id;
        call('form', `${base}/admin`, { method: 'POST', body: JSON.stringify(payload) }, (data) => (form.mode === 'replace'
            ? `${payload.admin_name} replaced ${label(form.admin)}, who is now disabled. ${payload.admin_name} signs in with ${data.admin_login}.`
            : `${payload.admin_name} is now an administrator. They sign in with ${data.admin_login}.`));
    };

    return <section className="garage-admins">
        <div className="garage-admins-head">
            <div><span>Administrators</span><h3>Who runs {garageName}</h3>
                <p>Up to {maxAdmins} active at a time. Disabling blocks sign-in straight away and keeps the account; removing takes them off this garage for good. Their past work stays on the records either way.</p></div>
            <div className="garage-admins-count"><b>{active.length}</b>/{maxAdmins}<small>active</small></div>
        </div>
        {error && <div className="garage-owner-alert" role="alert">{error}</div>}
        {notice && <div className="garage-owner-notice" role="status">{notice}<button type="button" onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}

        {loading ? <p className="garage-owner-no-data">Loading administrators…</p> : admins.length === 0
            ? <p className="garage-owner-no-data">No administrator yet. Add one so this garage's team can be managed.</p>
            : <ul className="garage-admins-list">
                {admins.map((admin) => <li key={admin.user_id} className={admin.is_active ? '' : 'is-disabled'}>
                    <div className="garage-admins-person">
                        <span className="garage-admins-avatar" aria-hidden="true">{(label(admin) || '?').slice(0, 1).toUpperCase()}</span>
                        <div>
                            <strong>{admin.full_name || 'Name not recorded'}</strong>
                            <small>{[admin.phone, admin.email].filter(Boolean).join(' · ')}</small>
                            <small>Last sign-in: {when(admin.last_login)}</small>
                        </div>
                        <span className={`garage-admins-state ${admin.is_active ? 'on' : 'off'}`}>{admin.is_active ? 'Active' : 'Disabled'}</span>
                    </div>
                    {confirmRemove === admin.user_id ? <div className="garage-admins-actions garage-admins-confirm">
                        <span>Remove {label(admin)} from this garage? They can no longer sign in here.</span>
                        <button type="button" className="garage-owner-secondary" onClick={() => setConfirmRemove(null)} disabled={!!busy}>Keep</button>
                        <button type="button" className="garage-admins-danger" disabled={!!busy}
                            onClick={() => call(`remove-${admin.user_id}`, `${base}/admins/${admin.user_id}`, { method: 'DELETE' }, `${label(admin)} was removed from ${garageName}.`)}>
                            {busy === `remove-${admin.user_id}` ? 'Removing…' : 'Remove'}</button>
                    </div> : <div className="garage-admins-actions">
                        {admin.is_active
                            ? <button type="button" className="garage-owner-secondary" disabled={!!busy}
                                onClick={() => call(`toggle-${admin.user_id}`, `${base}/admins/${admin.user_id}`, { method: 'PATCH', body: JSON.stringify({ is_active: false }) }, `${label(admin)} is disabled and can no longer sign in.`)}>Disable</button>
                            : <button type="button" className="garage-owner-secondary" disabled={!!busy || !canAdd} title={canAdd ? '' : `Already ${maxAdmins} active administrators`}
                                onClick={() => call(`toggle-${admin.user_id}`, `${base}/admins/${admin.user_id}`, { method: 'PATCH', body: JSON.stringify({ is_active: true }) }, `${label(admin)} can sign in again.`)}>Enable</button>}
                        {admin.is_active && <button type="button" className="garage-owner-secondary" disabled={!!busy} onClick={() => setForm({ mode: 'replace', admin })}>Replace</button>}
                        <button type="button" className="garage-owner-secondary" disabled={!!busy} onClick={() => setForm({ mode: 'password', admin })}>Reset password</button>
                        <button type="button" className="garage-admins-link-danger" disabled={!!busy} onClick={() => setConfirmRemove(admin.user_id)}>Remove</button>
                    </div>}
                </li>)}
            </ul>}

        {form ? <form className="garage-admins-form" onSubmit={submitForm} key={`${form.mode}-${form.admin?.user_id || 'new'}`}>
            <p className="garage-admins-form-title">{form.mode === 'add' ? 'New administrator'
                : form.mode === 'replace' ? `Replace ${label(form.admin)}: they will be disabled when the new administrator is saved`
                    : `New password for ${label(form.admin)}`}</p>
            {form.mode === 'password'
                ? <label>New password<input name="password" type="password" required minLength="10" maxLength="72" autoComplete="new-password" autoFocus /></label>
                : <>
                    <label>Full name<input name="admin_name" required minLength="2" maxLength="150" autoFocus /></label>
                    <label>Mobile number<input name="admin_phone" type="tel" inputMode="tel" required placeholder="0300 1234567" /></label>
                    <label>Email<input name="admin_email" type="email" required /></label>
                    <label>Password<input name="admin_password" type="password" required minLength="10" maxLength="72" autoComplete="new-password" /></label>
                </>}
            <div className="garage-admins-form-actions">
                <button type="button" className="garage-owner-secondary" onClick={() => setForm(null)} disabled={!!busy}>Cancel</button>
                <button className="garage-owner-primary" disabled={!!busy}>{busy ? 'Saving…' : form.mode === 'password' ? 'Set password' : form.mode === 'replace' ? 'Replace administrator' : 'Add administrator'}</button>
            </div>
        </form> : !loading && <div className="garage-admins-footer">
            {canAdd
                ? <button type="button" className="garage-owner-primary" onClick={() => { setError(''); setForm({ mode: 'add' }); }}><span className="material-symbols-outlined">person_add</span>Add administrator</button>
                : <small>This garage has {maxAdmins} active administrators. To bring someone new in, replace or disable one first.</small>}
        </div>}
    </section>;
}
