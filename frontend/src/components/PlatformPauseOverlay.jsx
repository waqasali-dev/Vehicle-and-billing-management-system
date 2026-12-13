import React, { useEffect, useState } from 'react';
import { API_BASE_URL } from '../config/api';
import { useAuth } from '../context/AuthContext';
import './css/SystemScreens.css';
import './css/StyledLoading.css';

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
    return (
        <div className="sys-screen is-overlay" role="alertdialog" aria-modal="true" aria-label="Platform maintenance">
            <div className="sys-panel">
                <span className="sys-mark"><span className="material-symbols-outlined">construction</span></span>
                <span className="sys-eyebrow">Scheduled maintenance</span>
                <h1 className="sys-title">Service is paused for now</h1>
                <p className="sys-text">{paused}</p>
                <span className="sys-wait"><span className="ld-gauge"><span className="ld-gauge-bar" /></span>This page reopens on its own when service resumes.</span>
            </div>
        </div>
    );
}
