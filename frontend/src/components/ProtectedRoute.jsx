import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import StyledLoading from './StyledLoading';

export default function ProtectedRoute({ children, allowedRoles }) {
    const { isAuthenticated, role, loading } = useAuth();
    const location = useLocation();

    if (loading) {
        return (
            <StyledLoading
                message="Checking your session"
                subtitle="Confirming your sign-in and access"
                icon="verified_user"
                badge="Secure session"
                variant="fullscreen"
                size="lg"
            />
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
