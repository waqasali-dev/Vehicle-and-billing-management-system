import React, { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import './css/Sidebar.css';
import { API_BASE_URL } from '../config/api';

const getInitials = (name) => {
    if (!name) return 'U';
    const parts = name.trim().split(' ');
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

/**
 * Masthead navigation. The component keeps its historical name and props
 * (isOpen / onClose) so every page can keep rendering <Sidebar />, but it now
 * draws a graphite bar across the top: brand, primary sections, a second row
 * for the active section's pages, the quick action and the account menu.
 * On small screens it becomes a full-screen menu.
 */
export default function Sidebar({ isOpen, onClose }) {
    const navigate = useNavigate();
    const location = useLocation();
    const { user, role, isAdmin, isSuperAdmin, isPlatformAdmin, isStaff, isOwner, logout } = useAuth();
    const { openSettingsModal, workshopName, settings } = useCurrency();
    const [logoPreview, setLogoPreview] = useState('');
    const [menuOpen, setMenuOpen] = useState(false);
    const [accountOpen, setAccountOpen] = useState(false);
    const accountRef = useRef(null);

    const drawerOpen = Boolean(isOpen) || menuOpen;

    useEffect(() => {
        let objectUrl = '';
        if (settings?.logo_path && user) fetch(`${API_BASE_URL}/companies/logo`).then((response) => response.ok ? response.blob() : null).then((blob) => {
            if (blob) { objectUrl = URL.createObjectURL(blob); setLogoPreview(objectUrl); }
        }).catch(() => {});
        else setLogoPreview('');
        return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }, [settings?.logo_path, user]);

    useEffect(() => {
        if (!accountOpen) return undefined;
        const onDown = (e) => { if (accountRef.current && !accountRef.current.contains(e.target)) setAccountOpen(false); };
        const onKey = (e) => { if (e.key === 'Escape') setAccountOpen(false); };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
    }, [accountOpen]);

    useEffect(() => {
        document.body.style.overflow = drawerOpen ? 'hidden' : '';
        return () => { document.body.style.overflow = ''; };
    }, [drawerOpen]);

    const closeAll = () => {
        setMenuOpen(false);
        setAccountOpen(false);
        if (onClose) onClose();
    };

    const handleLogout = () => {
        closeAll();
        logout();
        navigate('/login');
    };

    const roleTitle = isAdmin
        ? 'Garage administrator'
        : isSuperAdmin
        ? 'Portfolio owner'
        : isPlatformAdmin
        ? 'Platform administrator'
        : isStaff
        ? 'Workshop staff'
        : isOwner
        ? 'Vehicle owner'
        : 'Guest';

    const roleBadgeClass = isAdmin || isSuperAdmin || isPlatformAdmin
        ? 'role-admin'
        : isStaff
        ? 'role-staff'
        : 'role-owner';

    // Navigation model, grouped into sections
    const groups = useMemo(() => {
        const g = [];
        if (isAdmin) {
            g.push({ id: 'floor', label: 'Shop floor', items: [
                { to: '/dashboard', icon: 'space_dashboard', label: 'Dashboard', end: true },
                { to: '/work-orders', icon: 'build', label: 'Work orders' },
                { to: '/scheduling', icon: 'calendar_month', label: 'Scheduling', end: true },
                { to: '/staff/dashboard', icon: 'engineering', label: 'Staff hub', end: true },
                { to: '/inventory', icon: 'inventory_2', label: 'Inventory', end: true },
            ] });
            g.push({ id: 'customers', label: 'Customers', items: [
                { to: '/owners', icon: 'group', label: 'Owners', end: true },
                { to: '/owner/cars', icon: 'directions_car', label: 'Owner cars', end: true },
                { to: '/invoices', icon: 'receipt_long', label: 'Invoices', end: true },
                { to: '/referrals', icon: 'redeem', label: 'Referrals', end: true },
            ] });
            g.push({ id: 'team', label: 'Team', items: [
                { to: '/staff', icon: 'badge', label: 'Staff directory', end: true },
                { to: '/users', icon: 'admin_panel_settings', label: 'Users and roles', end: true },
                { to: '/audit-log', icon: 'history', label: 'Audit log', end: true },
            ] });
            g.push({ id: 'insight', label: 'Insights', items: [
                { to: '/reports', icon: 'monitoring', label: 'Reports', end: true },
                { to: '/expenses', icon: 'payments', label: 'Expenses', end: true },
                { to: '/ai-reports', icon: 'auto_awesome', label: 'AI reports', end: true },
            ] });
        }
        if (isSuperAdmin) {
            g.push({ id: 'portfolio', label: 'Portfolio', items: [
                { to: '/owner/dashboard', icon: 'domain', label: 'My garages', end: true },
                { to: '/reports', icon: 'monitoring', label: 'Reports', end: true },
                { to: '/expenses', icon: 'payments', label: 'Expenses', end: true },
                { to: '/company-settings', icon: 'business', label: 'Company profile', end: true },
            ] });
        }
        if (isStaff) {
            g.push({ id: 'staff', label: 'Workshop', items: [
                { to: '/staff/dashboard', icon: 'engineering', label: 'My jobs', end: true },
                { to: '/staff/schedules', icon: 'calendar_month', label: 'Schedules', end: true },
                { to: '/inventory', icon: 'inventory_2', label: 'Parts', end: true },
            ] });
        }
        if (isOwner) {
            g.push({ id: 'owner', label: 'My garage', items: [
                { to: '/owner/cars', icon: 'directions_car', label: 'My cars', end: true },
                { to: '/owner/cars?book=true', icon: 'event_available', label: 'Book a service' },
                { to: '/invoices', icon: 'receipt_long', label: 'Invoices', end: true },
                { to: '/ai-reports', icon: 'auto_awesome', label: 'Car advisor', end: true },
            ] });
        }
        if (user && !isAdmin && !isSuperAdmin) {
            const last = g[g.length - 1];
            const item = { to: '/referrals', icon: 'redeem', label: 'Referrals', end: true };
            if (last) last.items.push(item); else g.push({ id: 'ref', label: 'Referrals', items: [item] });
        }
        if (isPlatformAdmin) {
            g.push({ id: 'platform', label: 'Platform', items: [
                { to: '/platform', icon: 'shield_person', label: 'Platform control', end: true },
            ] });
        }
        if (!user) {
            g.push({ id: 'guest', label: 'Account', items: [{ to: '/login', icon: 'login', label: 'Sign in', end: true }] });
        }
        return g;
    }, [isAdmin, isSuperAdmin, isStaff, isOwner, isPlatformAdmin, user]);

    const isItemActive = (to, end) => {
        if (to.includes('?')) {
            const [targetPath, targetSearch] = to.split('?');
            return location.pathname === targetPath && location.search === `?${targetSearch}`;
        }
        if (to === '/owner/cars' && location.search.includes('book=true')) return false;
        if (end) return location.pathname === to;
        return location.pathname === to || location.pathname.startsWith(`${to}/`);
    };

    // Small role sets show one flat row; larger ones get section tabs plus a page row
    const allItems = groups.flatMap((g) => g.items);
    const grouped = allItems.length > 7;
    const activeGroup = groups.find((g) => g.items.some((i) => isItemActive(i.to, i.end)))
        || (location.pathname.startsWith('/work-orders') ? groups.find((g) => g.id === 'floor') : null)
        || (location.pathname.startsWith('/owners') ? groups.find((g) => g.id === 'customers') : null)
        || (location.pathname.startsWith('/staff/') && isAdmin ? groups.find((g) => g.id === 'team') : null)
        || (location.pathname === '/intake' ? groups[0] : null)
        || groups[0];

    useEffect(() => {
        const offset = grouped ? 'calc(var(--masthead-h) + var(--subnav-h))' : 'var(--masthead-h)';
        document.documentElement.style.setProperty('--nav-offset', offset);
    }, [grouped]);

    // The browser tab names the open page too
    const activeItem = allItems.find((i) => isItemActive(i.to, i.end));
    const pageTitle = [activeItem?.label, workshopName].filter(Boolean).join(' · ');
    useEffect(() => {
        if (user && pageTitle) document.title = pageTitle;
    }, [user, pageTitle]);

    const renderLink = (item, className = 'nav-item') => {
        const active = isItemActive(item.to, item.end);
        return (
            <NavLink
                key={`${className}-${item.to}`}
                to={item.to}
                end={item.end}
                onClick={closeAll}
                className={() => `${className} ${active ? 'active' : ''}`}
                aria-current={active ? 'page' : undefined}
            >
                <span className="material-symbols-outlined">{item.icon}</span>
                <span className="nav-label">{item.label}</span>
            </NavLink>
        );
    };

    const quickAction = (isAdmin || isStaff)
        ? { to: '/intake', icon: 'add', label: 'Vehicle intake', title: 'Check a new vehicle into the workshop' }
        : isOwner
        ? { to: '/owner/cars?book=true', icon: 'event_available', label: 'Book service', title: 'Book a workshop appointment' }
        : null;

    const brand = (
        <div className="mast-brand" onClick={() => { closeAll(); navigate('/'); }} role="link" tabIndex={0}
             onKeyDown={(e) => { if (e.key === 'Enter') { closeAll(); navigate('/'); } }}>
            <span className="mast-mark">
                {logoPreview
                    ? <img src={logoPreview} alt="Garage logo" />
                    : <span className="material-symbols-outlined">car_repair</span>}
            </span>
            <span className="mast-brand-text">
                <span className="mast-brand-name">{workshopName || 'Garage workshop'}</span>
                <span className="mast-brand-role">{roleTitle}</span>
            </span>
        </div>
    );

    return (
        <>
            <header className={`masthead ${grouped ? 'is-grouped' : ''}`}>
                <div className="mast-row">
                    {brand}

                    <nav className="mast-primary" aria-label="Main">
                        {grouped
                            ? groups.map((g) => (
                                <button
                                    key={g.id}
                                    type="button"
                                    className={`mast-section ${activeGroup && activeGroup.id === g.id ? 'active' : ''}`}
                                    onClick={() => navigate(g.items[0].to)}
                                >
                                    {g.label}
                                </button>
                            ))
                            : allItems.map((item) => renderLink(item, 'mast-link'))}
                    </nav>

                    <div className="mast-actions">
                        {isAdmin && (
                            <button type="button" className="mast-icon" onClick={openSettingsModal} title="Workshop settings: tax rate, currency and hours" aria-label="Workshop settings">
                                <span className="material-symbols-outlined">tune</span>
                            </button>
                        )}
                        {quickAction && (
                            <NavLink to={quickAction.to} onClick={closeAll} className="mast-cta" title={quickAction.title}>
                                <span className="material-symbols-outlined">{quickAction.icon}</span>
                                <span>{quickAction.label}</span>
                            </NavLink>
                        )}

                        {user ? (
                            <div className="mast-account" ref={accountRef}>
                                <button type="button" className={`mast-avatar ${roleBadgeClass}`} onClick={() => setAccountOpen((v) => !v)} aria-expanded={accountOpen} aria-label="Account menu">
                                    {getInitials(user.full_name || user.email || user.phone)}
                                </button>
                                {accountOpen && (
                                    <div className="mast-account-menu" role="menu">
                                        <div className="mast-account-head">
                                            <span className="mast-account-name">{user.full_name || 'Signed in'}</span>
                                            <span className="mast-account-email">{user.email || user.phone}</span>
                                            <span className={`mast-role-tag ${roleBadgeClass}`}>{(role || 'user').replace('_', ' ')}</span>
                                        </div>
                                        {isAdmin && (
                                            <button type="button" className="mast-menu-item" onClick={() => { setAccountOpen(false); openSettingsModal(); }}>
                                                <span className="material-symbols-outlined">tune</span>Workshop settings
                                            </button>
                                        )}
                                        <button type="button" className="mast-menu-item danger" onClick={handleLogout}>
                                            <span className="material-symbols-outlined">logout</span>Sign out
                                        </button>
                                    </div>
                                )}
                            </div>
                        ) : (
                            <button type="button" className="mast-link" onClick={handleLogout}>
                                <span className="material-symbols-outlined">login</span><span className="nav-label">Sign in</span>
                            </button>
                        )}

                        <button type="button" className="mast-burger" aria-label="Open menu" aria-expanded={drawerOpen} onClick={() => setMenuOpen(true)}>
                            <span className="material-symbols-outlined">menu</span>
                        </button>
                    </div>
                </div>

                {grouped && activeGroup && (
                    <div className="mast-subrow">
                        <nav className="mast-subnav" aria-label={`${activeGroup.label} pages`}>
                            {activeGroup.items.map((item) => renderLink(item, 'mast-sublink'))}
                        </nav>
                    </div>
                )}
            </header>

            {/* Small screens: full-screen menu */}
            {drawerOpen && (
                <div className="mast-drawer" role="dialog" aria-modal="true" aria-label="Menu">
                    <div className="mast-drawer-top">
                        {brand}
                        <button type="button" className="mast-burger is-close" aria-label="Close menu" onClick={closeAll}>
                            <span className="material-symbols-outlined">close</span>
                        </button>
                    </div>
                    <div className="mast-drawer-body">
                        {quickAction && (
                            <NavLink to={quickAction.to} onClick={closeAll} className="mast-cta is-block">
                                <span className="material-symbols-outlined">{quickAction.icon}</span>
                                <span>{quickAction.label}</span>
                            </NavLink>
                        )}
                        {groups.map((g) => (
                            <div key={g.id} className="mast-drawer-group">
                                <span className="mast-drawer-label">{g.label}</span>
                                {g.items.map((item) => renderLink(item, 'nav-item'))}
                            </div>
                        ))}
                        {isAdmin && (
                            <div className="mast-drawer-group">
                                <span className="mast-drawer-label">Workshop</span>
                                <button type="button" className="nav-item" onClick={() => { closeAll(); openSettingsModal(); }}>
                                    <span className="material-symbols-outlined">tune</span>
                                    <span className="nav-label">Workshop settings</span>
                                </button>
                            </div>
                        )}
                    </div>
                    {user && (
                        <div className="mast-drawer-foot">
                            <div className="mast-drawer-user">
                                <span className={`mast-avatar ${roleBadgeClass}`}>{getInitials(user.full_name || user.email || user.phone)}</span>
                                <span className="mast-drawer-user-text">
                                    <span className="mast-account-name">{user.full_name || 'Signed in'}</span>
                                    <span className="mast-account-email">{user.email || user.phone}</span>
                                </span>
                            </div>
                            <button type="button" className="logout-btn-action" onClick={handleLogout}>
                                <span className="material-symbols-outlined">logout</span>
                                <span>Sign out</span>
                            </button>
                        </div>
                    )}
                </div>
            )}
        </>
    );
}
