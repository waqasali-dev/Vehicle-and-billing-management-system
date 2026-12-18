import React, { useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '../config/api';
import { cleanPortalSlugInput, portalAffix, portalHost, portalSlugHint, portalUrl } from '../config/portal';
import './css/PortalSlug.css';

// Suggest a slug from a company name: "Kashif's Workshop" -> "kashifs-workshop".
export const suggestPortalSlug = (name) => String(name || '')
    .toLowerCase().normalize('NFKD').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

// Input for a company's portal address, with a live availability check.
// onStatus receives 'idle' | 'checking' | 'available' | 'unavailable'.
const protocolLabel = (typeof window !== 'undefined' ? window.location.protocol : 'http:') + '\u002F\u002F';

export function PortalSlugField({ value, onChange, onStatus, id = 'portal-slug', label = 'Portal address', required = true, autoFocus = false }) {
    const [state, setState] = useState({ status: 'idle', message: '' });
    const latest = useRef('');
    const statusRef = useRef(onStatus);
    statusRef.current = onStatus;

    useEffect(() => {
        const slug = value || '';
        latest.current = slug;
        if (slug.length < 3) {
            setState({ status: 'idle', message: '' });
            statusRef.current?.('idle');
            return undefined;
        }
        setState({ status: 'checking', message: '' });
        statusRef.current?.('checking');
        const timer = setTimeout(async () => {
            try {
                const res = await fetch(`${API_BASE_URL}/public/portal-slugs/check?slug=${encodeURIComponent(slug)}`);
                const json = await res.json();
                if (latest.current !== slug) return;
                const next = json.available ? { status: 'available', message: 'This address is free.' } : { status: 'unavailable', message: json.message || 'This address is not available.' };
                setState(next);
                statusRef.current?.(next.status);
            } catch (_) {
                if (latest.current !== slug) return;
                setState({ status: 'idle', message: 'Could not check the address right now.' });
                statusRef.current?.('idle');
            }
        }, 350);
        return () => clearTimeout(timer);
    }, [value]);

    return (
        <div className={`pslug-field is-${state.status}`}>
            <label htmlFor={id}>{label}{required && <i aria-hidden="true">*</i>}</label>
            <div className="pslug-input">
                <span className="pslug-affix">{protocolLabel}</span>
                <input
                    id={id}
                    value={value}
                    onChange={(event) => onChange(cleanPortalSlugInput(event.target.value))}
                    placeholder="kashi"
                    required={required}
                    minLength={3}
                    maxLength={40}
                    pattern="[a-z0-9][a-z0-9-]{1,38}[a-z0-9]"
                    autoComplete="off"
                    spellCheck={false}
                    autoFocus={autoFocus}
                    aria-describedby={`${id}-help`}
                />
                {portalAffix() && <span className="pslug-affix">{portalAffix()}</span>}
            </div>
            <small id={`${id}-help`} className="pslug-help" aria-live="polite">
                {state.status === 'checking' && 'Checking…'}
                {(state.status === 'available' || state.status === 'unavailable') && state.message}
                {state.status === 'idle' && (state.message || `${portalSlugHint} It cannot be changed later.`)}
            </small>
            {value && value.length >= 3 && state.status === 'available' && <small className="pslug-preview">Your team and customers will sign in at <strong>{portalHost(value)}</strong></small>}
        </div>
    );
}

// Shows a company's portal address, or lets an owner / admin set it once.
// saveUrl is the PUT endpoint; onSaved(slug) is called after it is set.
export function PortalAddressPanel({ slug, saveUrl, canSet = true, companyName, onSaved, compact = false }) {
    const [draft, setDraft] = useState(() => suggestPortalSlug(companyName));
    const [status, setStatus] = useState('idle');
    const [confirming, setConfirming] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [copied, setCopied] = useState(false);

    useEffect(() => { if (!slug) setDraft(suggestPortalSlug(companyName)); }, [companyName, slug]);

    if (slug) {
        const url = portalUrl(slug);
        const copy = async () => {
            try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch (_) {}
        };
        return (
            <div className={`pslug-panel is-set${compact ? ' is-compact' : ''}`}>
                <div className="pslug-set-row">
                    <span className="material-symbols-outlined pslug-lock" aria-hidden="true">lock</span>
                    <a className="pslug-link" href={url} target="_blank" rel="noreferrer">{portalHost(slug)}</a>
                    <button type="button" className="pslug-copy" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
                </div>
                <small className="pslug-help">Staff, administrators and customers sign in at this address. It is permanent and cannot be changed.</small>
            </div>
        );
    }

    if (!canSet) {
        return <div className={`pslug-panel${compact ? ' is-compact' : ''}`}><small className="pslug-help">This garage has no portal address yet. Ask the owner or an administrator to set one.</small></div>;
    }

    const save = async () => {
        setSaving(true); setError('');
        try {
            const res = await fetch(saveUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ portal_slug: draft }) });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || 'The portal address could not be saved.');
            setConfirming(false);
            onSaved?.(json.portal_slug);
        } catch (e) {
            setError(e.message);
            setConfirming(false);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className={`pslug-panel${compact ? ' is-compact' : ''}`}>
            <PortalSlugField value={draft} onChange={(v) => { setDraft(v); setConfirming(false); }} onStatus={setStatus} id={`portal-slug-${saveUrl.length}`} />
            {error && <p className="pslug-error" role="alert">{error}</p>}
            {!confirming ? (
                <button type="button" className="pslug-save" disabled={status !== 'available'} onClick={() => setConfirming(true)}>Set portal address</button>
            ) : (
                <div className="pslug-confirm" role="alertdialog" aria-label="Confirm portal address">
                    <p><strong>{portalHost(draft)}</strong> will be permanent. You will not be able to change it later.</p>
                    <div className="pslug-confirm-actions">
                        <button type="button" className="pslug-cancel" onClick={() => setConfirming(false)} disabled={saving}>Go back</button>
                        <button type="button" className="pslug-save" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Yes, set it'}</button>
                    </div>
                </div>
            )}
        </div>
    );
}
