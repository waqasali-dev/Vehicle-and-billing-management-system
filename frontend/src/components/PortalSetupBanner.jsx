import React, { useEffect, useState } from 'react';
import { API_BASE_URL } from '../config/api';
import { PortalAddressPanel } from './PortalSlugField';
import './css/PortalSlug.css';

// Shown to a garage's owner or administrator until the garage has a portal address.
export default function PortalSetupBanner() {
    const [portal, setPortal] = useState(null);
    const [justSet, setJustSet] = useState('');

    useEffect(() => {
        let cancelled = false;
        fetch(`${API_BASE_URL}/companies/portal`)
            .then((res) => (res.ok ? res.json() : null))
            .then((json) => { if (!cancelled && json?.portal) setPortal(json.portal); })
            .catch(() => {});
        return () => { cancelled = true; };
    }, []);

    if (!portal) return null;
    if (portal.portal_slug && !justSet) return null;
    if (!portal.portal_slug && !portal.can_set) return null;

    return (
        <section className="pslug-banner" aria-label="Garage portal address">
            <span className="pslug-banner-icon"><span className="material-symbols-outlined">language</span></span>
            <div>
                <h3>{justSet ? 'Your garage portal is live' : 'Give your garage its own sign-in address'}</h3>
                <p>{justSet
                    ? 'Share this link with your team and customers. They sign in here to reach this garage.'
                    : `Staff, administrators and customers of ${portal.display_name} will sign in at this address. Choose carefully: it cannot be changed later.`}</p>
                <PortalAddressPanel
                    slug={justSet || null}
                    saveUrl={`${API_BASE_URL}/companies/portal`}
                    companyName={portal.display_name}
                    onSaved={(slug) => { setJustSet(slug); setPortal((current) => ({ ...current, portal_slug: slug })); }}
                    compact
                />
            </div>
        </section>
    );
}
