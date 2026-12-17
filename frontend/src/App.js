import React, { Suspense, lazy } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { isPortal, mainSiteUrl } from './config/portal';
import { AuthProvider, useAuth } from './context/AuthContext';
import { NotificationProvider } from './context/NotificationContext';
import { CurrencyProvider, useCurrency } from './context/CurrencyContext';
import WorkshopSettingsModal from './components/WorkshopSettingsModal';
import ProtectedRoute from './components/ProtectedRoute';
import ErrorBoundary from './components/ErrorBoundary';
import StyledLoading from './components/StyledLoading';
import './App.css';
import PlatformPauseOverlay from './components/PlatformPauseOverlay';

// Admin Core Components (Lazy Loaded)
const Dashboard = lazy(() => import('./components/Dashboard'));
const VehicleIntake = lazy(() => import('./components/VehicleIntake'));
const WorkOrders = lazy(() => import('./components/WorkOrders'));
const WorkOrderDetails = lazy(() => import('./components/WorkOrderDetails'));
const OwnersList = lazy(() => import('./components/OwnersList'));
const OwnerDetail = lazy(() => import('./components/OwnerDetail'));
const Scheduling = lazy(() => import('./components/Scheduling'));
const Inventory = lazy(() => import('./components/Inventory'));
const Invoices = lazy(() => import('./components/Invoices'));
const Staff = lazy(() => import('./components/Staff'));
const StaffDetail = lazy(() => import('./components/StaffDetail'));
const StaffLogin = lazy(() => import('./components/StaffLogin'));
const AuditLog = lazy(() => import('./components/AuditLog'));
const UserManagement = lazy(() => import('./components/UserManagement'));
const GarageSignup = lazy(() => import('./components/GarageSignup'));
const CompanySettings = lazy(() => import('./components/CompanySettings'));
const ReferralCenter = lazy(() => import('./components/ReferralCenter'));
const PlatformDashboard = lazy(() => import('./components/PlatformDashboard'));
const GarageOwnerDashboard = lazy(() => import('./components/GarageOwnerDashboard'));
const Reports = lazy(() => import('./components/Reports'));
const Expenses = lazy(() => import('./components/Expenses'));

// Staff Portal Components (Lazy Loaded)
const StaffDashboard = lazy(() => import('./staff/StaffDashboard'));
const WorkOrderExecution = lazy(() => import('./staff/WorkOrderExecution'));
const StaffSchedules = lazy(() => import('./staff/StaffSchedules'));

// Owner Portal Components (Lazy Loaded)
const OwnerCars = lazy(() => import('./owner/OwnerCars'));
const CarServiceHistory = lazy(() => import('./owner/CarServiceHistory'));

// AI Reports & Intelligence Hub (Lazy Loaded)
const AIChatReports = lazy(() => import('./components/AIChatReports'));

// Branded loading spinner fallback
export function RouteLoadingFallback() {
    return (
        <StyledLoading
            message="Opening the workshop"
            subtitle="Loading your workspace"
            icon="car_repair"
            badge="Garage management"
            variant="fullscreen"
            size="lg"
        />
    );
}

// Smart Root Redirect based on user role
function MainSiteRedirect({ path }) {
    React.useEffect(() => { window.location.replace(mainSiteUrl(path)); }, [path]);
    return null;
}

function RootRedirect() {
    const { isAuthenticated, role, loading } = useAuth();
    if (loading) {
        return <RouteLoadingFallback />;
    }
    if (!isAuthenticated) {
        return <Navigate to="/login" replace />;
    }
    if (role === 'admin') {
        return <Navigate to="/dashboard" replace />;
    }
    if (role === 'super_admin') {
        return <Navigate to="/owner/dashboard" replace />;
    }
    if (role === 'platform_admin') {
        return <Navigate to="/platform" replace />;
    }
    if (role === 'staff') {
        return <Navigate to="/staff/dashboard" replace />;
    }
    if (role === 'owner') {
        return <Navigate to="/owner/cars" replace />;
    }
    return <Navigate to="/dashboard" replace />;
}

function GlobalSettingsModal() {
    const { isSettingsModalOpen, closeSettingsModal } = useCurrency();
    return (
        <WorkshopSettingsModal
            isOpen={isSettingsModalOpen}
            onClose={closeSettingsModal}
        />
    );
}

