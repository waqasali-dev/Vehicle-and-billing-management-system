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
                            <h2 className="header-title">Staff Workshop & Repair Hub</h2>
                            <span className="live-status-pill">
                                <span className="pulse-dot"></span> LIVE WORKSHOP ACTIVE
                            </span>
                        </div>
                    </div>

                    <div className="header-right">
                        <div className="search-box">
                            <SearchIcon className="search-icon" fontSize="small" />
                            <input
                                type="text"
                                placeholder="Search WO#, VIN, Plate, Owner..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                        </div>

                        <button
                            type="button"
                            className="icon-btn"
                            onClick={fetchWorkOrders}
                            disabled={isLoading}
                            title="Refresh Live Data"
                        >
                            <RefreshIcon className={isLoading ? 'refresh-spin' : ''} fontSize="small" />
                        </button>
                    </div>
                </header>

                {/* Main Content */}
                <main className="staff-main">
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
                                <h1 className="main-heading">Active Work Orders & Repair Queue</h1>
                                <p className="sub-heading">
                                    Monitor incoming vehicle intakes, advance diagnostic states, allocate inventory parts, and log labor hours.
                                </p>
                            </div>
                            <div style={{ display: 'flex', gap: '10px' }}>
                                <button
                                    className="secondary-btn"
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        backgroundColor: 'rgba(194, 65, 12, 0.085)',
                                        border: '1px solid rgba(194, 65, 12, 0.45)',
                                        color: 'var(--accent-yellow)',
                                        padding: '10px 16px',
                                        borderRadius: '8px',
                                        fontFamily: "var(--font-mono)",
                                        fontSize: '12px',
                                        fontWeight: '700',
                                        cursor: 'pointer',
                                    }}
                                    onClick={() => navigate('/staff/schedules')}
                                >
                                    <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>calendar_month</span>
                                    <span>VIEW SCHEDULES</span>
                                </button>

                                <button
                                    className="primary-btn new-intake-btn"
                                    onClick={() => navigate('/intake')}
                                >
                                    <DirectionsCarIcon fontSize="small" />
                                    <span>NEW VEHICLE INTAKE</span>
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
                                    <div className="metric-label">Received / Queue</div>
                                    <div className="metric-val text-yellow">{metrics.received}</div>
                                    <div className="metric-hint">Awaiting Inspection</div>
                                </div>
                            </div>

                            <div className="metric-card card-diagnosed" onClick={() => setStatusFilter('diagnosed')}>
                                <div className="metric-icon-wrap icon-diagnosed">
                                    <HandymanIcon />
                                </div>
                                <div>
                                    <div className="metric-label">Under Diagnosis</div>
                                    <div className="metric-val text-blue">{metrics.diagnosed}</div>
                                    <div className="metric-hint">Estimates & Parts Needed</div>
                                </div>
                            </div>

                            <div className="metric-card card-inprogress" onClick={() => setStatusFilter('in_progress')}>
                                <div className="metric-icon-wrap icon-inprogress">
                                    <BuildIcon />
                                </div>
                                <div>
                                    <div className="metric-label">In Active Repair</div>
                                    <div className="metric-val text-emerald">{metrics.inProgress}</div>
                                    <div className="metric-hint">Technician on Bay</div>
                                </div>
                            </div>

                            <div className="metric-card card-ready" onClick={() => setStatusFilter('ready')} style={{ borderColor: 'rgba(39, 190, 171, 0.36)', cursor: 'pointer' }}>
                                <div className="metric-icon-wrap" style={{ color: 'var(--success)', backgroundColor: 'rgba(43, 212, 190, 0.09)', borderColor: 'rgba(39, 190, 171, 0.36)' }}>
                                    <CheckCircleIcon />
                                </div>
                                <div>
                                    <div className="metric-label">Ready for Pickup</div>
                                    <div className="metric-val" style={{ color: 'var(--success)' }}>{metrics.ready}</div>
                                    <div className="metric-hint">Ready for Customer (Click to view)</div>
                                </div>
                            </div>
                        </div>

                        {/* Toolbar & Filter Tabs */}
                        <div className="filter-toolbar">
                            <div className="tab-group">
                                <span className="filter-text"><FilterListIcon fontSize="small" /> Status Filter:</span>
                                <button
                                    className={`tab-btn ${statusFilter === 'all' ? 'active' : ''}`}
                                    onClick={() => setStatusFilter('all')}
                                >
                                    All In-Garage ({metrics.total})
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
                                    style={statusFilter === 'scheduled' ? { backgroundColor: 'rgba(45, 210, 150, 0.18)', color: 'var(--success)', borderColor: 'var(--success)' } : {}}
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
                                    In Progress ({metrics.inProgress})
                                </button>
                                <button
                                    className={`tab-btn ${statusFilter === 'ready' ? 'active' : ''}`}
                                    onClick={() => setStatusFilter('ready')}
                                    style={statusFilter === 'ready' ? { backgroundColor: 'rgba(43, 212, 190, 0.18)', color: 'var(--success)', borderColor: 'var(--success)' } : {}}
                                >
                                    Ready for Pickup ({metrics.ready})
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
                                        message="Loading Active Workshop Work Orders..."
                                        subtitle="Syncing job bay assignments, stage pipelines & repair metrics"
                                        icon="engineering"
                                        badge="Active Workstation"
                                    />
                                </div>
                            ) : filteredOrders.length === 0 ? (
                                <div className="empty-card col-span-full">
                                    <DirectionsCarIcon style={{ fontSize: '48px', color: 'var(--text-muted)' }} />
                                    <h3>No Work Orders Found</h3>
                                    <p>There are no jobs matching the selected filter.</p>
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
                                                    {(order.status || 'received').replace('_', ' ').toUpperCase()}
                                                </span>
                                            </div>
                                            <div className="bay-badge">
                                                {order.bay_assigned ? `${order.bay_assigned}` : 'No Bay Assigned'}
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
                                                    <span className="vin-tag font-mono">VIN: {order.vin}</span>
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
                                                <span className="obs-label">OBSERVATIONS:</span>
                                                <p className="obs-text">{order.initial_observations}</p>
                                            </div>
                                        )}

                                        <div className="card-footer-meta">
                                            <div className="meta-cost-group">
                                                <span className="cost-label">TOTAL COST</span>
                                                <span className="cost-val font-mono">
                                                    {formatCurrency(resolveOrderAmount(order))}
                                                </span>
                                            </div>

                                            <div className="meta-assignee">
                                                <span className="assignee-label">TECH ASSIGNED</span>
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
                                                    <span>{isAdvancingId === order.work_order_id ? 'Starting...' : 'Start Diagnosis'}</span>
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
                                                    <span>{isAdvancingId === order.work_order_id ? 'Starting...' : 'Start Repair'}</span>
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
                                                    <span>{isAdvancingId === order.work_order_id ? 'Updating...' : 'Mark Ready'}</span>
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
                                                    <span>{isAdvancingId === order.work_order_id ? 'Completing...' : 'Confirm Pickup'}</span>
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
                                                <span>EXECUTION HUB</span>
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
