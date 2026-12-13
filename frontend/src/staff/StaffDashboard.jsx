import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import StyledLoading from '../components/StyledLoading';
import SearchIcon from '@mui/icons-material/Search';
import EngineeringIcon from '@mui/icons-material/Engineering';
import DirectionsCarIcon from '@mui/icons-material/DirectionsCar';
import BuildIcon from '@mui/icons-material/Build';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import PendingActionsIcon from '@mui/icons-material/PendingActions';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import MenuIcon from '@mui/icons-material/Menu';
import RefreshIcon from '@mui/icons-material/Refresh';
import HandymanIcon from '@mui/icons-material/Handyman';
import FilterListIcon from '@mui/icons-material/FilterList';
import StarIcon from '@mui/icons-material/Star';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { useCurrency } from '../context/CurrencyContext';
import VehicleVisual from '../components/VehicleVisual';
import './StaffDashboard.css';
import { API_BASE_URL } from '../config/api';
// Local API URL fallback: 'http://localhost:5000/api'

const resolveOrderAmount = (order) => {
    const actual = parseFloat(order?.total_cost);
    const estimated = parseFloat(order?.estimated_cost);
    if (Number.isFinite(actual) && actual > 0) return actual;
    if (Number.isFinite(estimated) && estimated > 0) return estimated;
    return Number.isFinite(actual) ? actual : 0;
};

