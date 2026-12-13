import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import './css/StaffLogin.css';
import { API_BASE_URL } from '../config/api';

const DEMO_ACCOUNTS = [
    {
        roleKey: 'admin',
        roleBadge: 'ADMINISTRATOR',
        badgeColor: 'var(--info)',
        badgeBg: 'rgba(30, 100, 180, 0.08)',
        icon: 'admin_panel_settings',
        name: 'System Admin',
        email: 'admin@precision.garage',
        password: 'admin123',
        description: 'Full garage control, inventory, invoices, telemetry & user management.',
    },
    {
        roleKey: 'staff',
        roleBadge: 'MASTER TECHNICIAN',
        badgeColor: 'var(--warning)',
        badgeBg: 'rgba(214, 150, 20, 0.10)',
        icon: 'construction',
        name: 'Marcus Vance',
        email: 'marcus@gmail.com',
        password: 'password123',
        description: 'Live job cards, vehicle diagnostics, repair timers & bay tasks.',
    },
    {
        roleKey: 'owner',
        roleBadge: 'CAR OWNER',
        badgeColor: 'var(--success)',
        badgeBg: 'rgba(29, 122, 85, 0.09)',
        icon: 'directions_car',
        name: 'Kashif Ali (VIP)',
        email: 'kashinat@gmail.com',
        password: 'password123',
        description: 'Real-time vehicle repair timeline, service history & digital receipts.',
    },
];

const showDemoLogins = process.env.REACT_APP_SHOW_DEMO_LOGINS !== 'false';

