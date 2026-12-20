import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import Sidebar from './Sidebar';
import StyledLoading from './StyledLoading';
import VehicleVisual from './VehicleVisual';
import { useCurrency } from '../context/CurrencyContext';
import './css/WorkOrders.css';
import { API_BASE_URL } from '../config/api';
// Local API URL fallback: 'http://localhost:5000/api'

const getStatusBadgeInfo = (status) => {
    switch (status) {
        case 'received':
            return { label: 'Received', type: 'received', icon: 'pending_actions' };
        case 'scheduled':
            return { label: 'Scheduled', type: 'scheduled', icon: 'calendar_month' };
        case 'diagnosed':
            return { label: 'Diagnosed', type: 'neutral', icon: 'handyman' };
        case 'in_progress':
            return { label: 'In progress', type: 'progress', icon: 'build' };
        case 'ready':
            return { label: 'Ready', type: 'ready', icon: 'task_alt' };
        case 'completed':
            return { label: 'Completed', type: 'success', icon: 'check_circle' };
        case 'cancelled':
            return { label: 'Cancelled', type: 'error', icon: 'cancel' };
        default:
            return { label: (status || 'UNKNOWN').toUpperCase(), type: 'neutral', icon: 'schedule' };
    }
};

const getInitials = (name) => {
    if (!name) return '??';
    const parts = name.trim().split(' ');
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

const resolveOrderAmount = (order) => {
    const actual = parseFloat(order.total_cost);
    const estimated = parseFloat(order.estimated_cost);
    if (Number.isFinite(actual) && actual > 0) return actual;
    if (Number.isFinite(estimated) && estimated > 0) return estimated;
    return Number.isFinite(actual) ? actual : 0;
};

const hasDangerousFormulaPrefix = (str) => {
    for (let i = 0; i < str.length; i += 1) {
        const code = str.charCodeAt(i);
        if (code === 9 || code === 10 || code === 13) return true;
        if (code <= 32) continue;
        return '=+-@%'.includes(str[i]);
    }
    return false;
};

const escapeCsvCell = (val) => {
    if (val === null || val === undefined) return '""';
    let str = String(val).replace(/"/g, '""');
    if (hasDangerousFormulaPrefix(str)) {
        str = `'${str}`;
    }
    return `"${str}"`;
};

export default function WorkOrders() {
    const navigate = useNavigate();
    const { currency, formatCurrency } = useCurrency();
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const [workOrders, setWorkOrders] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [filterTerm, setFilterTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [notification, setNotification] = useState(null);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [isDeleting, setIsDeleting] = useState(false);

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
            const res = await fetch(`${API_BASE_URL}/work-orders`);
            if (res.ok) {
                const json = await res.json();
                if (json.success && Array.isArray(json.data)) {
                    setWorkOrders(json.data);
                }
            } else {
                showNotification('Failed to fetch work orders from server', 'error');
            }
        } catch (err) {
            console.error('Error fetching work orders:', err);
            showNotification(`Server error: ${err.message}`, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    const handleConfirmDelete = async () => {
        if (!deleteTarget) return;

        setIsDeleting(true);
        try {
            const res = await fetch(`${API_BASE_URL}/work-orders/${deleteTarget.work_order_id}`, {
                method: 'DELETE',
            });
            const data = await res.json();

            if (!res.ok) {
                showNotification(data.error || 'Failed to delete work order.', 'error');
                return;
            }

            showNotification(`Work order [${deleteTarget.work_order_id}] was deleted successfully!`, 'success');
            setDeleteTarget(null);
            fetchWorkOrders();
        } catch (err) {
            showNotification(`Error deleting work order: ${err.message}`, 'error');
        } finally {
            setIsDeleting(false);
        }
    };

    useEffect(() => {
        fetchWorkOrders();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Filter Logic: Combine header searchTerm and toolbar filterTerm with logical AND
    const matchesOrderQuery = (order, rawQuery) => {
        const q = rawQuery.trim().toLowerCase();
        if (!q) return true;
        return (
            (order.work_order_id || '').toLowerCase().includes(q) ||
            (order.make || '').toLowerCase().includes(q) ||
            (order.model || '').toLowerCase().includes(q) ||
            (order.vin || '').toLowerCase().includes(q) ||
            (order.license_plate || '').toLowerCase().includes(q) ||
            (order.owner_name || '').toLowerCase().includes(q) ||
            (order.assigned_staff_name || '').toLowerCase().includes(q)
        );
    };

    const filteredOrders = workOrders.filter((order) => {
        const matchesQuery = matchesOrderQuery(order, searchTerm) && matchesOrderQuery(order, filterTerm);
        const matchesStatus = statusFilter === 'all' || order.status === statusFilter;
        return matchesQuery && matchesStatus;
    });

    // KPI Metrics calculation
    const inProgressCount = workOrders.filter((w) => w.status === 'in_progress').length;
    const receivedCount = workOrders.filter((w) => w.status === 'received').length;
    const scheduledCount = workOrders.filter((w) => w.status === 'scheduled').length;
    const diagnosedCount = workOrders.filter((w) => w.status === 'diagnosed').length;
    const readyPickupCount = workOrders.filter((w) => w.status === 'ready').length;
    const completedCount = workOrders.filter((w) => w.status === 'completed').length;

    const handleExportCSV = () => {
        if (!filteredOrders.length) {
            showNotification('No orders to export', 'warning');
            return;
        }
        const parsedDecimals = Number(currency?.decimals);
        const decimals = Number.isInteger(parsedDecimals) ? parsedDecimals : 2;
        const headers = ['Work Order ID', 'Status', 'Make', 'Model', 'Year', 'Plate', 'VIN', 'Owner', 'Lead Tech', 'Bay', 'Total Cost', 'Created At'];
        const rows = filteredOrders.map((o) => [
            escapeCsvCell(o.work_order_id),
            escapeCsvCell(o.status),
            escapeCsvCell(o.make || ''),
            escapeCsvCell(o.model || ''),
            escapeCsvCell(o.year || ''),
            escapeCsvCell(o.license_plate || ''),
            escapeCsvCell(o.vin || ''),
            escapeCsvCell(o.owner_name || ''),
            escapeCsvCell(o.assigned_staff_name || ''),
            escapeCsvCell(o.bay_assigned || ''),
            escapeCsvCell(resolveOrderAmount(o).toFixed(decimals)),
            escapeCsvCell(o.created_at || ''),
        ]);
        const csvString = '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
        const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        const now = new Date();
        const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        link.href = url;
        link.download = `precision_garage_work_orders_${localDate}.csv`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        showNotification(`Exported ${filteredOrders.length} orders to CSV successfully!`, 'success');
    };

    return (
        <div className="orders-layout">
            {/* Sidebar Component */}
            <Sidebar
                isOpen={isSidebarOpen}
                onClose={() => setIsSidebarOpen(false)}
            />

            {/* Main Viewport Container */}
            <div className="orders-wrapper">
                {/* Top Header Bar */}
                <header className="orders-header">
                    <div className="header-left">
                        <button
                            className="mobile-menu-btn"
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label="Open Navigation Menu"
                        >
                            <span className="material-symbols-outlined">menu</span>
                        </button>

                        <div className="search-box">
                            <span className="material-symbols-outlined search-icon">search</span>
                            <input
                                type="text"
                                placeholder="Search Work Orders, VIN, or Owners..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                        </div>
                    </div>

                    <div className="header-right">
                        <button className="icon-btn" onClick={fetchWorkOrders} title="Refresh Work Orders">
                            <span className="material-symbols-outlined">refresh</span>
                        </button>
                    </div>
                </header>

                {/* Scrollable Main Area */}
                <main className="orders-main">
                    <div className="content-container">
                        {/* Toast Alert */}
                        {notification && (
                            <div className={`orders-toast toast-${notification.type}`}>
                                <span>{notification.msg}</span>
                            </div>
                        )}

                        {/* Page Title & Action Buttons */}
                        <div className="page-header">
                            <div>
                                <span className="page-eyebrow">Shop floor</span>
                                <h1 className="page-title">Work orders</h1>
                                <p className="page-subtitle">Every job from check-in to pickup. Pick a stage to narrow the list.</p>
                            </div>

                            <div className="action-buttons">
                                <button
                                    type="button"
                                    className="secondary-btn"
                                    onClick={() => setStatusFilter(statusFilter === 'all' ? 'in_progress' : 'all')}
                                >
                                    <span className="material-symbols-outlined">filter_list</span>
                                    <span>{statusFilter === 'all' ? 'Filter: All' : `Filter: ${statusFilter.toUpperCase()}`}</span>
                                </button>
                                <Link to="/intake" className="primary-btn" style={{ textDecoration: 'none' }}>
                                    <span className="material-symbols-outlined">add</span>
                                    <span>Check in vehicle</span>
                                </Link>
                            </div>
                        </div>

                        {/* Visual Interactive Lifecycle Stepper Pipeline */}
                        <div className="wo-lifecycle-pipeline">
                            <div className="pipeline-header">
                                <span className="pipeline-title">
                                    <span className="material-symbols-outlined">timeline</span>
                                    <span>Job stages</span>
                                </span>
                                <span className="pipeline-hint">Select a stage to filter</span>
                            </div>
                            <div className="pipeline-steps-grid">
                                {[
                                    { key: 'received', step: '01', label: 'Received', icon: 'pending_actions', count: receivedCount, color: 'var(--info)' },
                                    { key: 'scheduled', step: '02', label: 'Scheduled', icon: 'calendar_month', count: scheduledCount, color: 'var(--success)' },
                                    { key: 'diagnosed', step: '03', label: 'Diagnosed', icon: 'handyman', count: diagnosedCount, color: 'var(--info)' },
                                    { key: 'in_progress', step: '04', label: 'In progress', icon: 'build', count: inProgressCount, color: 'var(--warning)' },
                                    { key: 'ready', step: '05', label: 'Ready', icon: 'task_alt', count: readyPickupCount, color: 'var(--success)' },
                                    { key: 'completed', step: '06', label: 'Completed', icon: 'check_circle', count: completedCount, color: 'var(--success)' },
                                ].map((s) => (
                                    <div
                                        key={s.key}
                                        className={`pipeline-step-box ${statusFilter === s.key ? 'active' : ''}`}
                                        onClick={() => setStatusFilter(statusFilter === s.key ? 'all' : s.key)}
                                        role="button"
                                        tabIndex={0}
                                        title={`Filter by ${s.label}`}
                                    >
                                        <div className="step-box-top">
                                            <span className="step-seq font-mono">{s.step}</span>
                                            <span className="step-count font-mono" style={{ color: s.color }}>{s.count}</span>
                                        </div>
                                        <div className="step-box-main">
                                            <span className="material-symbols-outlined step-box-icon" style={{ color: s.color }}>
                                                {s.icon}
                                            </span>
                                            <span className="step-box-label">{s.label}</span>
                                        </div>
                                        {statusFilter === s.key && (
                                            <div className="step-active-glow-bar" style={{ backgroundColor: s.color }} />
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>

                        {/* Table Container */}
                        <div className="table-card">
                            {/* Table Toolbar */}
                            <div className="table-toolbar">
                                <div className="toolbar-search">
                                    <span className="material-symbols-outlined">search</span>
                                    <input
                                        type="text"
                                        placeholder="Filter this list"
                                        value={filterTerm}
                                        onChange={(e) => setFilterTerm(e.target.value)}
                                    />
                                </div>
                                <div className="toolbar-actions">
                                    <button
                                        className="toolbar-btn export-csv-btn"
                                        title="Export orders as CSV"
                                        onClick={handleExportCSV}
                                    >
                                        <span className="material-symbols-outlined">download</span>
                                        <span>Export CSV</span>
                                    </button>
                                    <button className="toolbar-btn" title="Refresh Live Data" onClick={fetchWorkOrders}>
                                        <span className="material-symbols-outlined">refresh</span>
                                    </button>
                                </div>
                            </div>

                            {/* Data Table */}
                            <div className="table-responsive">
                                <table className="orders-table stack-table">
                                    <thead>
                                        <tr>
                                            <th>Order</th>
                                            <th>Vehicle</th>
                                            <th>Owner</th>
                                            <th>Status</th>
                                            <th>Technician</th>
                                            <th>Bay</th>
                                            <th className="text-right">Total ({currency?.code || currency?.symbol || '$'})</th>
                                            <th>Checked in</th>
                                            <th className="text-right"><span className="sr-only">Actions</span></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {isLoading ? (
                                            <tr>
                                                <td colSpan="9" className="loading-cell">
                                                    <StyledLoading
                                                        variant="table"
                                                        size="sm"
                                                        message="Loading workshop work orders..."
                                                        subtitle="Syncing repair jobs, client vehicles & technicians"
                                                        icon="build"
                                                        badge="Work Orders"
                                                    />
                                                </td>
                                            </tr>
                                        ) : filteredOrders.length === 0 ? (
                                            <tr>
                                                <td colSpan="9" className="empty-table-state">
                                                    No work orders match this view. <Link to="/intake">Check in a vehicle</Link> to open one.
                                                </td>
                                            </tr>
                                        ) : (
                                            filteredOrders.map((order) => {
                                                const badge = getStatusBadgeInfo(order.status);
                                                const formattedDate = order.created_at
                                                    ? new Date(order.created_at).toLocaleDateString('en-US', {
                                                          month: 'short',
                                                          day: 'numeric',
                                                          hour: '2-digit',
                                                          minute: '2-digit',
                                                      })
                                                    : '--';

                                                return (
                                                    <tr
                                                        key={order.work_order_id}
                                                        className="table-row"
                                                        style={{ cursor: 'pointer' }}
                                                        onClick={() => navigate(`/work-orders/${order.work_order_id}`)}
                                                    >
                                                        <td data-label="Order" data-place="id" className="font-mono wo-id">{order.work_order_id}</td>
                                                        <td data-label="Vehicle" data-place="full">
                                                            <div className="vehicle-cell">
                                                                <div className="vehicle-visual-wrapper">
                                                                    <VehicleVisual
                                                                        size="sm"
                                                                        type={order.vehicle_type}
                                                                        make={order.make}
                                                                        model={order.model}
                                                                    />
                                                                </div>
                                                                <div className="vehicle-details-stack">
                                                                    <div className="vehicle-name-row">
                                                                        <span className="vehicle-name">
                                                                            {order.year} {order.make} {order.model}
                                                                        </span>
                                                                        <span className="vehicle-type-tag font-mono">
                                                                            {order.vehicle_type || 'SEDAN'}
                                                                        </span>
                                                                    </div>
                                                                    <div className="vehicle-vin font-mono">
                                                                        {order.license_plate ? `Plate: ${order.license_plate}` : `VIN: ${order.vin}`}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        </td>
                                                        <td data-label="Owner">
                                                            <div
                                                                className="owner-cell"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    if (order.owner_id) navigate(`/owners/${order.owner_id}`);
                                                                    else navigate('/owners');
                                                                }}
                                                            >
                                                                <div className="avatar-circle">{getInitials(order.owner_name)}</div>
                                                                <span>
                                                                    {order.owner_name} {order.owner_is_vip && <span className="vip-star" title="VIP customer">★</span>}
                                                                </span>
                                                            </div>
                                                        </td>
                                                        <td data-label="Status" data-place="top">
                                                            <span className={`status-pill status-${badge.type}`}>
                                                                {badge.type === 'progress' && (
                                                                    <span className="status-dot animate-pulse"></span>
                                                                )}
                                                                <span className="material-symbols-outlined status-icon">
                                                                    {badge.icon}
                                                                </span>
                                                                {badge.label}
                                                            </span>
                                                        </td>
                                                        <td data-label="Technician" className="text-muted">
                                                            {order.assigned_staff_name || (
                                                                <span className="cell-unassigned">Unassigned</span>
                                                            )}
                                                        </td>
                                                        <td data-label="Bay" className="font-mono cell-bay">
                                                            {order.bay_assigned || '--'}
                                                        </td>
                                                        <td data-label="Total" className="font-mono cell-money">
                                                            {formatCurrency(resolveOrderAmount(order))}
                                                        </td>
                                                        <td data-label="Checked in" className="font-mono cell-date">
                                                            {formattedDate}
                                                        </td>
                                                        <td data-label="Actions" data-place="actions" className="text-right">
                                                            <div className="row-actions">
                                                                {(order.status === 'received' || order.status === 'diagnosed') && (
                                                                    <button
                                                                        type="button"
                                                                        title="Delete work order (Receive / Diagnose phase only)"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            setDeleteTarget(order);
                                                                        }}
                                                                        className="row-delete-btn"
                                                                    >
                                                                        <span className="material-symbols-outlined">delete</span>
                                                                    </button>
                                                                )}

                                                                <button
                                                                    type="button"
                                                                    className="view-order-btn"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        navigate(`/work-orders/${order.work_order_id}`);
                                                                    }}
                                                                >
                                                                    <span className="material-symbols-outlined">arrow_forward</span>
                                                                </button>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                );
                                            })
                                        )}
                                    </tbody>
                                </table>
                            </div>

                            {/* Table Pagination */}
                            <div className="table-pagination">
                                <span className="pagination-info">
                                    Showing {filteredOrders.length} of {workOrders.length} work orders
                                </span>
                            </div>
                        </div>
                    </div>
                </main>
            </div>

            {/* Modal Overlay: Delete Work Order Confirmation */}
            {deleteTarget && (
                <div className="modal-overlay" onClick={() => !isDeleting && setDeleteTarget(null)}>
                    <div className="modal-content confirm-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="wo-delete-title">
                        <div className="modal-header">
                            <div className="modal-title-group">
                                <span className="modal-icon is-danger"><span className="material-symbols-outlined">delete</span></span>
                                <div>
                                    <h3 className="modal-title" id="wo-delete-title">Delete this work order?</h3>
                                    <p className="modal-subtitle">It will be removed from the workshop queue.</p>
                                </div>
                            </div>
                        </div>
                        <div className="modal-body">
                            <dl className="confirm-facts">
                                <dt>Order</dt><dd className="font-mono">{deleteTarget.work_order_id}</dd>
                                <dt>Vehicle</dt><dd>{deleteTarget.year} {deleteTarget.make} {deleteTarget.model}</dd>
                                <dt>Owner</dt><dd>{deleteTarget.owner_name}</dd>
                                <dt>Stage</dt><dd><span className={`badge ${deleteTarget.status}`}>{String(deleteTarget.status || '').replace('_', ' ')}</span></dd>
                            </dl>
                            <p className="confirm-note">Parts allocated to this job go back into inventory stock.</p>
                        </div>
                        <div className="modal-footer-actions">
                            <button type="button" className="btn-modal-cancel" onClick={() => setDeleteTarget(null)} disabled={isDeleting}>Cancel</button>
                            <button type="button" className="danger-btn is-solid" onClick={handleConfirmDelete} disabled={isDeleting}>
                                <span className="material-symbols-outlined">delete</span>
                                {isDeleting ? 'Deleting' : 'Delete work order'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}