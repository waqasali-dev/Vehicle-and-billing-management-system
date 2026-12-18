import React, { useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '../config/api';

const plural = (n, one, many) => `${Number(n).toLocaleString()} ${Number(n) === 1 ? one : many}`;

// Deleting a garage takes three deliberate steps: read what happens (the
// server lists what is in the way), type the garage's name, enter the password.
export default function DeleteGarageDialog({ garage, onClose, onDeleted }) {
    const [check, setCheck] = useState(null);
    const [name, setName] = useState('');
    const [password, setPassword] = useState('');
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState('');
    const cancelRef = useRef(null);
    const url = `${API_BASE_URL}/portfolio/garages/${garage.garage_id}`;

    useEffect(() => {
        let cancelled = false;
        fetch(`${url}/deletion`).then(async (res) => {
            const data = await res.json().catch(() => ({}));
            if (cancelled) return;
            if (res.ok) setCheck(data); else setError(data.error || 'This garage could not be checked. Try again.');
        }).catch(() => { if (!cancelled) setError('This garage could not be checked. Check your connection and try again.'); });
        return () => { cancelled = true; };
    }, [url]);

    useEffect(() => { cancelRef.current?.focus(); }, []);
    useEffect(() => {
        const onKey = (event) => { if (event.key === 'Escape' && !deleting) onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose, deleting]);

    const nameMatches = name.trim() === String(garage.display_name).trim();

    const submit = async (event) => {
        event.preventDefault();
        if (!nameMatches || !password || deleting) return;
        setError(''); setDeleting(true);
        try {
            const res = await fetch(url, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm_name: name.trim(), password }) });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                if (data.blockers) setCheck(data);
                if (data.field === 'password') setPassword('');
                throw new Error(data.error || 'The garage could not be deleted.');
            }
            onDeleted(garage);
        } catch (e) { setError(e.message); setDeleting(false); }
    };

    const team = check ? Number(check.admins) + Number(check.staff) : 0;

    return <div className="modal-overlay" role="presentation">
        <form className="modal-content delete-garage-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-garage-title" onSubmit={submit}>
            <div className="modal-header">
                <div className="modal-title-group"><div>
                    <h3 className="modal-title" id="delete-garage-title">Delete {garage.display_name}?</h3>
                    <p className="modal-subtitle">Garage #{garage.garage_id}{garage.address ? ` · ${garage.address}` : ''}</p>
                </div></div>
                <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close" disabled={deleting}><span className="material-symbols-outlined">close</span></button>
            </div>
            <div className="modal-body delete-garage-body">
                {error && <p className="delete-garage-error" role="alert">{error}</p>}
                {!check ? !error && <p>Checking this garage…</p> : !check.can_delete ? <>
                    <p><strong>This garage can't be deleted yet.</strong></p>
                    <ul>{check.blockers.map((text) => <li key={text}>{text}</li>)}</ul>
                </> : <>
                    <p><strong>You can't undo this yourself.</strong> When you delete it:</p>
                    <ul>
                        <li>It disappears from your garages, and customers can no longer book there.</li>
                        {team > 0 && <li>{plural(team, 'person', 'people')} ({plural(check.admins, 'admin', 'admins')}, {plural(check.staff, 'staff member', 'staff members')}) can no longer sign in to it.</li>}
                        {Number(check.parts_in_stock) > 0 && <li>{plural(check.parts_in_stock, 'part', 'parts')} in stock can no longer be used.</li>}
                        {Number(check.unpaid_invoices) > 0 && <li className="delete-garage-warn">{plural(check.unpaid_invoices, 'invoice is', 'invoices are')} still unpaid. You will not be able to mark {Number(check.unpaid_invoices) === 1 ? 'it' : 'them'} as paid afterwards.</li>}
                        <li>Past invoices, customers' service history and reports are kept.</li>
                    </ul>
                    <label><span>Type <b>{garage.display_name}</b> to confirm</span><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" spellCheck={false} disabled={deleting} /></label>
                    <label>Your password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={72} autoComplete="current-password" disabled={deleting} /></label>
                </>}
            </div>
            <div className="modal-footer">
                <button type="button" ref={cancelRef} className="garage-owner-secondary" onClick={onClose} disabled={deleting}>{check && !check.can_delete ? 'Close' : 'Keep garage'}</button>
                {check?.can_delete && <button type="submit" className="garage-admins-danger" disabled={!nameMatches || !password || deleting}>{deleting ? 'Deleting…' : 'Delete garage'}</button>}
            </div>
        </form>
    </div>;
}
