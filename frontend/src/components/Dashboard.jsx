import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Sidebar from './Sidebar';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import AddIcon from '@mui/icons-material/Add';
import ConstructionIcon from '@mui/icons-material/Construction';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import PersonIcon from '@mui/icons-material/Person';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import PrecisionManufacturingIcon from '@mui/icons-material/PrecisionManufacturing';
import StyledLoading from './StyledLoading';
import { useCurrency } from '../context/CurrencyContext';
import VehicleVisual from './VehicleVisual';
import './css/Dashboard.css';
import { API_BASE_URL } from '../config/api';
import PortalSetupBanner from './PortalSetupBanner';
// Local API URL fallback: 'http://localhost:5000/api'

const getStatusBadge = (status) => {
    switch (status) {
        case 'received':
            return { label: 'Received', class: 'badge-info', step: 1 };
        case 'scheduled':
            return { label: 'Scheduled', class: 'badge-success', step: 1 };
        case 'diagnosed':
            return { label: 'Diagnosed', class: 'badge-neutral', step: 2 };
        case 'in_progress':
            return { label: 'In progress', class: 'badge-warning', step: 3 };
        case 'ready':
            return { label: 'Ready', class: 'badge-cyan', step: 4 };
        case 'completed':
            return { label: 'Completed', class: 'badge-success', step: 5 };
        case 'cancelled':
            return { label: 'Cancelled', class: 'badge-error', step: 0 };
        default:
            return { label: (status || 'UNKNOWN').toUpperCase(), class: 'badge-neutral', step: 1 };
    }
};

// Workshop shift detector based on current hour
const getWorkshopShift = (date) => {
    const hour = date.getHours();
    if (hour >= 8 && hour < 13) return { name: 'Morning Diagnostics', tone: 'shift-morning' };
    if (hour >= 13 && hour < 18) return { name: 'Peak Afternoon Repairs', tone: 'shift-peak' };
    if (hour >= 18 && hour < 22) return { name: 'Evening Quality Handover', tone: 'shift-evening' };
    return { name: 'Night Standby Bay', tone: 'shift-night' };
};

// Parse Postgres DECIMAL string safely so "0.00" falls back to estimated_cost
const resolveOrderAmount = (wo) => {
    const actual = parseFloat(wo.total_cost);
    const estimated = parseFloat(wo.estimated_cost);
    if (Number.isFinite(actual) && actual > 0) return actual;
    if (Number.isFinite(estimated) && estimated > 0) return estimated;
    return Number.isFinite(actual) ? actual : 0;
};

// Isolated 1-second telemetry clock so ticks do not re-render Dashboard lists
function WorkshopLiveTelemetry() {
    const [currentTime, setCurrentTime] = useState(() => new Date());

    useEffect(() => {
        const timer = setInterval(() => setCurrentTime(new Date()), 1000);
        return () => clearInterval(timer);
    }, []);

    const currentShift = useMemo(() => getWorkshopShift(currentTime), [currentTime]);

    return (
        <div className="dashboard-telemetry-cluster">
            <div className="telemetry-clock-pill font-mono">
                <AccessTimeIcon style={{ fontSize: '15px', color: 'var(--accent-yellow)' }} />
                <span>{currentTime.toLocaleTimeString('en-US', { hour12: false })}</span>
            </div>
            <div className={`shift-status-pill ${currentShift.tone}`}>
                <PrecisionManufacturingIcon style={{ fontSize: '15px' }} />
                <span>{currentShift.name}</span>
            </div>
            <div className="status-pill">
                <span className="pulse-dot"></span>
                <span>Live</span>
            </div>
        </div>
    );
}

