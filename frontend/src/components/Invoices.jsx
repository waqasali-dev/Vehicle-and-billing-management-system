import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import Sidebar from './Sidebar';
import TaxInvoiceModal from './TaxInvoiceModal';
import PaymentDialog, { methodLabel } from './PaymentDialog';
import VehicleVisual from './VehicleVisual';
import StyledLoading from './StyledLoading';
import './css/Invoices.css';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import SearchIcon from '@mui/icons-material/Search';
import RefreshIcon from '@mui/icons-material/Refresh';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import SettingsIcon from '@mui/icons-material/Settings';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import { useNotification } from '../context/NotificationContext';
import WorkshopSettingsModal from './WorkshopSettingsModal';
import { API_BASE_URL } from '../config/api';
// Local API URL fallback: 'http://localhost:5000/api'

export default function Invoices() {
    const { user, isOwner, isAdmin } = useAuth();
    const { currency, taxPercentage, formatCurrency } = useCurrency();
    const { showNotification } = useNotification();
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const [invoicesList, setInvoicesList] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [params] = useSearchParams();
    const [statusFilter, setStatusFilter] = useState(params.get('status') === 'unrecorded' ? 'unrecorded' : 'all');
    const [paying, setPaying] = useState(null); // the invoice whose payment is being recorded

    // Workshop Settings Modal (Admin)
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);

    // Selected Invoice for PDF Modal
    const [selectedInvoice, setSelectedInvoice] = useState(null);
    const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);

    const fetchInvoices = async () => {
        setIsLoading(true);
        try {
            const ownerId = isOwner && user?.owner_id ? user.owner_id : null;
            const url = ownerId
                ? `${API_BASE_URL}/invoices?owner_id=${encodeURIComponent(ownerId)}`
                : `${API_BASE_URL}/invoices`;

            const res = await fetch(url);
            if (res.ok) {
                const json = await res.json();
                if (json.success) {
                    const rawList = Array.isArray(json.data)
                        ? json.data
                        : Array.isArray(json.data?.invoices)
                            ? json.data.invoices
                            : Array.isArray(json.invoices)
                                ? json.invoices
                                : [];
                    const myInvoices = ownerId
                        ? rawList.filter((inv) => inv.owner_id === ownerId)
                        : rawList;
                    setInvoicesList(myInvoices);
                }
            }
        } catch (err) {
            console.error('Error fetching invoices:', err);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchInvoices();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.owner_id, user?.user_id, isOwner, isAdmin]);

    const handleViewPdf = async (inv) => {
        try {
            const res = await fetch(`${API_BASE_URL}/invoices/${encodeURIComponent(inv.invoice_id)}`);
            if (res.ok) {
                const json = await res.json();
                if (json.success && json.data) {
                    setSelectedInvoice(json.data);
                    setIsPdfModalOpen(true);
                    return;
                }
            }
            setSelectedInvoice(inv);
            setIsPdfModalOpen(true);
        } catch (err) {
            setSelectedInvoice(inv);
            setIsPdfModalOpen(true);
        }
    };

    // Update invoice status (Admin only action)
    const handleUpdateStatus = async (invoiceId, newStatus, e) => {
        if (e) e.stopPropagation();
        if (!isAdmin) return;
        // An invoice is only paid once we know how.
        if (newStatus === 'paid') { setPaying(invoicesList.find((inv) => inv.invoice_id === invoiceId)); return; }

        try {
            const res = await fetch(`${API_BASE_URL}/invoices/${encodeURIComponent(invoiceId)}/status`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: newStatus }),
            });
            const json = await res.json();
            if (res.ok && json.success) {
                setInvoicesList((prev) =>
                    prev.map((inv) =>
                        inv.invoice_id === invoiceId
                            ? { ...inv, ...(json.data || {}), status: newStatus }
                            : inv
                    )
                );
                showNotification(`Invoice ${invoiceId} status updated to ${newStatus.toUpperCase()}.`, 'success');
                fetchInvoices();
            } else {
                showNotification(json.error || 'Failed to update invoice status', 'error');
            }
        } catch (err) {
            console.error('Error updating status:', err);
            showNotification(`Error updating invoice status: ${err.message}`, 'error');
        }
    };

    // Filter Invoices
    const filteredInvoices = invoicesList.filter((inv) => {
        const search = searchTerm.toLowerCase();
        const matchesSearch =
            (inv.invoice_id || '').toLowerCase().includes(search) ||
            (inv.work_order_id || '').toLowerCase().includes(search) ||
            (inv.owner_name || '').toLowerCase().includes(search) ||
            `${inv.year || ''} ${inv.make || ''} ${inv.model || ''} ${inv.license_plate || ''}`.toLowerCase().includes(search);

        if (!matchesSearch) return false;

        const invStatus = (inv.status || 'pending').toLowerCase();
        if (statusFilter === 'pending') return invStatus === 'pending';
        if (statusFilter === 'paid') return invStatus === 'paid';
        if (statusFilter === 'overdue') return invStatus === 'overdue';
        if (statusFilter === 'unrecorded') return invStatus === 'paid' && !inv.payment_method;
        if (statusFilter === 'cancelled') return invStatus === 'cancelled';
        return true;
    });

    // Compute Live KPI Stats
    const totalPending = invoicesList
        .filter((inv) => (inv.status || '').toLowerCase() === 'pending')
        .reduce((sum, inv) => sum + parseFloat(inv.total_amount || 0), 0);

    const pendingCount = invoicesList.filter((inv) => (inv.status || '').toLowerCase() === 'pending').length;

    const totalCollected = invoicesList
        .filter((inv) => (inv.status || '').toLowerCase() === 'paid')
        .reduce((sum, inv) => sum + parseFloat(inv.total_amount || 0), 0);

    const totalOverdue = invoicesList
        .filter((inv) => (inv.status || '').toLowerCase() === 'overdue')
        .reduce((sum, inv) => sum + parseFloat(inv.total_amount || 0), 0);

    const overdueCount = invoicesList.filter((inv) => (inv.status || '').toLowerCase() === 'overdue').length;
    const unrecordedCount = invoicesList.filter((inv) => (inv.status || '').toLowerCase() === 'paid' && !inv.payment_method).length;
    const cancelledCount = invoicesList.filter((inv) => (inv.status || '').toLowerCase() === 'cancelled').length;

    return (
        <div className="invoices-layout">
            <Sidebar
                isOpen={isSidebarOpen}
                onClose={() => setIsSidebarOpen(false)}
            />

            <div className="invoices-wrapper">
                {/* Top Header Area */}
                <header className="invoices-header">
                    <div className="header-left">
                        <button
                            className="mobile-menu-btn"
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label="Open Navigation Menu"
                        >
                            <span className="material-symbols-outlined">menu</span>
                        </button>
                        <h2 className="header-title">{isOwner ? 'Invoices' : 'Billing'}</h2>
                    </div>

                    <div className="header-actions">
                        {/* Admin Global Search Bar (Hidden for Owner) */}
                        {!isOwner && (
                            <div className="search-box hide-mobile">
                                <SearchIcon className="search-icon" />
                                <input
                                    type="text"
                                    placeholder="Search invoice, order, owner or plate"
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                />
                            </div>
                        )}

                        {/* Admin Tax & Currency Configuration Trigger */}
                        {isAdmin && (
                            <button
                                type="button"
                                className="settings-trigger-btn"
                                onClick={() => setIsSettingsOpen(true)}
                                title="Configure workshop tax percentage & currency type"
                            >
                                <SettingsIcon fontSize="small" />
                                <span className="hide-mobile">Tax and currency</span>
                                <span className="settings-pill-badge">{taxPercentage}% | {currency.code}</span>
                            </button>
                        )}

                        <button className="icon-btn" onClick={fetchInvoices} title="Refresh Invoices">
                            <RefreshIcon fontSize="small" />
                        </button>
                    </div>
                </header>

                {/* Scrollable Main Area */}
                <main className="invoices-main">
                    <div className="content-container">
                        <div className="page-header">
                            <div>
                                <span className="page-eyebrow">{isOwner ? 'Your account' : 'Money in'}</span>
                                <h1 className="page-title">{isOwner ? 'Invoices and receipts' : 'Invoices'}</h1>
                                <p className="page-subtitle">
                                    {isOwner
                                        ? 'Your workshop tax invoices, payments and printable receipts.'
                                        : `Every tax invoice, its status and the ${taxPercentage}% VAT charged.`}
                                </p>
                            </div>
                        </div>
                        {/* Filters & Stats Bento Layout */}
                        <div className="bento-top-row">
                            {/* Filter By Status Panel */}
                            <div className="filter-card">
                                <h3 className="filter-title">Status</h3>
                                <div className="radio-group">
                                    <label className="radio-label">
                                        <input
                                            type="radio"
                                            name="status"
                                            value="all"
                                            checked={statusFilter === 'all'}
                                            onChange={() => setStatusFilter('all')}
                                        />
                                        <span>All ({invoicesList.length})</span>
                                    </label>
                                    <label className="radio-label">
                                        <input
                                            type="radio"
                                            name="status"
                                            value="pending"
                                            checked={statusFilter === 'pending'}
                                            onChange={() => setStatusFilter('pending')}
                                        />
                                        <span className="text-warning-hover">Pending ({pendingCount})</span>
                                    </label>
                                    <label className="radio-label">
                                        <input
                                            type="radio"
                                            name="status"
                                            value="paid"
                                            checked={statusFilter === 'paid'}
                                            onChange={() => setStatusFilter('paid')}
                                        />
                                        <span className="text-success-hover">Paid</span>
                                    </label>
                                    <label className="radio-label">
                                        <input
                                            type="radio"
                                            name="status"
                                            value="overdue"
                                            checked={statusFilter === 'overdue'}
                                            onChange={() => setStatusFilter('overdue')}
                                        />
                                        <span className="text-error-hover">Overdue ({overdueCount})</span>
                                    </label>
                                    <label className="radio-label">
                                        <input
                                            type="radio"
                                            name="status"
                                            value="cancelled"
                                            checked={statusFilter === 'cancelled'}
                                            onChange={() => setStatusFilter('cancelled')}
                                        />
                                        <span className="text-muted">Cancelled ({cancelledCount})</span>
                                    </label>
                                    {isAdmin && (unrecordedCount > 0 || statusFilter === 'unrecorded') && (
                                        <label className="radio-label">
                                            <input type="radio" name="status" value="unrecorded" checked={statusFilter === 'unrecorded'} onChange={() => setStatusFilter('unrecorded')} />
                                            <span>Payment method missing ({unrecordedCount})</span>
                                        </label>
                                    )}
                                </div>
                            </div>

                            {/* KPI Summary Grid */}
                            <div className="kpi-grid">
                                <div className="kpi-card">
                                    <div className="kpi-top">
                                        <span className="kpi-title">
                                            {isOwner ? 'Outstanding / Pending' : 'Total Pending / Outstanding'}
                                        </span>
                                        <AccessTimeIcon className="text-warning" />
                                    </div>
                                    <span className="kpi-value font-mono">{formatCurrency(totalPending)}</span>
                                    <span className="kpi-subtext text-warning font-mono">
                                        {pendingCount} Invoices
                                    </span>
                                </div>

                                <div className="kpi-card">
                                    <div className="kpi-top">
                                        <span className="kpi-title">
                                            {isOwner ? 'Total Settled / Paid' : 'Collected Revenue'}
                                        </span>
                                        <CheckCircleIcon className="text-success" />
                                    </div>
                                    <span className="kpi-value font-mono">{formatCurrency(totalCollected)}</span>
                                    <span className="kpi-subtext text-success font-mono">
                                        Settled Invoices
                                    </span>
                                </div>

                                <div className="kpi-card border-error">
                                    <div className="kpi-top">
                                        <span className="kpi-title">
                                            {isOwner ? 'Overdue Payment' : 'Overdue Invoices'}
                                        </span>
                                        <WarningAmberIcon className="text-error" />
                                    </div>
                                    <span className="kpi-value font-mono">{formatCurrency(totalOverdue)}</span>
                                    <span className="kpi-subtext text-error font-mono font-bold">
                                        {overdueCount} Action Required
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Invoices List Table Card */}
                        <div className="table-card">
                            <div className="table-responsive">
                                <table className="invoices-table stack-table">
                                    <thead>
                                        <tr>
                                            <th>Tax Invoice #</th>
                                            <th>Work Order</th>
                                            {!isOwner && <th>Owner / Customer</th>}
                                            <th>Vehicle [Plate]</th>
                                            <th>Subtotal</th>
                                            <th>VAT</th>
                                            <th>TOTAL ({currency.code || currency.symbol})</th>
                                            <th>Date Issued</th>
                                            <th>Status</th>
                                            <th className="text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {isLoading ? (
                                            <tr>
                                                <td colSpan={isOwner ? "9" : "10"} className="loading-cell">
                                                    <StyledLoading
                                                        variant="table"
                                                        size="sm"
                                                        message="Loading invoice records..."
                                                        subtitle="Querying tax invoices, line items & payment settlements"
                                                        icon="receipt_long"
                                                        badge="Billing Ledgers"
                                                    />
                                                </td>
                                            </tr>
                                        ) : filteredInvoices.length === 0 ? (
                                            <tr>
                                                <td colSpan={isOwner ? "9" : "10"} className="empty-table-state">
                                                    {isOwner
                                                        ? 'No billing invoices found for your account. Once your vehicle service is ready for pickup, official tax invoices will be listed here.'
                                                        : 'No invoices found matching criteria. Invoices are generated automatically in Work Order Details once repairs are ready for pickup.'}
                                                </td>
                                            </tr>
                                        ) : (
                                            filteredInvoices.map((inv) => (
                                                <tr
                                                    key={inv.invoice_id}
                                                    className="table-row"
                                                    style={{ cursor: 'pointer' }}
                                                    onClick={() => handleViewPdf(inv)}
                                                >
                                                    <td data-label="Invoice" data-place="id" className="font-mono inv-id">{inv.invoice_id}</td>
                                                    <td data-label="Work order" className="font-mono cell-wo">
                                                        {inv.work_order_id}
                                                    </td>
                                                    {!isOwner && (
                                                        <td data-label="Customer">
                                                            <div className="owner-name font-bold">
                                                                {inv.owner_name} {inv.owner_is_vip && <span className="vip-star" title="VIP customer">★</span>}
                                                            </div>
                                                            <div className="font-mono cell-sub">{inv.owner_phone}</div>
                                                            {inv.customer_vat && (
                                                                <div
                                                                    className="font-mono inv-cust-vat"
                                                                    title={`Customer VAT: ${inv.customer_vat}`}
                                                                >
                                                                    VAT: {inv.customer_vat}
                                                                </div>
                                                            )}
                                                        </td>
                                                    )}
                                                    <td data-label="Vehicle" data-place="full">
                                                        <div className="inv-vehicle">
                                                            <VehicleVisual
                                                                type={inv.vehicle_type}
                                                                make={inv.make}
                                                                model={inv.model}
                                                                size="xs"
                                                                showBadge={false}
                                                            />
                                                            <div>
                                                                <div className="vehicle-desc">
                                                                    {inv.year} {inv.make} {inv.model}
                                                                </div>
                                                                <div className="font-mono cell-sub">
                                                                    {inv.license_plate}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td data-label="Subtotal" className="font-mono">{formatCurrency(inv.subtotal)}</td>
                                                    <td data-label="VAT" className="font-mono">
                                                        <div className="cell-strong">{formatCurrency(inv.tax_amount)}</div>
                                                        <span
                                                            className={`inv-vat-rate-tag ${(inv.status || '').toLowerCase() === 'paid' ? 'is-locked' : parseFloat(inv.tax_percentage) !== parseFloat(taxPercentage) ? 'is-custom' : ''}`}
                                                            title={(() => {
                                                                const resolvedTax = parseFloat(inv.tax_percentage ?? taxPercentage ?? 5);
                                                                return (inv.status || '').toLowerCase() === 'paid'
                                                                    ? `Settled Invoice: ${resolvedTax}% VAT permanently locked`
                                                                    : `VAT rate: ${resolvedTax}%`;
                                                            })()}
                                                        >
                                                            
                                                            {parseFloat(inv.tax_percentage ?? taxPercentage ?? 5)}% VAT
                                                        </span>
                                                    </td>
                                                    <td data-label="Total" className="font-mono amount-text">
                                                        {formatCurrency(inv.total_amount)}
                                                    </td>
                                                    <td data-label="Issued" className="text-muted font-mono">{inv.date_issued}</td>
                                                    <td data-label="Status" data-place="top" onClick={(e) => e.stopPropagation()}>
                                                        {isAdmin ? (
                                                            /* Admin: Interactive Status Dropdown */
                                                            <select
                                                                className={`status-dropdown-select status-${(inv.status || 'pending').toLowerCase()}`}
                                                                value={(inv.status || 'pending').toLowerCase()}
                                                                onChange={(e) => handleUpdateStatus(inv.invoice_id, e.target.value, e)}
                                                                title="Admin: Change invoice payment status"
                                                            >
                                                                <option value="pending">Pending</option>
                                                                <option value="paid">Paid</option>
                                                                <option value="overdue">Overdue</option>
                                                                <option value="cancelled">Cancelled</option>
                                                            </select>
                                                        ) : (
                                                            /* Owner: Read-Only Status Badge */
                                                            <span className={`status-pill pill-${(inv.status || 'pending').toLowerCase()}`}>
                                                                {(inv.status || 'pending')}
                                                            </span>
                                                        )}
                                                        {inv.status === 'paid' && (isAdmin
                                                            ? <button type="button" className={`inv-method ${inv.payment_method ? '' : 'missing'}`} onClick={() => setPaying(inv)} title="Change how it was paid">{inv.payment_method ? methodLabel(inv.payment_method) : 'How was it paid?'}</button>
                                                            : inv.payment_method && <span className="inv-method">{methodLabel(inv.payment_method)}</span>)}
                                                    </td>
                                                    <td data-label="Actions" data-place="actions" className="text-right">
                                                        <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                                                            {isAdmin && inv.status !== 'paid' && (
                                                                <button
                                                                    type="button"
                                                                    className="action-icon-btn is-pay"
                                                                    title="Mark as paid"
                                                                    onClick={(e) => handleUpdateStatus(inv.invoice_id, 'paid', e)}
                                                                >
                                                                    <CheckCircleIcon fontSize="small" />
                                                                </button>
                                                            )}
                                                            <button
                                                                type="button"
                                                                className="action-icon-btn"
                                                                title="View & Print Official Tax Invoice PDF"
                                                                onClick={() => handleViewPdf(inv)}
                                                            >
                                                                <PictureAsPdfIcon fontSize="small" />
                                                            </button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>

                            {/* Table Pagination Footer */}
                            <div className="table-pagination">
                                <span className="pagination-info">
                                    Showing {filteredInvoices.length} of {invoicesList.length} total invoices
                                </span>
                            </div>
                        </div>
                    </div>
                </main>
            </div>

            {paying && (
                <PaymentDialog
                    key={paying.invoice_id}
                    invoice={paying}
                    formatCurrency={formatCurrency}
                    onClose={() => setPaying(null)}
                    onSaved={(saved, method) => {
                        showNotification(`${paying.invoice_id} is paid: ${methodLabel(method).toLowerCase()}.`, 'success');
                        setPaying(null);
                        fetchInvoices();
                    }}
                />
            )}

            {/* Official Tax Invoice PDF Modal */}
            {isPdfModalOpen && selectedInvoice && (
                <TaxInvoiceModal
                    invoice={selectedInvoice}
                    onClose={() => setIsPdfModalOpen(false)}
                    onInvoiceUpdated={(updated) => {
                        setSelectedInvoice(updated);
                        setInvoicesList((prev) =>
                            prev.map((inv) =>
                                (inv.invoice_id === updated.invoice_id || inv.work_order_id === updated.work_order_id)
                                    ? { ...inv, ...updated }
                                    : inv
                            )
                        );
                        fetchInvoices();
                    }}
                />
            )}

            {/* Admin Workshop Billing & Currency Settings Modal */}
            <WorkshopSettingsModal
                isOpen={isSettingsOpen}
                onClose={() => setIsSettingsOpen(false)}
                onSaved={() => {
                    fetchInvoices();
                }}
            />
        </div>
    );
}