function App() {
    return (
        <ErrorBoundary>
            <AuthProvider>
                <NotificationProvider>
                    <CurrencyProvider>
                        <GlobalSettingsModal />
                        <PlatformPauseOverlay />
                        <div className="App">
                        <Suspense fallback={<RouteLoadingFallback />}>
                            <Routes>
                    {/* Public Login Route */}
                    <Route path="/login" element={<StaffLogin />} />
                    <Route path="/signup" element={isPortal ? <MainSiteRedirect path="/signup" /> : <GarageSignup />} />

                    {/* Smart Root Index */}
                    <Route path="/" element={<RootRedirect />} />

                    {/* ==================================================== */}
                    {/* 1. ADMIN ONLY ROUTES (Super Control over Garage)     */}
                    {/* ==================================================== */}
                    <Route
                        path="/dashboard"
                        element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <Dashboard />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/work-orders"
                        element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <WorkOrders />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/work-orders/details"
                        element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <WorkOrderDetails />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/work-orders/:id"
                        element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <WorkOrderDetails />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/scheduling"
                        element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <Scheduling />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/owners"
                        element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <OwnersList />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/owners/details"
                        element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <Navigate to="/owners" replace />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/owners/:id"
                        element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <OwnerDetail />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/staff"
                        element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <Staff />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/staff/:id"
                        element={
                            <ProtectedRoute allowedRoles={['admin', 'staff']}>
                                <StaffDetail />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/staff/details"
                        element={
                            <ProtectedRoute allowedRoles={['admin', 'staff']}>
                                <StaffDetail />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/audit-log"
                        element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <AuditLog />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/users"
                        element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <UserManagement />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/admin/users"
                        element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <UserManagement />
                            </ProtectedRoute>
                        }
                    />
                    <Route path="/company-settings" element={<ProtectedRoute allowedRoles={['super_admin']}><CompanySettings /></ProtectedRoute>} />
                    <Route path="/referrals" element={<ProtectedRoute allowedRoles={['admin','staff','owner']}><ReferralCenter /></ProtectedRoute>} />
                    <Route path="/platform" element={<ProtectedRoute allowedRoles={['platform_admin']}><PlatformDashboard /></ProtectedRoute>} />
                    <Route path="/owner/dashboard" element={<ProtectedRoute allowedRoles={['super_admin']}><GarageOwnerDashboard /></ProtectedRoute>} />
                    <Route path="/reports" element={<ProtectedRoute allowedRoles={['admin', 'super_admin']}><Reports /></ProtectedRoute>} />
                    <Route path="/expenses" element={<ProtectedRoute allowedRoles={['admin', 'super_admin']}><Expenses /></ProtectedRoute>} />

                    {/* ==================================================== */}
                    {/* 2. STAFF & ADMIN WORKSPACE ROUTES                    */}
                    {/* ==================================================== */}
                    <Route
                        path="/staff/dashboard"
                        element={
                            <ProtectedRoute allowedRoles={['staff', 'admin']}>
                                <StaffDashboard />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/staff/work-orders/:id"
                        element={
                            <ProtectedRoute allowedRoles={['staff', 'admin']}>
                                <WorkOrderExecution />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/staff/schedules"
                        element={
                            <ProtectedRoute allowedRoles={['staff', 'admin']}>
                                <StaffSchedules />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/intake"
                        element={
                            <ProtectedRoute allowedRoles={['staff', 'admin']}>
                                <VehicleIntake />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/inventory"
                        element={
                            <ProtectedRoute allowedRoles={['staff', 'admin']}>
                                <Inventory />
                            </ProtectedRoute>
                        }
                    />

                    {/* ==================================================== */}
                    {/* 3. OWNER & ADMIN CUSTOMER PORTAL ROUTES              */}
                    {/* ==================================================== */}
                    <Route
                        path="/owner/cars"
                        element={
                            <ProtectedRoute allowedRoles={['owner', 'admin']}>
                                <OwnerCars />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/owner/vehicles"
                        element={
                            <ProtectedRoute allowedRoles={['owner', 'admin']}>
                                <OwnerCars />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/owner/history"
                        element={
                            <ProtectedRoute allowedRoles={['owner', 'admin']}>
                                <CarServiceHistory />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/owner/history/:vin"
                        element={
                            <ProtectedRoute allowedRoles={['owner', 'admin']}>
                                <CarServiceHistory />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/invoices"
                        element={
                            <ProtectedRoute allowedRoles={['owner', 'admin']}>
                                <Invoices />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/ai-reports"
                        element={
                            <ProtectedRoute allowedRoles={['owner', 'admin']}>
                                <AIChatReports />
                            </ProtectedRoute>
                        }
                    />

                    {/* Catch-all Fallback */}
                    <Route path="*" element={<RootRedirect />} />
                </Routes>
            </Suspense>
        </div>
        </CurrencyProvider>
    </NotificationProvider>
</AuthProvider>
</ErrorBoundary>
    );
}

export default App;