export default function StaffLogin() {
    const navigate = useNavigate();
    const { login } = useAuth();
    const [formData, setFormData] = useState({
        email: '',
        password: '',
    });
    const [isLoading, setIsLoading] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');
    const [isDemoModalOpen, setIsDemoModalOpen] = useState(false);

    const handleChange = (e) => {
        const { name, value } = e.target;
        setFormData((prev) => ({
            ...prev,
            [name]: value,
        }));
        if (errorMsg) setErrorMsg('');
    };

    const performLogin = async (emailToUse, passwordToUse) => {
        setIsLoading(true);
        setErrorMsg('');

        try {
            const res = await fetch(`${API_BASE_URL}/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: emailToUse.trim(),
                    password: passwordToUse,
                }),
            });

            let json = null;
            try {
                json = await res.json();
            } catch (_) {
                json = null;
            }

            if (!res.ok || !json?.success) {
                const fallbackMsg = res.status >= 502
                    ? `Authentication server temporarily unavailable (HTTP ${res.status}). If deployed on Render, it may be waking up—please retry.`
                    : 'Authentication failed. Please check your credentials.';
                setErrorMsg(json?.error || fallbackMsg);
                setIsLoading(false);
                return;
            }

            // Save user and token in AuthContext & LocalStorage
            login(json.user, json.token);

            // Role-based Redirection
            const membershipRole = (json.user.membership_role || json.user.memberships?.find((item) => item.is_default)?.role || '').toLowerCase();
            const rawRole = (json.user.role || '').toLowerCase();
            if (json.user.is_platform_admin) {
                navigate('/platform', { replace: true });
            } else if (json.user.is_super_admin || membershipRole === 'owner') {
                navigate('/owner/dashboard', { replace: true });
            } else if (membershipRole === 'company_admin' || rawRole === 'admin') {
                navigate('/dashboard', { replace: true });
            } else if (membershipRole === 'staff' || rawRole === 'staff') {
                navigate('/staff/dashboard', { replace: true });
            } else if (rawRole === 'car_owner' || rawRole === 'owner') {
                navigate('/owner/cars', { replace: true });
            } else {
                navigate('/dashboard', { replace: true });
            }
        } catch (err) {
            console.error('Login network error:', err);
            setErrorMsg('Unable to connect to garage authentication server.');
        } finally {
            setIsLoading(false);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        performLogin(formData.email, formData.password);
    };

    const handleSelectDemoAccount = (acc, autoSubmit = true) => {
        setFormData({
            email: acc.email,
            password: acc.password,
        });
        setIsDemoModalOpen(false);

        if (autoSubmit) {
            performLogin(acc.email, acc.password);
        }
    };

    return (
        <div className="login-wrapper">
            <div className="login-shell">
                <section className="login-story" aria-label="Precision Garage platform">
                    <div className="login-story-brand"><div className="brand-icon"><span className="material-symbols-outlined">car_repair</span></div><span>Precision Garage</span></div>
                    <div className="login-story-copy" data-enter><span className="login-eyebrow">Garage operations platform</span><h1>Your whole workshop, working as one.</h1><p>Keep service work, parts, people and customer updates moving together from one clear workspace.</p></div>
                    <div className="login-board" aria-hidden="true">
                        <div className="login-board-head"><span className="login-live-dot" /><span>Shop floor</span><span className="login-board-time">Today</span></div>
                        <div className="login-board-row"><span className="lb-bay">B1</span><div className="lb-main"><strong>2021 Ford Ranger</strong><small>Brake pads and rotors</small></div><span className="lb-pill lb-progress">In progress</span><span className="lb-bar"><i /></span></div>
                        <div className="login-board-row"><span className="lb-bay">B3</span><div className="lb-main"><strong>2020 Honda CR-V</strong><small>Diagnostics, engine light</small></div><span className="lb-pill lb-diag">Diagnosed</span></div>
                        <div className="login-board-row"><span className="lb-bay">B4</span><div className="lb-main"><strong>2022 BMW 330i</strong><small>Annual service</small></div><span className="lb-pill lb-ready">Ready for pickup</span></div>
                    </div>
                    <div className="login-feature-list">
                        <article><span className="material-symbols-outlined">build</span><div><strong>Service work, organized</strong><small>Track every job from check-in to handover.</small></div></article>
                        <article><span className="material-symbols-outlined">inventory_2</span><div><strong>Parts within reach</strong><small>Know what is in stock before the work begins.</small></div></article>
                        <article><span className="material-symbols-outlined">groups</span><div><strong>One team, one view</strong><small>Admins, staff and owners each get the right workspace.</small></div></article>
                    </div>
                </section>

                {/* Main Login Card */}
                <main className="login-card">
                <header className="login-header">
                    <span className="login-card-eyebrow">Secure workspace access</span>
                    <h2 className="brand-title">Welcome back</h2>
                    <p className="brand-subtitle">Sign in to continue to your garage portal.</p>
                </header>

                {/* Error Notice */}
                {errorMsg && (
                    <div className="login-error-notice">
                        <span className="material-symbols-outlined icon-sm">warning</span>
                        <span>{errorMsg}</span>
                    </div>
                )}

                {/* Login Form */}
                <form className="login-form" onSubmit={handleSubmit}>
                    {/* Email / Username */}
                    <div className="form-group">
                        <label htmlFor="email">
                            <span className="material-symbols-outlined icon-sm">badge</span>
                            Email address
                        </label>
                        <input
                            type="email"
                            id="email"
                            name="email"
                            placeholder="you@yourgarage.com"
                            value={formData.email}
                            onChange={handleChange}
                            required
                            autoComplete="username"
                        />
                    </div>

                    {/* Password */}
                    <div className="form-group">
                        <div className="label-wrapper">
                            <label htmlFor="password">
                                <span className="material-symbols-outlined icon-sm">lock</span>
                                Password
                            </label>
                        </div>
                        <input
                            type="password"
                            id="password"
                            name="password"
                            placeholder="••••••••"
                            value={formData.password}
                            onChange={handleChange}
                            required
                            autoComplete="current-password"
                        />
                    </div>

                    {/* Submit Action */}
                    <button type="submit" className="submit-btn" disabled={isLoading}>
                        <span className={`material-symbols-outlined icon-sm ${isLoading ? 'login-spin' : ''}`}>
                            {isLoading ? 'sync' : 'login'}
                        </span>
                        <span>{isLoading ? 'Signing you in…' : 'Sign in'}</span>
                    </button>
                </form>
                <div className="login-signup"><span>Own a garage?</span><Link to="/signup">Create your garage account <span aria-hidden="true">→</span></Link></div>

                {/* Technical Footer */}
                <footer className="login-footer">
                    <p>One sign-in opens the right workspace for your role.</p>
                </footer>
            </main>
            </div>

            {/* ==================================================== */}
            {/* FLOATING QUICK DEMO LOGINS BUTTON & POPUP WIDGET     */}
            {/* ==================================================== */}
            {showDemoLogins && (
            <aside className="demo-floating-container" aria-label="Demo Quick Access">
                <button
                    type="button"
                    className={`demo-fab-btn ${isDemoModalOpen ? 'active' : ''}`}
                    onClick={() => setIsDemoModalOpen(!isDemoModalOpen)}
                    title="Quick Demo Accounts"
                >
                    <span className="demo-fab-pulse"></span>
                    <span className="material-symbols-outlined demo-fab-icon">bolt</span>
                    <span className="demo-fab-text">Quick Demo Logins</span>
                </button>

                {isDemoModalOpen && (
                    <div className="demo-popover animate-fade-in">
                        <div className="demo-popover-header">
                            <div className="demo-popover-title">
                                <span className="material-symbols-outlined text-yellow">key</span>
                                <div>
                                    <h3>Demo Credentials</h3>
                                    <p>Select any role to autofill & log in immediately</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="demo-close-btn"
                                onClick={() => setIsDemoModalOpen(false)}
                                aria-label="Close"
                            >
                                <span className="material-symbols-outlined">close</span>
                            </button>
                        </div>

                        <div className="demo-cards-list">
                            {DEMO_ACCOUNTS.map((acc) => (
                                <div
                                    key={acc.roleKey}
                                    className="demo-account-card"
                                    onClick={() => handleSelectDemoAccount(acc, true)}
                                >
                                    <div className="demo-card-top">
                                        <div
                                            className="demo-role-badge"
                                            style={{
                                                color: acc.badgeColor,
                                                backgroundColor: acc.badgeBg,
                                                borderColor: acc.badgeColor,
                                            }}
                                        >
                                            <span className="material-symbols-outlined icon-xs">{acc.icon}</span>
                                            <span>{acc.roleBadge}</span>
                                        </div>
                                        <span className="demo-1click-label">
                                            1-Click Login →
                                        </span>
                                    </div>

                                    <div className="demo-card-body">
                                        <div className="demo-account-name">{acc.name}</div>
                                        <div className="demo-account-email font-mono">{acc.email}</div>
                                        <div className="demo-account-desc">{acc.description}</div>
                                    </div>
                                </div>
                            ))}
                        </div>

                        <div className="demo-popover-footer">
                            <span>Password for all demo accounts: <code>admin123</code> / <code>password123</code></span>
                        </div>
                    </div>
                )}
            </aside>
            )}
        </div>
    );
}