export default function Dashboard() {
    const navigate = useNavigate();
    const { formatCurrency } = useCurrency();
    const searchInputRef = useRef(null);
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');

    // '/' Keyboard shortcut to focus search
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === '/' && document.activeElement !== searchInputRef.current && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
                e.preventDefault();
                searchInputRef.current?.focus();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    // Live data states
    const [workOrders, setWorkOrders] = useState([]);
    const [todayTasks, setTodayTasks] = useState([]);
    const [lowStockParts, setLowStockParts] = useState([]);
    const [isLoading, setIsLoading] = useState(true);

    const getLocalDateString = (d = new Date()) => {
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };

    const todayStr = getLocalDateString(new Date());

    const fetchDashboardData = async () => {
        setIsLoading(true);
        try {
            const [woRes, invRes, schedRes] = await Promise.all([
                fetch(`${API_BASE_URL}/work-orders`),
                fetch(`${API_BASE_URL}/inventory`),
                fetch(`${API_BASE_URL}/schedules`),
            ]);

            if (woRes.ok) {
                const woJson = await woRes.json();
                if (woJson.success && Array.isArray(woJson.data)) {
                    setWorkOrders(woJson.data);
                }
            }

            if (invRes.ok) {
                const invJson = await invRes.json();
                if (invJson.success && Array.isArray(invJson.data)) {
                    const lowStock = invJson.data.filter((item) => {
                        const currentStock = item.stock_quantity !== undefined ? item.stock_quantity : (item.stock !== undefined ? item.stock : 0);
                        const threshold = item.reorder_threshold !== undefined ? item.reorder_threshold : 5;
                        return currentStock <= threshold || item.statusType === 'warning' || item.statusType === 'error';
                    });
                    setLowStockParts(lowStock);
                }
            }

            if (schedRes.ok) {
                const schedJson = await schedRes.json();
                if (schedJson.success && Array.isArray(schedJson.data)) {
                    // Strictly filter tasks scheduled for today only
                    const todaySched = schedJson.data.filter((t) => {
                        const taskDate = (t.scheduled_date || '').split('T')[0];
                        return taskDate === todayStr;
                    });
                    // Sort today's tasks chronologically by start time
                    todaySched.sort((a, b) => (a.start_time || '00:00').localeCompare(b.start_time || '00:00'));
                    setTodayTasks(todaySched);
                }
            }
        } catch (err) {
            console.error('Error fetching dashboard live data:', err);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchDashboardData();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Filter only active in-workshop work orders (excluding completed/cancelled)
    const activeWorkOrders = useMemo(() => {
        return workOrders.filter(
            (wo) => wo.status !== 'completed' && wo.status !== 'cancelled'
        );
    }, [workOrders]);

    // Filter active work orders or completed orders when user clicks Completed KPI
    const filteredOrders = useMemo(() => {
        const query = searchTerm.toLowerCase();
        const baseList =
            statusFilter === 'completed'
                ? workOrders.filter((wo) => wo.status === 'completed')
                : activeWorkOrders;

        return baseList.filter((wo) => {
            const matchesSearch =
                (wo.work_order_id || '').toLowerCase().includes(query) ||
                (wo.make || '').toLowerCase().includes(query) ||
                (wo.model || '').toLowerCase().includes(query) ||
                (wo.license_plate || '').toLowerCase().includes(query) ||
                (wo.vin || '').toLowerCase().includes(query) ||
                (wo.owner_name || '').toLowerCase().includes(query) ||
                (wo.assigned_staff_name || '').toLowerCase().includes(query);

            const matchesStatus =
                statusFilter === 'all' || statusFilter === 'completed' || wo.status === statusFilter;
            return matchesSearch && matchesStatus;
        });
    }, [activeWorkOrders, workOrders, searchTerm, statusFilter]);

    // KPI Metrics calculation (the pipeline counts open jobs only)
    const inProgressCount = useMemo(() => workOrders.filter((w) => w.status === 'in_progress').length, [workOrders]);
    const receivedCount = useMemo(() => workOrders.filter((w) => w.status === 'received').length, [workOrders]);
    const diagnosedCount = useMemo(() => workOrders.filter((w) => w.status === 'diagnosed').length, [workOrders]);
    const readyCount = useMemo(() => workOrders.filter((w) => w.status === 'ready').length, [workOrders]);
    const completedCount = useMemo(() => workOrders.filter((w) => w.status === 'completed').length, [workOrders]);
    const pipelineValue = useMemo(
        () =>
            workOrders
                .filter((w) => w.status !== 'cancelled' && w.status !== 'completed')
                .reduce((sum, w) => sum + resolveOrderAmount(w), 0),
        [workOrders]
    );

    return (
        <div className="dashboard-layout">
            {/* Sidebar Component */}
            <Sidebar
                isOpen={isSidebarOpen}
                onClose={() => setIsSidebarOpen(false)}
            />

            {/* Main View Area */}
            <div className="dashboard-wrapper">
                {/* Top Header Bar */}
                <header className="top-header">
                    <div className="header-left">
                        <button
                            className="mobile-menu-btn"
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label="Open Navigation Menu"
                        >
                            <span className="material-symbols-outlined">menu</span>
                        </button>

                        <div className="search-bar">
                            <SearchIcon className="search-icon" fontSize="small" />
                            <input
                                ref={searchInputRef}
                                type="text"
                                placeholder="Search orders, owners, plates or VINs"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                            {searchTerm ? (
                                <button
                                    className="search-clear-btn"
                                    onClick={() => setSearchTerm('')}
                                    title="Clear search"
                                    type="button"
                                >
                                    <CloseIcon style={{ fontSize: '15px' }} />
                                </button>
                            ) : (
                                <span className="search-shortcut-badge">/</span>
                            )}
                        </div>
                    </div>

                    <div className="header-right">
                        <button
                            type="button"
                            className="icon-btn"
                            onClick={fetchDashboardData}
                            disabled={isLoading}
                            title="Refresh Live Feeds"
                        >
                            <RefreshIcon className={isLoading ? 'refresh-spin' : ''} fontSize="small" />
                        </button>

                        <Link to="/intake" className="primary-action-btn" style={{ textDecoration: 'none' }}>
                            <AddIcon fontSize="small" />
                            <span className="btn-text">Check in vehicle</span>
                        </Link>
                    </div>
                </header>

                {/* Dashboard Content */}
                <main className="dashboard-main">
                    <PortalSetupBanner />
                    {/* Title Area */}
                    <section className="dashboard-title-bar">
                        <div>
                            <span className="page-eyebrow">Shop floor</span>
                            <h1 className="page-title">Today in the workshop</h1>
                            <p className="page-subtitle">Vehicles in the bays, jobs waiting, parts running low and the day's schedule.</p>
                        </div>
                        <WorkshopLiveTelemetry />
                    </section>

                    {/* Top Micro-KPI Stats Row */}
                    <div className="dashboard-kpi-grid">
                        <div
                            className={`kpi-card ${statusFilter === 'in_progress' ? 'kpi-active' : ''}`}
                            onClick={() => setStatusFilter(statusFilter === 'in_progress' ? 'all' : 'in_progress')}
                            title="Filter orders in active repair"
                        >
                            <div className="kpi-header-row">
                                <span className="kpi-label">In repair</span>
                                <span className="kpi-badge-indicator badge-in-progress">Live</span>
                            </div>
                            <span className="kpi-val text-warning">{inProgressCount}</span>
                        </div>
                        <div
                            className={`kpi-card ${statusFilter === 'received' ? 'kpi-active' : ''}`}
                            onClick={() => setStatusFilter(statusFilter === 'received' ? 'all' : 'received')}
                            title="Filter orders awaiting diagnosis"
                        >
                            <div className="kpi-header-row">
                                <span className="kpi-label">Waiting</span>
                                <span className="kpi-badge-indicator badge-received">Queue</span>
                            </div>
                            <span className="kpi-val" style={{ color: 'var(--info)' }}>{receivedCount}</span>
                        </div>
                        <div
                            className={`kpi-card ${statusFilter === 'ready' ? 'kpi-active' : ''}`}
                            onClick={() => setStatusFilter(statusFilter === 'ready' ? 'all' : 'ready')}
                            title="Filter orders ready for pickup"
                        >
                            <div className="kpi-header-row">
                                <span className="kpi-label">Ready for pickup</span>
                                <span className="kpi-badge-indicator badge-ready">Ready</span>
                            </div>
                            <span className="kpi-val" style={{ color: 'var(--success)' }}>{readyCount}</span>
                        </div>
                        <div
                            className={`kpi-card ${statusFilter === 'completed' ? 'kpi-active' : ''}`}
                            onClick={() => setStatusFilter(statusFilter === 'completed' ? 'all' : 'completed')}
                            title="Filter completed orders"
                        >
                            <div className="kpi-header-row">
                                <span className="kpi-label">Completed</span>
                                <span className="kpi-badge-indicator badge-completed">Done</span>
                            </div>
                            <span className="kpi-val text-success">{completedCount}</span>
                        </div>
                        <div className="kpi-card" onClick={() => navigate('/inventory')} title="Manage low stock inventory">
                            <div className="kpi-header-row">
                                <span className="kpi-label">Low stock</span>
                                <span className={`kpi-badge-indicator ${lowStockParts.length > 0 ? 'badge-alert' : 'badge-ok'}`}>
                                    {lowStockParts.length > 0 ? 'ALERT' : 'OPTIMAL'}
                                </span>
                            </div>
                            <span className={`kpi-val ${lowStockParts.length > 0 ? 'text-error' : 'text-success'}`}>
                                {lowStockParts.length}
                            </span>
                        </div>
                        <div className="kpi-card" title="Value of the jobs that are still open">
                            <div className="kpi-header-row">
                                <span className="kpi-label">Pipeline value</span>
                                <span className="kpi-badge-indicator badge-gold">Open jobs</span>
                            </div>
                            <span className="kpi-val font-mono text-yellow">
                                {formatCurrency(pipelineValue)}
                            </span>
                        </div>
                    </div>

                    {/* Bento Grid Layout */}
                    <div className="bento-grid">
                        {/* Complete Work Orders Panel (Full Width col-span-12) */}
                        <article className="bento-card col-span-12">
                            <div className="card-header">
                                <div className="card-title-group">
                                    <div className="card-icon yellow-glow">
                                        <ConstructionIcon fontSize="small" />
                                    </div>
                                    <div>
                                        <h3 className="card-heading-title">Vehicles in the workshop</h3>
                                        <p className="card-heading-sub">Every open job, newest first. Select a row to open it.</p>
                                    </div>
                                </div>

                                <div className="card-header-actions">
                                    <div className="wo-filter-pills">
                                        <button
                                            className={`filter-pill-btn ${statusFilter === 'all' ? 'active' : ''}`}
                                            onClick={() => setStatusFilter('all')}
                                        >
                                            All In-Shop ({activeWorkOrders.length})
                                        </button>
                                        <button
                                            className={`filter-pill-btn ${statusFilter === 'in_progress' ? 'active' : ''}`}
                                            onClick={() => setStatusFilter('in_progress')}
                                        >
                                            In Progress ({inProgressCount})
                                        </button>
                                        <button
                                            className={`filter-pill-btn ${statusFilter === 'received' ? 'active' : ''}`}
                                            onClick={() => setStatusFilter('received')}
                                        >
                                            Received ({receivedCount})
                                        </button>
                                        <button
                                            className={`filter-pill-btn ${statusFilter === 'diagnosed' ? 'active' : ''}`}
                                            onClick={() => setStatusFilter('diagnosed')}
                                        >
                                            Diagnosed ({diagnosedCount})
                                        </button>
                                        <button
                                            className={`filter-pill-btn ${statusFilter === 'ready' ? 'active' : ''}`}
                                            onClick={() => setStatusFilter('ready')}
                                        >
                                            Ready ({readyCount})
                                        </button>
                                    </div>

                                    <button
                                        className="view-all-orders-link"
                                        onClick={() => navigate('/work-orders')}
                                    >
                                        <span>View Full Table</span>
                                        <ArrowForwardIcon fontSize="small" />
                                    </button>
                                </div>
                            </div>

                            {/* Work Orders List */}
                            <div className="dashboard-orders-list">
                                {isLoading ? (
                                    <StyledLoading
                                        variant="card"
                                        size="sm"
                                        message="Loading active work orders..."
                                        subtitle="Fetching active vehicle repair status"
                                        icon="construction"
                                        badge="Live Queue"
                                    />
                                ) : filteredOrders.length === 0 ? (
                                    <div className="empty-dashboard-state">
                                        No vehicles in the workshop right now. <Link to="/intake" style={{ color: 'var(--accent)', fontWeight: 600 }}>Check in a vehicle</Link> to start a job.
                                    </div>
                                ) : (
                                    filteredOrders.map((wo) => {
                                        const badge = getStatusBadge(wo.status);
                                        const dateStr = wo.created_at
                                            ? new Date(wo.created_at).toLocaleDateString('en-US', {
                                                  month: 'short',
                                                  day: 'numeric',
                                                  hour: '2-digit',
                                                  minute: '2-digit',
                                              })
                                            : '--';

                                        return (
                                            <div
                                                key={wo.work_order_id}
                                                className="dashboard-order-row"
                                                onClick={() => navigate(`/work-orders/${wo.work_order_id}`)}
                                                style={{ cursor: 'pointer' }}
                                            >
                                                <div className="order-left-info">
                                                    <VehicleVisual
                                                        type={wo.vehicle_type}
                                                        make={wo.make}
                                                        model={wo.model}
                                                        size="xs"
                                                        showBadge={false}
                                                    />
                                                    <span className="order-id-badge font-mono">{wo.work_order_id}</span>
                                                    <div className="order-vehicle-box">
                                                        <div className="order-vehicle-title">
                                                            {wo.year} {wo.make} {wo.model}
                                                        </div>
                                                        <div className="order-vehicle-meta font-mono">
                                                            <span>{wo.owner_name}</span>
                                                            <span className="meta-sep">/</span>
                                                            <span>{wo.license_plate || wo.vin}</span>
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="order-middle-info">
                                                    <div className="stepper-visual">
                                                        <span className={`step-dot ${badge.step >= 1 ? 'fill' : ''}`}></span>
                                                        <span className={`step-dot ${badge.step >= 2 ? 'fill' : ''}`}></span>
                                                        <span className={`step-dot ${badge.step >= 3 ? 'fill' : ''}`}></span>
                                                        <span className={`step-dot ${badge.step >= 4 ? 'fill' : ''}`}></span>
                                                        <span className={`step-dot ${badge.step >= 5 ? 'fill' : ''}`}></span>
                                                    </div>
                                                    <span className={`badge ${badge.class}`}>
                                                        {badge.label}
                                                    </span>
                                                </div>

                                                <div className="order-right-info">
                                                    <div className="tech-tag">
                                                        <PersonIcon fontSize="inherit" />
                                                        <span>{wo.assigned_staff_name || 'Unassigned'}</span>
                                                    </div>
                                                    {wo.bay_assigned && (
                                                        <span className="bay-pill font-mono">Bay {wo.bay_assigned}</span>
                                                    )}
                                                    <span className="cost-val font-mono">
                                                        {formatCurrency(resolveOrderAmount(wo))}
                                                    </span>
                                                    <span className="date-sub font-mono">{dateStr}</span>
                                                    <button
                                                        type="button"
                                                        className="arrow-nav-btn"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            navigate(`/work-orders/${wo.work_order_id}`);
                                                        }}
                                                    >
                                                        <ArrowForwardIcon fontSize="inherit" />
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        </article>

                        {/* Today's Schedule Widget */}
                        <article className="bento-card col-span-6">
                            <div className="card-header">
                                <div className="card-title-group">
                                    <div className="card-icon">
                                        <CalendarMonthIcon fontSize="small" />
                                    </div>
                                    <div>
                                        <h3 className="card-heading-title">Today's schedule</h3>
                                        <p className="card-heading-sub">
                                            {todayTasks.length} {todayTasks.length === 1 ? 'task' : 'tasks'} scheduled for today ({new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })})
                                        </p>
                                    </div>
                                </div>
                                <button
                                    className="header-link-btn font-mono"
                                    onClick={() => navigate('/scheduling')}
                                >
                                    Open schedule
                                </button>
                            </div>

                            <div className="timeline-list">
                                {todayTasks.length === 0 ? (
                                    <div className="empty-widget-state">
                                        Nothing booked for today.
                                    </div>
                                ) : (
                                    todayTasks.map((t, idx) => (
                                        <div
                                            key={t.task_id || idx}
                                            className={`timeline-item ${idx === 0 ? 'active' : ''}`}
                                            onClick={() => navigate('/scheduling')}
                                            style={{ cursor: 'pointer' }}
                                        >
                                            <span className="timeline-node"></span>
                                            <div className="timeline-content-stack">
                                                <div className="timeline-time-row">
                                                    <span className="timeline-time font-mono">
                                                        {t.start_time || '09:00'} - {t.end_time || '11:00'}
                                                    </span>
                                                    {t.bay_assigned && (
                                                        <span className="bay-tag font-mono">Bay {t.bay_assigned}</span>
                                                    )}
                                                </div>
                                                <h5 className="timeline-title-text">{t.task_title}</h5>
                                                <p className="timeline-sub-text font-mono">
                                                    {t.assigned_staff_name ? `Tech: ${t.assigned_staff_name}` : 'Unassigned'}
                                                    {t.make ? ` • ${t.year} ${t.make} ${t.model}` : ''}
                                                </p>
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                        </article>

                        {/* Low stock Widget */}
                        <article className="bento-card col-span-6 alert-card">
                            <div className="card-header">
                                <div className="card-title-group">
                                    <div className="card-icon error-glow">
                                        <WarningAmberIcon fontSize="small" />
                                    </div>
                                    <div>
                                        <h3 className="card-heading-title text-error">Low stock</h3>
                                        <p className="card-heading-sub">Parts at or below their reorder level</p>
                                    </div>
                                </div>
                                <span className="badge badge-error font-mono">
                                    {lowStockParts.length} parts
                                </span>
                            </div>

                            <div className="stock-list">
                                {lowStockParts.length === 0 ? (
                                    <div className="empty-widget-state" style={{ color: 'var(--status-success)' }}>
                                        Every part is above its reorder level.
                                    </div>
                                ) : (
                                    lowStockParts.slice(0, 5).map((part) => {
                                        const currentStock = part.stock_quantity !== undefined ? part.stock_quantity : (part.stock !== undefined ? part.stock : 0);
                                        const partName = part.part_name || part.name || 'Part';
                                        const threshold = part.reorder_threshold !== undefined ? part.reorder_threshold : 5;

                                        return (
                                            <div
                                                key={part.part_id}
                                                className="stock-row"
                                                onClick={() => navigate('/inventory')}
                                                style={{ cursor: 'pointer' }}
                                            >
                                                <div>
                                                    <span className="sku-tag font-mono">SKU: {part.sku}</span>
                                                    <p className="stock-name">{partName}</p>
                                                </div>
                                                <div className="stock-count text-error font-mono">
                                                    <strong>{currentStock} left</strong>
                                                    <span className="reorder-sub">Reorder at {threshold}</span>
                                                </div>
                                            </div>
                                        );
                                    })
                                )}
                            </div>

                            <button className="card-footer-btn outline-error" onClick={() => navigate('/inventory')}>
                                Open inventory
                            </button>
                        </article>
                    </div>
                </main>
            </div>
        </div>
    );
}