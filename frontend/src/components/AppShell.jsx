import React, { useState } from 'react';
import Sidebar from './Sidebar';
import '../styles/AppShell.css';

// Shared page frame (sidebar + content column) for pages that do not build their own layout.
export default function AppShell({ title, children }) {
    const [sidebarOpen, setSidebarOpen] = useState(false);
    return (
        <div className="app-shell">
            <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
            <div className="app-shell-content">
                <header className="app-shell-topbar">
                    <button type="button" className="mobile-menu-btn" aria-label="Open menu" onClick={() => setSidebarOpen(true)}>
                        <span className="material-symbols-outlined">menu</span>
                    </button>
                    {title && <span className="app-shell-title">{title}</span>}
                </header>
                {children}
            </div>
        </div>
    );
}
