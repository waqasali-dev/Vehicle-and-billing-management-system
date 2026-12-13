import React, { useEffect, useState } from 'react';
import { API_BASE_URL } from '../config/api';
import { useAuth } from '../context/AuthContext';

export default function PlatformPauseOverlay() {
    const { user } = useAuth();
    const [paused, setPaused] = useState(null);
    useEffect(() => {
        let active = true;
        const refresh = async () => {
            try {
                const response = await fetch(`${API_BASE_URL}/health`);
                const state = await response.json();
                if (active) setPaused(state.platform_enabled === false ? (state.maintenance_message || 'The service is temporarily paused. Please try again soon.') : null);
            } catch (_) {}
        };
        refresh();
        const timer = window.setInterval(refresh, 5000);
        return () => { active = false; window.clearInterval(timer); };
    }, []);
    if (!paused || user?.is_platform_admin) return null;
    return <div role="alertdialog" aria-modal="true" aria-label="Platform maintenance" style={{ position: 'fixed', inset: 0, zIndex: 99999, display: 'grid', placeItems: 'center', padding: 24, background: 'rgba(22, 26, 23, 0.42)', color: '#1D221F', textAlign: 'center' }}>
        <section style={{ maxWidth: 520 }}><span className="material-symbols-outlined" style={{ fontSize: 54 }}>construction</span><h1>Service temporarily paused</h1><p>{paused}</p><p style={{ opacity: .7 }}>This page will reopen automatically when service resumes.</p></section>
    </div>;
}