export default function StaffDashboard() {
    const navigate = useNavigate();
    const { formatCurrency } = useCurrency();
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const [workOrders, setWorkOrders] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [isAdvancingId, setIsAdvancingId] = useState(null);
    const [notification, setNotification] = useState(null);
    const notificationTimerRef = useRef(null);

    useEffect(() => {
        return () => {
            if (notificationTimerRef.current) clearTimeout(notificationTimerRef.current);
        };
    }, []);

    const showNotification = (msg, type = 'success') => {
        if (notificationTimerRef.current) clearTimeout(notificationTimerRef.current);
        setNotification({ msg, type });
        notificationTimerRef.current = setTimeout(() => setNotification(null), 4000);
    };

    const fetchWorkOrders = async () => {
        setIsLoading(true);
        try {
            const res = await fetch(`${API_BASE_URL}/staff/work-orders`);
            if (res.ok) {
                const json = await res.json();
                if (json.success && Array.isArray(json.data)) {
                    setWorkOrders(json.data);
                }
            } else {
                const errJson = await res.json().catch(() => ({}));
                showNotification(errJson.error || 'Failed to fetch work orders from server', 'error');
            }
        } catch (err) {
            console.error('Error fetching staff work orders:', err);
            showNotification('Failed to fetch work orders from server', 'error');
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchWorkOrders();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleQuickAdvance = async (e, orderId, nextStatus) => {
        e.stopPropagation();
        if (isAdvancingId) return;

        const targetOrder = workOrders.find((w) => w.work_order_id === orderId);
        if (targetOrder?.status === 'completed') {
            showNotification(`Work Order ${orderId} is completed (car picked up) and cannot be changed.`, 'warning');
            return;
        }

        setIsAdvancingId(orderId);
        try {
            const res = await fetch(`${API_BASE_URL}/staff/work-orders/${orderId}/status`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: nextStatus }),
            });
            if (res.ok) {
                showNotification(`Work Order ${orderId} moved to ${nextStatus.toUpperCase()}!`, 'success');
                fetchWorkOrders();
            } else {
                const errData = await res.json();
                showNotification(errData.error || 'Failed to update status', 'error');
            }
        } catch (err) {
            showNotification(`Error: ${err.message}`, 'error');
        } finally {
            setIsAdvancingId(null);
        }
    };

    // Filter active in-garage orders (excluding completed/cancelled)
    const activeGarageOrders = workOrders.filter(
        (wo) => wo.status !== 'completed' && wo.status !== 'cancelled'
    );

    // Active in-workshop queue: jobs in active repair pipeline (excluding cars already ready for pickup)
    const activeStaffOrders = activeGarageOrders.filter((w) => w.status !== 'ready');

    const metrics = {
        total: activeStaffOrders.length,
        received: activeGarageOrders.filter((w) => w.status === 'received').length,
        scheduled: activeGarageOrders.filter((w) => w.status === 'scheduled').length,
        diagnosed: activeGarageOrders.filter((w) => w.status === 'diagnosed').length,
        inProgress: activeGarageOrders.filter((w) => w.status === 'in_progress').length,
        ready: activeGarageOrders.filter((w) => w.status === 'ready').length,
    };

    // Filter logic
    const filteredOrders = activeGarageOrders.filter((wo) => {
        const query = searchTerm.toLowerCase();
        const matchesSearch =
            (wo.work_order_id || '').toLowerCase().includes(query) ||
            (wo.vin || '').toLowerCase().includes(query) ||
            (wo.make || '').toLowerCase().includes(query) ||
            (wo.model || '').toLowerCase().includes(query) ||
            (wo.owner_name || '').toLowerCase().includes(query) ||
            (wo.license_plate || '').toLowerCase().includes(query);

        // When viewing 'all' (default), ready for pickup orders should NOT appear in staff hub,
        // but they remain accessible when explicitly selecting the 'ready' filter.
        const matchesStatus =
            statusFilter === 'all'
                ? wo.status !== 'ready'
                : wo.status === statusFilter;

        return matchesSearch && matchesStatus;
    });

    return (
        <div className="staff-layout">
            <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />

            <div className="staff-wrapper">
                {/* Header */}
                <header className="staff-header">
                    <div className="header-left">
                        <button
                            className="mobile-menu-btn"
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label="Open Menu"
                        >
                            <MenuIcon fontSize="small" />
                        </button>
                        <div className="header-title-wrap">
                            <h2 className="header-title">My jobs</h2>
                            <span className="live-status-pill">
                                <span className="pulse-dot"></span> Live
                            </span>
                        </div>
                    </div>

                    <div className="header-right">
                        <div className="search-box">
                            <SearchIcon className="search-icon" fontSize="small" />
                            <input
                                type="text"
                                placeholder="Search job, VIN, plate or owner"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                        </div>

                        <button
                            type="button"
                            className="icon-btn"
                            onClick={fetchWorkOrders}
                            disabled={isLoading}
                            title="Refresh" aria-label="Refresh"
                        >
                            <RefreshIcon className={isLoading ? 'refresh-spin' : ''} fontSize="small" />
                        </button>
                    </div>
                </header>

                {/* Main Content */}
                <main className="staff-main staff-jobs">
                    <div className="staff-container">
                        {/* Toast Alert */}
                        {notification && (
                            <div className={`staff-toast toast-${notification.type}`}>
                                <EngineeringIcon fontSize="small" />
                                <span>{notification.msg}</span>
                            </div>
                        )}

                        {/* Page Title & Actions */}
                        <div className="page-intro-row">
                            <div>
                                <span className="page-eyebrow">Workshop floor</span>
                                <h1 className="page-title">Jobs in the garage</h1>
                                <p className="page-subtitle">
                                    Move each car to its next stage, log parts and hours, and hand it back when it is ready.
                                </p>
                            </div>
                            <div className="page-intro-actions">
                                <button
                                    className="secondary-btn"
                                    onClick={() => navigate('/staff/schedules')}
                                >
                                    <span className="material-symbols-outlined">calendar_month</span>
                                    <span>My schedule</span>
                                </button>

                                <button
                                    className="primary-btn new-intake-btn"
                                    onClick={() => navigate('/intake')}
                                >
                                    <DirectionsCarIcon fontSize="small" />
                                    <span>Vehicle intake</span>
                                </button>
                            </div>
                        </div>

                        {/* Metric KPI Cards */}
                        <div className="metrics-grid">
                            <div className="metric-card card-received" onClick={() => setStatusFilter('received')}>
                                <div className="metric-icon-wrap icon-received">
                                    <PendingActionsIcon />
                                </div>
                                <div>
                                    <div className="metric-label">Waiting</div>
                                    <div className="metric-val text-yellow">{metrics.received}</div>
                                    <div className="metric-hint">Not yet inspected</div>
                                </div>
                            </div>

                            <div className="metric-card card-diagnosed" onClick={() => setStatusFilter('diagnosed')}>
                                <div className="metric-icon-wrap icon-diagnosed">
                                    <HandymanIcon />
                                </div>
                                <div>
                                    <div className="metric-label">Diagnosed</div>
                                    <div className="metric-val text-blue">{metrics.diagnosed}</div>
                                    <div className="metric-hint">Estimate and parts</div>
                                </div>
                            </div>

                            <div className="metric-card card-inprogress" onClick={() => setStatusFilter('in_progress')}>
                                <div className="metric-icon-wrap icon-inprogress">
                                    <BuildIcon />
                                </div>
                                <div>
                                    <div className="metric-label">In repair</div>
                                    <div className="metric-val text-emerald">{metrics.inProgress}</div>
                                    <div className="metric-hint">On a bay now</div>
                                </div>
                            </div>

                            <div className="metric-card card-ready" onClick={() => setStatusFilter('ready')}>
                                <div className="metric-icon-wrap icon-ready">
                                    <CheckCircleIcon />
                                </div>
                                <div>
                                    <div className="metric-label">Ready</div>
                                    <div className="metric-val text-emerald">{metrics.ready}</div>
                                    <div className="metric-hint">Waiting for the customer</div>
                                </div>
                            </div>
                        </div>

                        {/* Toolbar & Filter Tabs */}
                        <div className="filter-toolbar">
                            <div className="tab-group">
                                <span className="filter-text"><FilterListIcon fontSize="small" /> Stage</span>
                                <button
                                    className={`tab-btn ${statusFilter === 'all' ? 'active' : ''}`}
                                    onClick={() => setStatusFilter('all')}
                                >
                                    All ({metrics.total})
                                </button>
                                <button
                                    className={`tab-btn tab-received ${statusFilter === 'received' ? 'active' : ''}`}
                                    onClick={() => setStatusFilter('received')}
                                >
                                    Received ({metrics.received})
                                </button>
                                <button
                                    className={`tab-btn ${statusFilter === 'scheduled' ? 'active' : ''}`}
                                    onClick={() => setStatusFilter('scheduled')}
                                >
                                    Scheduled ({metrics.scheduled})
                                </button>
                                <button
                                    className={`tab-btn tab-diagnosed ${statusFilter === 'diagnosed' ? 'active' : ''}`}
                                    onClick={() => setStatusFilter('diagnosed')}
                                >
                                    Diagnosed ({metrics.diagnosed})
                                </button>
                                <button
                                    className={`tab-btn tab-inprogress ${statusFilter === 'in_progress' ? 'active' : ''}`}
                                    onClick={() => setStatusFilter('in_progress')}
                                >
                                    In repair ({metrics.inProgress})
                                </button>
                                <button
                                    className={`tab-btn ${statusFilter === 'ready' ? 'active' : ''}`}
                                    onClick={() => setStatusFilter('ready')}
                                >
                                    Ready ({metrics.ready})
                                </button>
                            </div>
                        </div>

                        {/* Work Orders List / Grid */}
                        <div className="orders-grid">
                            {isLoading ? (
                                <div className="col-span-full">
                                    <StyledLoading
                                        variant="card"
                                        size="md"
                                        message="Loading your jobs"
                                        subtitle="Fetching bays, stages and assignments"
                                        icon="engineering"
                                        badge="Workshop"
                                    />
                                </div>
                            ) : filteredOrders.length === 0 ? (
                                <div className="empty-card col-span-full">
                                    <DirectionsCarIcon className="empty-card-icon" />
                                    <h3>No jobs at this stage</h3>
                                    <p>Pick another stage or clear the search.</p>
                                </div>
                            ) : (
                                filteredOrders.map((order) => (
                                    <div
                                        key={order.work_order_id}
                                        className={`order-card status-border-${order.status}`}
                                        onClick={() => navigate(`/staff/work-orders/${order.work_order_id}`)}
                                    >
                                        <div className="card-top-row">
                                            <div className="order-id-group">
                                                <span className="wo-id-badge">{order.work_order_id}</span>
                                                <span className={`status-pill pill-${order.status || 'received'}`}>
                                                    {(order.status || 'received').replace('_', ' ')}
                                                </span>
                                            </div>
                                            <div className="bay-badge">
                                                {order.bay_assigned ? `${order.bay_assigned}` : 'No bay'}
                                            </div>
                                        </div>

                                        <div className="vehicle-card-row">
                                            <VehicleVisual
                                                type={order.vehicle_type}
                                                make={order.make}
                                                model={order.model}
                                                size="sm"
                                                showBadge={true}
                                                className="staff-wo-visual"
                                            />
                                            <div className="vehicle-info-block">
                                                <div className="vehicle-title">
                                                    {order.year} {order.make} {order.model}
                                                </div>
                                                <div className="vehicle-plate-vin">
                                                    <span className="plate-tag">{order.license_plate}</span>
                                                    <span className="vin-tag font-mono">{order.vin}</span>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="owner-row">
                                            <span className="owner-name-label">
                                                {order.owner_name} {order.owner_is_vip && <StarIcon className="vip-icon" fontSize="inherit" />}
                                            </span>
                                            <span className="owner-phone font-mono">{order.owner_phone}</span>
                                        </div>

                                        {order.initial_observations && (
                                            <div className="observations-box">
                                                <span className="obs-label">Customer notes</span>
                                                <p className="obs-text">{order.initial_observations}</p>
                                            </div>
                                        )}

                                        <div className="card-footer-meta">
                                            <div className="meta-cost-group">
                                                <span className="cost-label">Total</span>
                                                <span className="cost-val font-mono">
                                                    {formatCurrency(resolveOrderAmount(order))}
                                                </span>
                                            </div>

                                            <div className="meta-assignee">
                                                <span className="assignee-label">Technician</span>
                                                <span className="assignee-val">
                                                    {order.assigned_staff_name || 'Unassigned'}
                                                </span>
                                            </div>
                                        </div>

                                        <div className="card-actions-row">
                                            {order.status === 'received' && (
                                                <button
                                                    type="button"
                                                    className="quick-action-btn btn-diagnose"
                                                    onClick={(e) => handleQuickAdvance(e, order.work_order_id, 'diagnosed')}
                                                    disabled={isAdvancingId === order.work_order_id}
                                                >
                                                    <HandymanIcon fontSize="small" />
                                                    <span>{isAdvancingId === order.work_order_id ? 'Starting…' : 'Start diagnosis'}</span>
                                                </button>
                                            )}

                                            {order.status === 'diagnosed' && (
                                                <button
                                                    type="button"
                                                    className="quick-action-btn btn-start-work"
                                                    onClick={(e) => handleQuickAdvance(e, order.work_order_id, 'in_progress')}
                                                    disabled={isAdvancingId === order.work_order_id}
                                                >
                                                    <PlayArrowIcon fontSize="small" />
                                                    <span>{isAdvancingId === order.work_order_id ? 'Starting…' : 'Start repair'}</span>
                                                </button>
                                            )}

                                            {(order.status === 'in_progress' || order.status === 'quality_check') && (
                                                <button
                                                    type="button"
                                                    className="quick-action-btn btn-start-work"
                                                    onClick={(e) => handleQuickAdvance(e, order.work_order_id, 'ready')}
                                                    disabled={isAdvancingId === order.work_order_id}
                                                >
                                                    <CheckCircleIcon fontSize="small" />
                                                    <span>{isAdvancingId === order.work_order_id ? 'Updating…' : 'Mark ready'}</span>
                                                </button>
                                            )}

                                            {order.status === 'ready' && (
                                                <button
                                                    type="button"
                                                    className="quick-action-btn btn-complete-job"
                                                    onClick={(e) => handleQuickAdvance(e, order.work_order_id, 'completed')}
                                                    disabled={isAdvancingId === order.work_order_id}
                                                >
                                                    <CheckCircleIcon fontSize="small" />
                                                    <span>{isAdvancingId === order.work_order_id ? 'Completing…' : 'Confirm pickup'}</span>
                                                </button>
                                            )}

                                            <button
                                                type="button"
                                                className="open-details-btn"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    navigate(`/staff/work-orders/${order.work_order_id}`);
                                                }}
                                            >
                                                <span>Open job</span>
                                                <ArrowForwardIcon fontSize="small" />
                                            </button>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </main>
            </div>
        </div>
    );
}
