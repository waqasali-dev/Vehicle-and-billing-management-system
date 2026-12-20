import React, { useState, useEffect, useMemo, useRef } from 'react';
import Sidebar from './Sidebar';
import StyledLoading from './StyledLoading';
import PartPriceGraphModal from './PartPriceGraphModal';
import SupplierPayment from './SupplierPayment';
import { localToday } from './PaymentDialog';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import './css/Inventory.css';
import { API_BASE_URL } from '../config/api';
// Local API URL fallback: 'http://localhost:5000/api'

const DEFAULT_CATEGORIES = [
    'Brakes',
    'Fluids & Oils',
    'Filters',
    'Ignition & Spark',
    'Electrical & Battery',
    'Suspension & Steering',
    'Tires & Wheels',
    'Exhaust',
    'Engine Components',
    'General Hardware',
];

const INITIAL_FORM_STATE = {
    sku: '',
    part_name: '',
    category: 'Brakes',
    stock_quantity: '10',
    reorder_threshold: '5',
    unit_cost: '0.00',
    selling_price: '0.00',
    received_date: '',
    supplier_name: '',
    supplier_invoice: '',
    paid_with: '',
};

export default function Inventory() {
    const { isAdmin } = useAuth();
    const { currency, formatCurrency, valuationMethod, openSettingsModal } = useCurrency();
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const [items, setItems] = useState([]);
    const [kpi, setKpi] = useState({
        totalValue: '--',
        lowStockAlerts: 0,
        totalItems: 0,
        totalSKUs: 0,
        categoriesCount: 0,
    });
    const [isLoading, setIsLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');

    // Add Part Modal
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [formData, setFormData] = useState(INITIAL_FORM_STATE);
    const [isSubmitting, setIsSubmitting] = useState(false);

    // Restock Modal State (Multi-batch pricing under same SKU)
    const [isRestockModalOpen, setIsRestockModalOpen] = useState(false);
    const [restockTarget, setRestockTarget] = useState(null);
    const [restockQty, setRestockQty] = useState('10');
    const [restockUnitCost, setRestockUnitCost] = useState('');
    const [restockSellingPrice, setRestockSellingPrice] = useState('');
    const [restockBatchNumber, setRestockBatchNumber] = useState('');
    const [restockSupplier, setRestockSupplier] = useState('');
    const [restockSupplierInvoice, setRestockSupplierInvoice] = useState('');
    const [restockNotes, setRestockNotes] = useState('');
    const [restockDate, setRestockDate] = useState('');
    const [restockPaidWith, setRestockPaidWith] = useState('');
    const [isRestocking, setIsRestocking] = useState(false);

    // Part Details & Price Evolution Graph Modal State
    const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
    const [selectedDetailPartId, setSelectedDetailPartId] = useState(null);

    // Edit Part Modal State
    const [isEditModalOpen, setIsEditModalOpen] = useState(false);
    const [editTarget, setEditTarget] = useState(null);
    const [editFormData, setEditFormData] = useState({
        sku: '',
        part_name: '',
        category: 'General Hardware',
        stock_quantity: '0',
        reorder_threshold: '5',
        unit_cost: '0.00',
        selling_price: '0.00',
    });
    const [isEditing, setIsEditing] = useState(false);

    // Delete Confirmation Modal State
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [isDeleting, setIsDeleting] = useState(false);

    // Toast Notification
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
        notificationTimerRef.current = setTimeout(() => setNotification(null), 4500);
    };

    const parsedDecimals = Number(currency?.decimals);
    const currDecimals = Number.isInteger(parsedDecimals) ? Math.max(0, Math.min(4, parsedDecimals)) : 2;
    const priceStep = currDecimals === 0 ? '1' : `0.${'0'.repeat(currDecimals - 1)}1`;

    const editCategoryOptions = useMemo(() => {
        const list = [...DEFAULT_CATEGORIES];
        if (editFormData.category && !list.includes(editFormData.category)) {
            list.unshift(editFormData.category);
        }
        return list;
    }, [editFormData.category]);

    // Fetch live inventory data from PostgreSQL via backend API
    const loadInventoryData = async () => {
        setIsLoading(true);
        try {
            const res = await fetch(`${API_BASE_URL}/inventory`);
            if (res.ok) {
                const json = await res.json();
                if (json.success) {
                    setItems(json.data || []);
                    if (json.kpi) {
                        setKpi(json.kpi);
                    }
                }
            }
        } catch (err) {
            console.error('Failed to load inventory:', err);
            showNotification('Could not connect to inventory database', 'error');
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        loadInventoryData();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleFormChange = (e) => {
        const { name, value } = e.target;
        setFormData((prev) => ({
            ...prev,
            [name]: name === 'sku' ? value.toUpperCase() : value,
        }));
    };

    const handleOpenModal = () => {
        if (!isAdmin) return;
        setFormData(INITIAL_FORM_STATE);
        setIsModalOpen(true);
    };

    const handleCloseModal = () => {
        setIsModalOpen(false);
    };

    // Open Restock Modal for a specific part
    const handleOpenRestockModal = (item) => {
        if (!isAdmin) return;
        setRestockTarget(item);
        setRestockQty('10');
        setRestockUnitCost(item.unit_cost !== undefined ? String(item.unit_cost) : '');
        setRestockSellingPrice(item.selling_price !== undefined ? String(item.selling_price) : '');
        setRestockBatchNumber('');
        setRestockSupplier('');
        setRestockSupplierInvoice('');
        setRestockNotes('');
        setRestockDate(localToday());
        setRestockPaidWith('');
        setIsRestockModalOpen(true);
    };

    const handleCloseRestockModal = () => {
        setIsRestockModalOpen(false);
        setRestockTarget(null);
    };

    // Open Part Details & Price Evolution Graph
    const handleOpenDetails = (item) => {
        setSelectedDetailPartId(item.part_id);
        setIsDetailsModalOpen(true);
    };

    const handleCloseDetails = () => {
        setIsDetailsModalOpen(false);
        setSelectedDetailPartId(null);
    };

    const handleAddPart = async (e) => {
        e.preventDefault();
        if (!isAdmin) return;

        if (!formData.sku.trim() || !formData.part_name.trim()) {
            showNotification('SKU and Part Name are required.', 'error');
            return;
        }

        const parsedStock = parseInt(formData.stock_quantity, 10);
        const parsedThreshold = parseInt(formData.reorder_threshold, 10);
        const parsedCost = parseFloat(formData.unit_cost);
        const parsedPrice = parseFloat(formData.selling_price);

        setIsSubmitting(true);
        try {
            const res = await fetch(`${API_BASE_URL}/inventory`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    sku: formData.sku.trim(),
                    part_name: formData.part_name.trim(),
                    category: formData.category,
                    stock_quantity: Number.isInteger(parsedStock) && parsedStock >= 0 ? parsedStock : 0,
                    reorder_threshold: Number.isInteger(parsedThreshold) && parsedThreshold >= 0 ? parsedThreshold : 5,
                    unit_cost: Number.isFinite(parsedCost) && parsedCost >= 0 ? parsedCost : 0.0,
                    selling_price: Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 0.0,
                    received_date: formData.received_date || undefined,
                    supplier_name: formData.supplier_name,
                    supplier_invoice: formData.supplier_invoice,
                    paid_with: formData.paid_with || undefined,
                }),
            });

            const data = await res.json();

            if (!res.ok) {
                showNotification(data.error || 'Failed to add part to inventory.', 'error');
                return;
            }

            showNotification(`Part [${data.data.sku}] ${data.data.part_name} added to inventory!`, 'success');
            setIsModalOpen(false);
            setFormData(INITIAL_FORM_STATE);
            loadInventoryData();
        } catch (err) {
            showNotification(`Server error: ${err.message}`, 'error');
        } finally {
            setIsSubmitting(false);
        }
    };

    // Submit Restock Quantity with custom batch price
    const handleRestockSubmit = async (e) => {
        e.preventDefault();

        if (!restockTarget) return;

        const qty = parseInt(restockQty, 10);
        if (isNaN(qty) || qty <= 0) {
            showNotification('Please enter a valid positive quantity to add.', 'error');
            return;
        }

        setIsRestocking(true);
        try {
            const res = await fetch(`${API_BASE_URL}/inventory/${restockTarget.part_id}/restock`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    added_quantity: qty,
                    unit_cost: restockUnitCost !== '' && !isNaN(parseFloat(restockUnitCost)) ? parseFloat(restockUnitCost) : undefined,
                    selling_price: restockSellingPrice !== '' && !isNaN(parseFloat(restockSellingPrice)) ? parseFloat(restockSellingPrice) : undefined,
                    batch_number: restockBatchNumber.trim() || undefined,
                    supplier_name: restockSupplier.trim() || undefined,
                    supplier_invoice: restockSupplierInvoice.trim() || undefined,
                    notes: restockNotes.trim() || undefined,
                    received_date: restockDate || undefined,
                    paid_with: restockPaidWith || undefined,
                }),
            });

            const data = await res.json();

            if (!res.ok) {
                showNotification(data.error || 'Failed to restock part.', 'error');
                return;
            }

            showNotification(
                `Restocked +${qty} units of [${restockTarget.sku}]! Added under new batch. Total stock: ${data.data.stock_quantity}`,
                'success'
            );
            setIsRestockModalOpen(false);
            setRestockTarget(null);
            loadInventoryData();
        } catch (err) {
            showNotification(`Restock error: ${err.message}`, 'error');
        } finally {
            setIsRestocking(false);
        }
    };

    // Edit Part Modal Handlers
    const handleOpenEditModal = (item) => {
        if (!isAdmin) return;
        setEditTarget(item);
        setEditFormData({
            sku: item.sku || '',
            part_name: item.part_name || item.name || '',
            category: item.category || 'General Hardware',
            stock_quantity: String(item.stock_quantity ?? item.stock ?? 0),
            reorder_threshold: String(item.reorder_threshold ?? 5),
            unit_cost: String(item.base_unit_cost ?? item.unit_cost ?? '0.00'),
            selling_price: String(item.base_selling_price ?? item.selling_price ?? '0.00'),
        });
        setIsEditModalOpen(true);
    };

    const handleEditSubmit = async (e) => {
        e.preventDefault();
        if (!editTarget) return;

        setIsEditing(true);
        try {
            const partId = editTarget.part_id || editTarget.id;
            const res = await fetch(`${API_BASE_URL}/inventory/${partId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(editFormData),
            });

            if (res.ok) {
                showNotification(`Part [${editFormData.sku}] updated successfully!`, 'success');
                setIsEditModalOpen(false);
                setEditTarget(null);
                loadInventoryData();
            } else {
                const errData = await res.json();
                showNotification(errData.error || 'Failed to update part details.', 'error');
            }
        } catch (err) {
            showNotification(`Update error: ${err.message}`, 'error');
        } finally {
            setIsEditing(false);
        }
    };

    const handleConfirmDelete = async () => {
        if (!deleteTarget) return;
        setIsDeleting(true);
        try {
            const partId = deleteTarget.part_id || deleteTarget.id;
            const res = await fetch(`${API_BASE_URL}/inventory/${partId}`, {
                method: 'DELETE',
            });

            if (res.ok) {
                showNotification(`Part [${deleteTarget.sku}] removed from inventory database.`, 'info');
                setDeleteTarget(null);
                loadInventoryData();
            } else {
                const errData = await res.json();
                showNotification(errData.error || 'Could not delete part.', 'error');
            }
        } catch (err) {
            showNotification(`Delete failed: ${err.message}`, 'error');
        } finally {
            setIsDeleting(false);
        }
    };

    const filteredItems = useMemo(() => {
        const search = searchTerm.toLowerCase();
        return items.filter((item) => {
            return (
                (item.sku || '').toLowerCase().includes(search) ||
                (item.part_name || item.name || '').toLowerCase().includes(search) ||
                (item.category || '').toLowerCase().includes(search)
            );
        });
    }, [items, searchTerm]);

    return (
        <div className="inventory-layout">
            {/* Sidebar Navigation */}
            <Sidebar
                isOpen={isSidebarOpen}
                onClose={() => setIsSidebarOpen(false)}
            />

            {/* Main Viewport Container */}
            <div className="inventory-wrapper">
                {/* Top Header Bar */}
                <header className="inventory-header">
                    <div className="header-left">
                        <button
                            className="mobile-menu-btn"
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label="Open Navigation Menu"
                        >
                            <span className="material-symbols-outlined">menu</span>
                        </button>
                        <h2 className="header-title">Inventory</h2>
                    </div>

                    <div className="header-actions">
                        <div className="search-box hide-mobile">
                            <span className="material-symbols-outlined search-icon">
                                search
                            </span>
                            <input
                                type="text"
                                placeholder="Search by SKU or part name"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                        </div>

                        <button className="icon-btn" onClick={loadInventoryData} title="Refresh Inventory Data">
                            <span className="material-symbols-outlined">refresh</span>
                        </button>

                        {isAdmin ? (
                            <button type="button" className="primary-btn" onClick={handleOpenModal}>
                                <span className="material-symbols-outlined">add</span>
                                <span className="btn-text">Add part</span>
                            </button>
                        ) : (
                            <span className="badge view-only-chip">
                                <span className="material-symbols-outlined">visibility</span>
                                <span>View only</span>
                            </span>
                        )}
                    </div>
                </header>

                {/* Scrollable Main Area */}
                <main className="inventory-main">
                    <div className="content-container">
                        <div className="page-header">
                            <div>
                                <span className="page-eyebrow">Parts and stock</span>
                                <h1 className="page-title">Inventory</h1>
                                <p className="page-subtitle">Stock levels, reorder alerts and the parts catalogue, valued by batch.</p>
                            </div>
                        </div>
                        {/* Toast Alert */}
                        {notification && (
                            <div className={`inventory-toast toast-${notification.type}`}>
                                <span className="material-symbols-outlined">
                                    {notification.type === 'error' ? 'error' : notification.type === 'info' ? 'info' : 'check_circle'}
                                </span>
                                <span>{notification.msg}</span>
                            </div>
                        )}

                        {/* KPI Stats Bento Grid */}
                        <div className="kpi-grid">
                            <div className="kpi-card">
                                <div className="kpi-top">
                                    <span className="kpi-title">Stock value</span>
                                    <span className="material-symbols-outlined icon-muted">
                                        account_balance_wallet
                                    </span>
                                </div>
                                <span className="kpi-value">{kpi.totalValueRaw !== undefined ? formatCurrency(kpi.totalValueRaw) : kpi.totalValue}</span>
                                <div className="kpi-trend text-success">
                                    <span className="material-symbols-outlined">trending_up</span>
                                    <span>Based on live cost</span>
                                </div>
                            </div>

                            <div className={`kpi-card ${kpi.lowStockAlerts > 0 ? 'warning-glow' : ''}`}>
                                <div className="kpi-top">
                                    <span className="kpi-title">Low stock</span>
                                    <span className="material-symbols-outlined text-warning">
                                        warning
                                    </span>
                                </div>
                                <span className="kpi-value text-warning">{kpi.lowStockAlerts}</span>
                                <span className="kpi-subtext">Items below threshold</span>
                            </div>

                            <div className="kpi-card">
                                <div className="kpi-top">
                                    <span className="kpi-title">Catalogue lines</span>
                                    <span className="material-symbols-outlined icon-muted">
                                        inventory_2
                                    </span>
                                </div>
                                <span className="kpi-value">{kpi.totalSKUs}</span>
                                <span className="kpi-subtext">Unique SKU lines</span>
                            </div>

                            <div className="kpi-card">
                                <div className="kpi-top">
                                    <span className="kpi-title">Units in stock</span>
                                    <span className="material-symbols-outlined icon-muted">
                                        category
                                    </span>
                                </div>
                                <span className="kpi-value">{kpi.totalItems.toLocaleString()}</span>
                                <span className="kpi-subtext">Across {kpi.categoriesCount} categories</span>
                            </div>
                        </div>

                        {/* Main Table Card */}
                        <div className="table-card">
                            <div className="table-toolbar">
                                <div className="toolbar-title-group">
                                    <h3 className="toolbar-title">Parts</h3>
                                    <div
                                        className="valuation-toolbar-badge"
                                        title={isAdmin ? 'Click to view or change Valuation Strategy (FIFO / LIFO / Normal) in Settings' : `Active Valuation Strategy: ${(valuationMethod || 'fifo').toUpperCase()}`}
                                        onClick={isAdmin ? openSettingsModal : undefined}
                                        style={{ cursor: isAdmin ? 'pointer' : 'default' }}
                                    >
                                        <span className="material-symbols-outlined">
                                            {valuationMethod === 'fifo' ? 'trending_up' : valuationMethod === 'lifo' ? 'layers' : 'tune'}
                                        </span>
                                        <span>Valuation <strong>{valuationMethod ? valuationMethod.toUpperCase() : 'FIFO'}</strong></span>
                                    </div>
                                </div>
                                <div className="toolbar-actions">
                                    <button type="button" className="toolbar-btn" onClick={loadInventoryData}>
                                        <span className="material-symbols-outlined">refresh</span>
                                        <span>Reload</span>
                                    </button>
                                </div>
                            </div>

                            <div className="table-responsive">
                                <table className="inventory-table stack-table">
                                    <thead>
                                        <tr>
                                            <th>SKU</th>
                                            <th>Part Name</th>
                                            <th>Category</th>
                                            <th className="text-right">Stock Level</th>
                                            <th className="text-right">Unit Cost ({currency.code || currency.symbol})</th>
                                            <th className="text-right">Selling Price ({currency.code || currency.symbol})</th>
                                            <th className="text-center">Status</th>
                                            {isAdmin ? (
                                                <th className="text-right">Actions</th>
                                            ) : (
                                                <th className="text-center">Access & Details</th>
                                            )}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {isLoading ? (
                                            <tr>
                                                <td colSpan="8" style={{ padding: '36px 16px', background: 'transparent' }}>
                                                    <StyledLoading
                                                        variant="table"
                                                        size="sm"
                                                        message="Loading inventory parts catalog..."
                                                        subtitle="Querying stock levels, reorder thresholds & SKU registry"
                                                        icon="inventory_2"
                                                        badge="Warehouse Catalog"
                                                    />
                                                </td>
                                            </tr>
                                        ) : filteredItems.length === 0 ? (
                                            <tr>
                                                <td colSpan="8" className="empty-table-state">
                                                    No parts found in inventory.{isAdmin ? ' Click "Add Part" above to register your first spare part.' : ''}
                                                </td>
                                            </tr>
                                        ) : (
                                            filteredItems.map((item) => (
                                                <tr
                                                    key={item.part_id || item.sku}
                                                    className={`table-row ${item.statusType === 'warning'
                                                            ? 'row-warning'
                                                            : item.statusType === 'error'
                                                                ? 'row-error'
                                                                : ''
                                                        }`}
                                                >
                                                    <td data-label="SKU" data-place="id" className="font-mono sku-code" style={{ cursor: 'pointer' }} onClick={() => handleOpenDetails(item)}>
                                                        <span className="sku-text-link">{item.sku}</span>
                                                        {item.active_batches_count > 1 && (
                                                            <span className="sku-batch-pill" title={`${item.active_batches_count} distinct active price batches under this SKU`}>
                                                                {item.active_batches_count} Batches
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td data-label="Part" data-place="title"
                                                        className="item-name"
                                                        style={{ cursor: 'pointer' }}
                                                        onClick={() => handleOpenDetails(item)}
                                                        title="Click to view batches & price history graph"
                                                    >
                                                        {item.part_name || item.name}
                                                    </td>
                                                    <td data-label="Category" className="text-muted">{item.category}</td>
                                                    <td data-label="In stock"
                                                        className={`text-right font-mono stock-count ${item.statusType === 'warning'
                                                                ? 'text-warning'
                                                                : item.statusType === 'error'
                                                                    ? 'text-error'
                                                                    : ''
                                                            }`}
                                                    >
                                                        {item.stock_quantity ?? item.stock ?? 0}
                                                    </td>
                                                    <td data-label="Unit cost" className="text-right font-mono text-muted">
                                                        {item.unit_cost !== undefined ? formatCurrency(item.unit_cost) : item.unitCost}
                                                    </td>
                                                    <td data-label="Selling price" className="text-right font-mono cell-price">
                                                        {item.selling_price !== undefined ? formatCurrency(item.selling_price) : item.sellingPrice}
                                                    </td>
                                                    <td data-label="Status" data-place="top" className="text-center">
                                                        <span className={`status-pill pill-${item.statusType}`}>
                                                            {item.statusType === 'warning' && (
                                                                <span className="material-symbols-outlined status-icon">
                                                                    warning
                                                                </span>
                                                            )}
                                                            {item.status}
                                                        </span>
                                                    </td>
                                                    {isAdmin ? (
                                                        <td data-label="Actions" data-place="actions" className="text-right">
                                                            <div className="table-actions-group">
                                                                <button
                                                                    type="button"
                                                                    className="action-chart-btn"
                                                                    title="View Price Changes Graph & Batches"
                                                                    onClick={() => handleOpenDetails(item)}
                                                                >
                                                                    <span className="material-symbols-outlined">show_chart</span>
                                                                    <span>Graph</span>
                                                                </button>

                                                                <button
                                                                    type="button"
                                                                    className="action-restock-btn"
                                                                    title="Restock / Add more units of this part"
                                                                    onClick={() => handleOpenRestockModal(item)}
                                                                >
                                                                    <span className="material-symbols-outlined">add_circle</span>
                                                                    <span className="restock-btn-label">Restock</span>
                                                                </button>

                                                                <button
                                                                    type="button"
                                                                    className="action-edit-btn"
                                                                    title="Edit Part Details & Selling Price"
                                                                    onClick={() => handleOpenEditModal(item)}
                                                                >
                                                                    <span className="material-symbols-outlined">edit</span>
                                                                </button>

                                                                <button
                                                                    type="button"
                                                                    className="action-delete-btn"
                                                                    title="Delete part from inventory"
                                                                    onClick={() => setDeleteTarget(item)}
                                                                >
                                                                    <span className="material-symbols-outlined">delete</span>
                                                                </button>
                                                            </div>
                                                        </td>
                                                    ) : (
                                                        <td data-label="Details" data-place="actions" className="text-center">
                                                            <div className="table-actions-group" style={{ justifyContent: 'center' }}>
                                                                <button
                                                                    type="button"
                                                                    className="action-chart-btn"
                                                                    title="View Price Changes Graph & Batches"
                                                                    onClick={() => handleOpenDetails(item)}
                                                                >
                                                                    <span className="material-symbols-outlined">show_chart</span>
                                                                    <span>Graph</span>
                                                                </button>
                                                            </div>
                                                        </td>
                                                    )}
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>

                            {/* Table Pagination */}
                            <div className="table-pagination">
                                <span className="pagination-info">
                                    Showing {filteredItems.length} of {items.length} parts
                                </span>
                            </div>
                        </div>
                    </div>
                </main>
            </div>

            {/* Modal Overlay: Add New Part to inventory_data */}
            {isAdmin && isModalOpen && (
                <div className="inventory-modal-overlay">
                    <div className="inventory-modal-content">
                        <div className="modal-header">
                            <div className="modal-title-group">
                                <span className="material-symbols-outlined modal-header-icon">inventory_2</span>
                                <div>
                                    <h3 className="modal-title">Add a part</h3>
                                    <p className="modal-subtitle">Add a new replacement part or fluid into the catalog.</p>
                                </div>
                            </div>
                            <button type="button" className="modal-close-btn" onClick={handleCloseModal}>
                                <span className="material-symbols-outlined">close</span>
                            </button>
                        </div>

                        <form onSubmit={handleAddPart} className="inventory-modal-form">
                            <div className="form-grid-2col">
                                <div className="form-group">
                                    <label htmlFor="sku">SKU (Part Code) *</label>
                                    <input
                                        type="text"
                                        id="sku"
                                        name="sku"
                                        placeholder="e.g. BRK-PAD-001"
                                        value={formData.sku}
                                        onChange={handleFormChange}
                                        className="uppercase-input font-mono"
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="category">Category *</label>
                                    <select
                                        id="category"
                                        name="category"
                                        value={formData.category}
                                        onChange={handleFormChange}
                                        required
                                    >
                                        {DEFAULT_CATEGORIES.map((c) => (
                                            <option key={c} value={c}>{c}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="form-group grid-full">
                                    <label htmlFor="part_name">Part Name / Description *</label>
                                    <input
                                        type="text"
                                        id="part_name"
                                        name="part_name"
                                        placeholder="e.g. Ceramic Brake Pads (Front Axle)"
                                        value={formData.part_name}
                                        onChange={handleFormChange}
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="stock_quantity">Initial Stock Quantity *</label>
                                    <input
                                        type="number"
                                        id="stock_quantity"
                                        name="stock_quantity"
                                        min="0"
                                        placeholder="10"
                                        value={formData.stock_quantity}
                                        onChange={handleFormChange}
                                        className="font-mono"
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="reorder_threshold">Reorder Threshold *</label>
                                    <input
                                        type="number"
                                        id="reorder_threshold"
                                        name="reorder_threshold"
                                        min="0"
                                        placeholder="5"
                                        value={formData.reorder_threshold}
                                        onChange={handleFormChange}
                                        className="font-mono"
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="unit_cost">Unit Cost ({currency?.code || currency?.symbol || '$'}) *</label>
                                    <input
                                        type="number"
                                        step={priceStep}
                                        min="0"
                                        id="unit_cost"
                                        name="unit_cost"
                                        placeholder="45.00"
                                        value={formData.unit_cost}
                                        onChange={handleFormChange}
                                        className="font-mono"
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="selling_price">Selling Price ({currency?.code || currency?.symbol || '$'}) *</label>
                                    <input
                                        type="number"
                                        step={priceStep}
                                        min="0"
                                        id="selling_price"
                                        name="selling_price"
                                        placeholder="65.00"
                                        value={formData.selling_price}
                                        onChange={handleFormChange}
                                        className="font-mono"
                                        required
                                    />
                                </div>

                                {Number(formData.stock_quantity) > 0 && <>
                                    <div className="form-group supplier-payment">
                                        <SupplierPayment owned value={formData.paid_with} onChange={(patch) => setFormData((f) => ({ ...f, ...patch }))} />
                                    </div>
                                    {formData.paid_with !== 'owned' && <>
                                        <div className="form-group">
                                            <label htmlFor="received_date">Day it came in</label>
                                            <input type="date" id="received_date" name="received_date" max={localToday()} value={formData.received_date || localToday()} onChange={handleFormChange} />
                                        </div>
                                        <div className="form-group">
                                            <label htmlFor="supplier_name">Bought from</label>
                                            <input type="text" id="supplier_name" name="supplier_name" maxLength={150} placeholder="Shop or person" value={formData.supplier_name} onChange={handleFormChange} />
                                        </div>
                                        <div className="form-group">
                                            <label htmlFor="supplier_invoice">Supplier invoice no.</label>
                                            <input type="text" id="supplier_invoice" name="supplier_invoice" maxLength={60} value={formData.supplier_invoice} onChange={handleFormChange} className="font-mono" />
                                        </div>
                                    </>}
                                    <p className="supplier-note grid-full">{['', 'owned'].includes(formData.paid_with) ? 'Nothing is written in Expenses for this.' : !(Number(formData.unit_cost) > 0) ? 'Enter the unit cost, and the purchase is written in Expenses for you.' : `${formatCurrency((Number(formData.stock_quantity) || 0) * (Number(formData.unit_cost) || 0))} will be written in Expenses for you.`}</p>
                                </>}
                            </div>

                            <div className="modal-footer-actions">
                                <button type="button" className="btn-modal-cancel" onClick={handleCloseModal}>
                                    Cancel
                                </button>
                                <button type="submit" className="btn-modal-submit" disabled={isSubmitting}>
                                    {isSubmitting ? 'Saving to Database...' : 'Save Part to Inventory'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Modal Overlay: Restock Existing Part */}
            {isAdmin && isRestockModalOpen && restockTarget && (
                <div className="inventory-modal-overlay">
                    <div className="inventory-modal-content restock-modal-content">
                        <div className="modal-header">
                            <div className="modal-title-group">
                                <span className="material-symbols-outlined modal-header-icon restock-icon">add_box</span>
                                <div>
                                    <h3 className="modal-title">Restock part</h3>
                                    <p className="modal-subtitle">Add purchased units to existing inventory stock</p>
                                </div>
                            </div>
                            <button type="button" className="modal-close-btn" onClick={handleCloseRestockModal}>
                                <span className="material-symbols-outlined">close</span>
                            </button>
                        </div>

                        {/* Part Summary Card */}
                        <div className="restock-summary-box">
                            <div className="restock-part-info">
                                <span className="restock-sku font-mono">{restockTarget.sku}</span>
                                <span className="restock-name">{restockTarget.part_name || restockTarget.name}</span>
                                <span className="restock-category text-muted">Category: {restockTarget.category}</span>
                            </div>
                            <div className="restock-current-badge">
                                <span className="badge-label">Current stock</span>
                                <span className="badge-val font-mono">{restockTarget.stock_quantity ?? restockTarget.stock ?? 0} units</span>
                            </div>
                        </div>

                        {/* Multi-Batch Valuation Info Card */}
                        <div style={{
                            padding: '10px 14px',
                            background: 'rgba(194, 65, 12, 0.068)',
                            border: '1px solid rgba(194, 65, 12, 0.375)',
                            borderRadius: '8px',
                            marginBottom: '16px',
                            fontSize: '12px',
                            color: 'var(--ink)',
                            display: 'flex',
                            gap: '8px',
                            alignItems: 'flex-start'
                        }}>
                            <span className="material-symbols-outlined" style={{ color: 'var(--accent)', fontSize: '18px', flexShrink: 0 }}>info</span>
                            <div>
                                <strong>Multi-Batch Price Retention:</strong> Earlier stock batches retain their older purchase & selling prices.
                                This new batch will be added with its new price under SKU <code style={{ color: 'var(--accent)' }}>{restockTarget.sku}</code> and sold according to <strong style={{ color: 'var(--accent)' }}>{valuationMethod ? valuationMethod.toUpperCase() : 'FIFO'}</strong>.
                            </div>
                        </div>

                        <form onSubmit={handleRestockSubmit} className="inventory-modal-form">
                            <div className="form-grid-2col">
                                <div className="form-group">
                                    <label htmlFor="restock_qty">Quantity to add *</label>
                                    <input
                                        type="number"
                                        id="restock_qty"
                                        min="1"
                                        step="1"
                                        placeholder="e.g. 10"
                                        value={restockQty}
                                        onChange={(e) => setRestockQty(e.target.value)}
                                        className="font-mono"
                                        required
                                        autoFocus
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="restock_batch_num">Batch number / lot (optional)</label>
                                    <input
                                        type="text"
                                        id="restock_batch_num"
                                        placeholder={`e.g. BATCH-${restockTarget.sku}-${Date.now().toString().slice(-4)}`}
                                        value={restockBatchNumber}
                                        onChange={(e) => setRestockBatchNumber(e.target.value)}
                                        className="font-mono"
                                    />
                                </div>
                            </div>

                            <div className="form-grid-2col">
                                <div className="form-group">
                                    <label htmlFor="restock_supplier">Supplier (bought from)</label>
                                    <input
                                        type="text"
                                        id="restock_supplier"
                                        placeholder="e.g. Al Futtaim Parts"
                                        maxLength={150}
                                        value={restockSupplier}
                                        onChange={(e) => setRestockSupplier(e.target.value)}
                                    />
                                </div>
                                <div className="form-group">
                                    <label htmlFor="restock_supplier_invoice">Supplier invoice no. (optional)</label>
                                    <input
                                        type="text"
                                        id="restock_supplier_invoice"
                                        maxLength={60}
                                        value={restockSupplierInvoice}
                                        onChange={(e) => setRestockSupplierInvoice(e.target.value)}
                                        className="font-mono"
                                    />
                                </div>
                            </div>

                            <div className="form-grid-2col">
                                <div className="form-group">
                                    <label htmlFor="restock_cost">BATCH PURCHASE COST ({currency?.code || currency?.symbol || '$'}) *</label>
                                    <input
                                        type="number"
                                        id="restock_cost"
                                        step={priceStep}
                                        min="0"
                                        placeholder={restockTarget.unit_cost !== undefined ? String(restockTarget.unit_cost) : '0.00'}
                                        value={restockUnitCost}
                                        onChange={(e) => setRestockUnitCost(e.target.value)}
                                        className="font-mono"
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="restock_price">BATCH SELLING PRICE ({currency?.code || currency?.symbol || '$'}) *</label>
                                    <input
                                        type="number"
                                        id="restock_price"
                                        step={priceStep}
                                        min="0"
                                        placeholder={restockTarget.selling_price !== undefined ? String(restockTarget.selling_price) : '0.00'}
                                        value={restockSellingPrice}
                                        onChange={(e) => setRestockSellingPrice(e.target.value)}
                                        className="font-mono"
                                        required
                                    />
                                </div>
                            </div>

                            <div className="form-grid-2col">
                                <div className="form-group supplier-payment">
                                    <SupplierPayment value={restockPaidWith} onChange={(patch) => setRestockPaidWith(patch.paid_with)} />
                                </div>
                                <div className="form-group">
                                    <label htmlFor="restock_date">Day it came in</label>
                                    <input type="date" id="restock_date" max={localToday()} value={restockDate} onChange={(e) => setRestockDate(e.target.value)} required />
                                </div>
                                <p className="supplier-note grid-full">{restockPaidWith ? `${formatCurrency((parseInt(restockQty, 10) || 0) * (Number(restockUnitCost) || 0))} will be written in Expenses for you.` : 'Choose how you paid and the purchase is written in Expenses for you.'}</p>
                            </div>

                            <div className="form-group">
                                <label htmlFor="restock_notes">Supplier / batch notes (optional)</label>
                                <input
                                    type="text"
                                    id="restock_notes"
                                    placeholder="e.g. Supplier PO #4092, OEM shipment"
                                    value={restockNotes}
                                    onChange={(e) => setRestockNotes(e.target.value)}
                                />
                            </div>

                            {/* Calculation Preview */}
                            <div className="restock-calc-preview">
                                <span>Stock after restock</span>
                                <strong className="font-mono text-yellow">
                                    {(parseInt(restockTarget.stock_quantity ?? restockTarget.stock, 10) || 0) + (parseInt(restockQty, 10) || 0)} units
                                </strong>
                            </div>

                            <div className="modal-footer-actions">
                                <button type="button" className="btn-modal-cancel" onClick={handleCloseRestockModal}>
                                    Cancel
                                </button>
                                <button type="submit" className="btn-modal-submit" disabled={isRestocking}>
                                    {isRestocking ? 'Restocking Batch...' : `+ Restock ${restockQty || 0} Units`}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Modal Overlay: Edit Existing Part */}
            {isAdmin && isEditModalOpen && editTarget && (
                <div className="inventory-modal-overlay" onClick={() => !isEditing && setIsEditModalOpen(false)}>
                    <div className="inventory-modal-content" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <div className="modal-title-group">
                                <span className="material-symbols-outlined modal-header-icon" style={{ color: 'var(--info)' }}>edit_note</span>
                                <div>
                                    <h3 className="modal-title">Edit part</h3>
                                    <p className="modal-subtitle">Update pricing and catalog details for <code>{editTarget.sku}</code></p>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="modal-close-btn"
                                onClick={() => setIsEditModalOpen(false)}
                                disabled={isEditing}
                            >
                                <span className="material-symbols-outlined">close</span>
                            </button>
                        </div>

                        <form onSubmit={handleEditSubmit} className="inventory-modal-form">
                            <div className="form-grid-2col">
                                <div className="form-group">
                                    <label htmlFor="edit_sku">SKU (Part Code) *</label>
                                    <input
                                        type="text"
                                        id="edit_sku"
                                        name="sku"
                                        value={editFormData.sku}
                                        onChange={(e) => setEditFormData({ ...editFormData, sku: e.target.value })}
                                        className="uppercase-input font-mono"
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="edit_category">Category *</label>
                                    <select
                                        id="edit_category"
                                        name="category"
                                        value={editFormData.category}
                                        onChange={(e) => setEditFormData({ ...editFormData, category: e.target.value })}
                                        required
                                    >
                                        {editCategoryOptions.map((c) => (
                                            <option key={c} value={c}>{c}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="form-group grid-full">
                                    <label htmlFor="edit_part_name">Part Name / Description *</label>
                                    <input
                                        type="text"
                                        id="edit_part_name"
                                        name="part_name"
                                        value={editFormData.part_name}
                                        onChange={(e) => setEditFormData({ ...editFormData, part_name: e.target.value })}
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="edit_selling_price" style={{ color: 'var(--accent-yellow)', fontWeight: 800 }}>
                                        Selling Price ({currency?.code || currency?.symbol || '$'}) *
                                    </label>
                                    <input
                                        type="number"
                                        step={priceStep}
                                        min="0"
                                        id="edit_selling_price"
                                        name="selling_price"
                                        value={editFormData.selling_price}
                                        onChange={(e) => setEditFormData({ ...editFormData, selling_price: e.target.value })}
                                        className="font-mono"
                                        style={{ borderColor: 'rgba(194, 65, 12, 0.6)', backgroundColor: 'rgba(194, 65, 12, 0.06)' }}
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="edit_unit_cost">Unit Cost ({currency?.code || currency?.symbol || '$'}) *</label>
                                    <input
                                        type="number"
                                        step={priceStep}
                                        min="0"
                                        id="edit_unit_cost"
                                        name="unit_cost"
                                        value={editFormData.unit_cost}
                                        onChange={(e) => setEditFormData({ ...editFormData, unit_cost: e.target.value })}
                                        className="font-mono"
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="edit_stock_quantity">Current Stock Quantity *</label>
                                    <input
                                        type="number"
                                        id="edit_stock_quantity"
                                        name="stock_quantity"
                                        min="0"
                                        value={editFormData.stock_quantity}
                                        onChange={(e) => setEditFormData({ ...editFormData, stock_quantity: e.target.value })}
                                        className="font-mono"
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="edit_reorder_threshold">Reorder Threshold *</label>
                                    <input
                                        type="number"
                                        id="edit_reorder_threshold"
                                        name="reorder_threshold"
                                        min="0"
                                        value={editFormData.reorder_threshold}
                                        onChange={(e) => setEditFormData({ ...editFormData, reorder_threshold: e.target.value })}
                                        className="font-mono"
                                        required
                                    />
                                </div>
                            </div>

                            <div className="modal-footer-actions">
                                <button
                                    type="button"
                                    className="btn-modal-cancel"
                                    onClick={() => setIsEditModalOpen(false)}
                                    disabled={isEditing}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="btn-modal-submit"
                                    disabled={isEditing}
                                >
                                    {isEditing ? 'Updating...' : 'Save Changes'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Modal Overlay: Delete Confirmation */}
            {isAdmin && deleteTarget && (
                <div className="inventory-modal-overlay" onClick={() => !isDeleting && setDeleteTarget(null)}>
                    <div className="inventory-modal-content delete-modal-content" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <div className="modal-title-group">
                                <span className="material-symbols-outlined modal-header-icon delete-icon">warning</span>
                                <div>
                                    <h3 className="modal-title">Delete part</h3>
                                    <p className="modal-subtitle">Confirm removal of part catalog record</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="modal-close-btn"
                                onClick={() => setDeleteTarget(null)}
                                disabled={isDeleting}
                            >
                                <span className="material-symbols-outlined">close</span>
                            </button>
                        </div>

                        {/* Part Summary Card */}
                        <div className="delete-summary-box">
                            <div className="restock-part-info">
                                <span className="restock-sku font-mono">{deleteTarget.sku}</span>
                                <span className="restock-name">{deleteTarget.part_name || deleteTarget.name}</span>
                                <span className="restock-category text-muted">Category: {deleteTarget.category}</span>
                            </div>
                            <div className="restock-current-badge">
                                <span className="badge-label">Current stock</span>
                                <span className="badge-val font-mono">{deleteTarget.stock_quantity ?? deleteTarget.stock ?? 0} units</span>
                            </div>
                        </div>

                        <div className="delete-warning-message">
                            <p>
                                Are you sure you want to delete <strong>{deleteTarget.part_name || deleteTarget.name}</strong> (<code>{deleteTarget.sku}</code>) from the inventory catalog?
                            </p>
                            <p className="delete-note">
                                <strong>Preservation Note:</strong> Any existing work orders or tax invoices that used this part will safely preserve their billed line items and repair history.
                            </p>
                        </div>

                        <div className="modal-footer-actions">
                            <button
                                type="button"
                                className="btn-modal-cancel"
                                onClick={() => setDeleteTarget(null)}
                                disabled={isDeleting}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="btn-modal-delete"
                                onClick={handleConfirmDelete}
                                disabled={isDeleting}
                            >
                                {isDeleting ? 'Deleting...' : 'Delete Part'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Part Details & Price Evolution Graph Modal */}
            <PartPriceGraphModal
                isOpen={isDetailsModalOpen}
                onClose={handleCloseDetails}
                partId={selectedDetailPartId}
                valuationMethod={valuationMethod}
                canEdit={isAdmin}
                onChanged={() => loadInventoryData()}
                onRestockRequested={isAdmin ? (part) => handleOpenRestockModal(part) : undefined}
            />
        </div>
    );
}