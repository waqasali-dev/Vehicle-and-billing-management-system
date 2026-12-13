import React, { useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '../config/api';

// Gives an existing customer (from intake) a portal login. The mobile number is
// the login; it starts from the number on the customer's file.
export default function CreateCustomerLoginDialog({ owner, onClose, onCreated }) {
    const [phone, setPhone] = useState(owner.phone_number || '');
    const [email, setEmail] = useState(owner.email_address || '');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const phoneRef = useRef(null);

    useEffect(() => {
        phoneRef.current?.focus();
        const onKey = (event) => { if (event.key === 'Escape' && !saving) onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose, saving]);

    const submit = async (event) => {
        event.preventDefault();
        setError('');
        if (password.length < 6) { setError('The password must be at least 6 characters.'); return; }
        setSaving(true);
        try {
            const res = await fetch(`${API_BASE_URL}/admin/create-user`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    role: 'car_owner',
                    existing_owner_id: owner.owner_id,
                    owner_phone: phone,
                    email: email.trim() || undefined,
                    password,
                    is_active: true,
                }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || 'The login could not be created.');
            onCreated(json);
        } catch (e) {
            setError(e.message);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="modal-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
            <form className="modal-content create-login-dialog" role="dialog" aria-modal="true" aria-labelledby="create-login-title" onSubmit={submit}>
                <div className="modal-header">
                    <div className="modal-title-group">
                        <span className="modal-icon"><span className="material-symbols-outlined">key</span></span>
                        <div>
                            <h3 className="modal-title" id="create-login-title">Create a login for {owner.full_name}</h3>
                            <p className="modal-subtitle">They will sign in with their mobile number to follow repairs, bookings and invoices.</p>
                        </div>
                    </div>
                    <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close" disabled={saving}>
                        <span className="material-symbols-outlined">close</span>
                    </button>
                </div>
                <div className="modal-body create-login-body">
                    {error && <p className="create-login-error" role="alert">{error}</p>}
                    <div className="form-group">
                        <label htmlFor="create-login-phone">Mobile number *</label>
                        <input id="create-login-phone" ref={phoneRef} type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required placeholder="0300 1234567" autoComplete="off" />
                        <small className="create-login-hint">This is the number they sign in with.</small>
                    </div>
                    <div className="form-group">
                        <label htmlFor="create-login-email">Email (optional)</label>
                        <input id="create-login-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" autoComplete="off" />
                    </div>
                    <div className="form-group">
                        <label htmlFor="create-login-password">Password *</label>
                        <div className="create-login-password">
                            <input id="create-login-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} maxLength={72} autoComplete="new-password" placeholder="At least 6 characters" />
                            <button type="button" className="secondary-btn" onClick={() => setShowPassword((v) => !v)}>{showPassword ? 'Hide' : 'Show'}</button>
                        </div>
                        <small className="create-login-hint">If this number already has a login at another garage, it is linked here and keeps its own password.</small>
                    </div>
                </div>
                <div className="modal-footer">
                    <button type="button" className="secondary-btn" onClick={onClose} disabled={saving}>Cancel</button>
                    <button type="submit" className="primary-btn" disabled={saving}>{saving ? 'Creating…' : 'Create login'}</button>
                </div>
            </form>
        </div>
    );
}
