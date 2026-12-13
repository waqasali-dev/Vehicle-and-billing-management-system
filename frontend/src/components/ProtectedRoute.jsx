import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import StyledLoading from './StyledLoading';

export default function ProtectedRoute({ children, allowedRoles }) {
    const { isAuthenticated, role, loading } = useAuth();
    const location = useLocation();

    if (loading) {
        return (
            <div style={{
                minHeight: '100vh',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: 'var(--bg-olive-dark, #F4F1EC)',
            }}>
                <StyledLoading
                    message="VERIFYING WORKSHOP SESSION..."
                    subtitle="Checking authentication and portal permissions"
                    icon="verified_user"
                    badge="Auth Check"
                    variant="fullscreen"
                    size="lg"
                />
            </div>
        );
    }

    if (!isAuthenticated) {
        // Redirect unauthenticated users to login
        return <Navigate to="/login" state={{ from: location }} replace />;
    }

    // Check if user's role is allowed
    if (allowedRoles && Array.isArray(allowedRoles) && !allowedRoles.includes(role)) {
        // Redirect unauthorized user to their default portal
        if (role === 'staff') {
            return <Navigate to="/staff/dashboard" replace />;
        } else if (role === 'super_admin') {
            return <Navigate to="/owner/dashboard" replace />;
        } else if (role === 'platform_admin') {
            return <Navigate to="/platform" replace />;
        } else if (role === 'owner') {
            return <Navigate to="/owner/cars" replace />;
        }
        return <Navigate to="/login" replace />;
    }

    return children;
}
