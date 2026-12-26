import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import StyledLoading from '../components/StyledLoading';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DirectionsCarIcon from '@mui/icons-material/DirectionsCar';
import PersonIcon from '@mui/icons-material/Person';
import BuildIcon from '@mui/icons-material/Build';
import DeleteIcon from '@mui/icons-material/Delete';
import HandymanIcon from '@mui/icons-material/Handyman';
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate';
import SaveIcon from '@mui/icons-material/Save';
import CloseIcon from '@mui/icons-material/Close';
import StarIcon from '@mui/icons-material/Star';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import CloudUploadIcon from '@mui/icons-material/CloudUpload';
import LinkIcon from '@mui/icons-material/Link';
import ZoomInIcon from '@mui/icons-material/ZoomIn';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import HistoryIcon from '@mui/icons-material/History';
import './WorkOrderExecution.css';
import VehicleVisual from '../components/VehicleVisual';
import ActivityFeed from '../components/ActivityFeed';
import { API_BASE_URL } from '../config/api';
import { useCurrency } from '../context/CurrencyContext';

const CUSTOMER_EXEC_STEPS = [
    { key: 'scheduled', label: '1. SCHEDULED (ONLINE)', icon: 'calendar_month' },
    { key: 'received', label: '2. RECEIVED (INTAKE)', icon: 'pending_actions' },
    { key: 'diagnosed', label: '3. DIAGNOSED', icon: 'handyman' },
    { key: 'in_progress', label: '4. IN PROGRESS', icon: 'build' },
    { key: 'ready', label: '5. READY FOR PICKUP', icon: 'task_alt' },
    { key: 'completed', label: '6. COMPLETED (PICKED UP)', icon: 'check_circle' },
];

const SHOP_EXEC_STEPS = [
    { key: 'received', label: '1. RECEIVED', icon: 'pending_actions' },
    { key: 'scheduled', label: '2. SCHEDULED', icon: 'calendar_month' },
    { key: 'diagnosed', label: '3. DIAGNOSED', icon: 'handyman' },
    { key: 'in_progress', label: '4. IN PROGRESS', icon: 'build' },
    { key: 'ready', label: '5. READY FOR PICKUP', icon: 'task_alt' },
    { key: 'completed', label: '6. COMPLETED (PICKED UP)', icon: 'check_circle' },
];

const FALLBACK_BAYS = [
    { bay_id: 'B1', bay_name: 'Bay 1 - Heavy Repair' },
    { bay_id: 'B2', bay_name: 'Bay 2 - Diagnostics & Elect.' },
    { bay_id: 'B3', bay_name: 'Bay 3 - Express Lube & Tires' },
];

const VALID_STAGE_TRANSITIONS = {
    received: ['scheduled', 'diagnosed', 'approved', 'in_progress', 'cancelled'],
    scheduled: ['received', 'diagnosed', 'approved', 'in_progress', 'cancelled'],
    diagnosed: ['scheduled', 'approved', 'in_progress', 'received', 'cancelled'],
    approved: ['diagnosed', 'in_progress', 'scheduled', 'received', 'cancelled'],
    in_progress: ['quality_check', 'ready', 'diagnosed', 'approved', 'cancelled'],
    quality_check: ['in_progress', 'ready', 'cancelled'],
    ready: ['completed', 'quality_check', 'in_progress', 'cancelled'],
    completed: [],
    cancelled: ['received', 'scheduled'],
};

// Media Categories conforming to PostgreSQL & SQLite schema media_type_enum
const MEDIA_TYPE_META = {
    vehicle_condition: {
        label: 'Vehicle Condition',
        icon: 'directions_car',
        desc: 'Intake inspection, bodywork, exterior / interior condition',
        tagClass: 'media-tag-condition',
    },
    part_damage: {
        label: 'Part Damage',
        icon: 'warning',
        desc: 'Defective parts, leaks, wear & tear, diagnostic evidence',
        tagClass: 'media-tag-damage',
    },
    receipt: {
        label: 'Receipt / Parts Slip',
        icon: 'receipt_long',
        desc: 'Supplier invoices, part purchase slips, warranty notes',
        tagClass: 'media-tag-receipt',
    },
    other: {
        label: 'Repair Progress & QC',
        icon: 'build_circle',
        desc: 'In-progress installation, final quality check, completed repair',
        tagClass: 'media-tag-progress',
    },
};

export default function WorkOrderExecution() {
    const { id } = useParams();
    const navigate = useNavigate();
    const { formatCurrency, currency } = useCurrency();
    const fileInputRef = useRef(null);
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const [order, setOrder] = useState(null);
    const [isLoading, setIsLoading] = useState(true);
    const [notification, setNotification] = useState(null);

    // Dropdown options
    const [staffList, setStaffList] = useState([]);
    const [inventoryItems, setInventoryItems] = useState([]);
    const [baysList, setBaysList] = useState(FALLBACK_BAYS);

    const isMountedRef = useRef(true);
    const fetchAbortRef = useRef(null);
    const notificationTimerRef = useRef(null);

    // Modals
    const [isAddItemModalOpen, setIsAddItemModalOpen] = useState(false);
    const [isSubmittingItem, setIsSubmittingItem] = useState(false);
    const [itemType, setItemType] = useState('part'); // 'part' or 'labor'
    const [partSearchQuery, setPartSearchQuery] = useState('');
    const [itemFormData, setItemFormData] = useState({
        part_id: '',
        description: '',
        quantity_or_hours: '1',
        unit_price: '',
    });

    // Media Upload & Gallery States
    const [isMediaModalOpen, setIsMediaModalOpen] = useState(false);
    const [mediaUploadMode, setMediaUploadMode] = useState('file'); // 'file' or 'url'
    const [mediaFile, setMediaFile] = useState(null);
    const [mediaFilePreview, setMediaFilePreview] = useState('');
    const [mediaFileSize, setMediaFileSize] = useState('');
    const [mediaFileError, setMediaFileError] = useState('');
    const [isCompressingImage, setIsCompressingImage] = useState(false);
    const [isSubmittingMedia, setIsSubmittingMedia] = useState(false);
    const [isDragOver, setIsDragOver] = useState(false);
    const [mediaFormData, setMediaFormData] = useState({
        file_url: '',
        file_type: 'vehicle_condition',
    });

    // Lightbox & Delete Media States
    const [activeLightboxMedia, setActiveLightboxMedia] = useState(null);
    const [deleteMediaTarget, setDeleteMediaTarget] = useState(null);
    const [isDeletingMedia, setIsDeletingMedia] = useState(false);

    // Delete Line Item Modal State
    const [deleteItemTarget, setDeleteItemTarget] = useState(null);
    const [isDeletingItem, setIsDeletingItem] = useState(false);

    // Editable Assignment state
    const [isSavingAssignments, setIsSavingAssignments] = useState(false);
    const [remarks, setRemarks] = useState({ text: '', saving: false });
    const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
    const [assignmentData, setAssignmentData] = useState({
        bay_assigned: '',
        assigned_staff_id: '',
        estimated_cost: '',
        initial_observations: '',
    });

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
            if (fetchAbortRef.current) fetchAbortRef.current.abort();
            if (notificationTimerRef.current) clearTimeout(notificationTimerRef.current);
        };
    }, []);

    const showNotification = (msg, type = 'success') => {
        if (notificationTimerRef.current) clearTimeout(notificationTimerRef.current);
        setNotification({ msg, type });
        notificationTimerRef.current = setTimeout(() => {
            if (isMountedRef.current) setNotification(null);
        }, 4000);
    };

    const fetchOrderDetails = async () => {
        if (fetchAbortRef.current) {
            fetchAbortRef.current.abort();
        }
        const controller = new AbortController();
        fetchAbortRef.current = controller;

        setIsLoading(true);
        try {
            const res = await fetch(`${API_BASE_URL}/staff/work-orders/${encodeURIComponent(id)}`, {
                signal: controller.signal,
            });
            if (controller.signal.aborted || !isMountedRef.current) return;
            if (!res.ok) {
                showNotification('Work order not found', 'error');
                setOrder(null);
                return;
            }
            const json = await res.json();
            if (json.success && json.data && !controller.signal.aborted && isMountedRef.current) {
                setOrder(json.data);
                setRemarks({ text: json.data.remarks || '', saving: false });
                setAssignmentData({
                    bay_assigned: json.data.bay_assigned || '',
                    assigned_staff_id: json.data.assigned_staff_id || '',
                    estimated_cost: json.data.estimated_cost ?? '0.00',
                    initial_observations: json.data.initial_observations || '',
                });
            }
        } catch (err) {
            if (err.name === 'AbortError' || !isMountedRef.current) return;
            console.error('Error fetching order details:', err);
            showNotification(`Error: ${err.message}`, 'error');
        } finally {
            if (isMountedRef.current && !controller.signal.aborted) {
                setIsLoading(false);
            }
        }
    };

    const fetchSelectors = async () => {
        try {
            const [staffRes, invRes, baysRes] = await Promise.all([
                fetch(`${API_BASE_URL}/staff/list`),
                fetch(`${API_BASE_URL}/inventory/items`),
                fetch(`${API_BASE_URL}/bays`),
            ]);
            if (staffRes.ok && isMountedRef.current) {
                const sJson = await staffRes.json();
                if (sJson.success && Array.isArray(sJson.data)) setStaffList(sJson.data);
            }
            if (invRes.ok && isMountedRef.current) {
                const iJson = await invRes.json();
                if (iJson.success && Array.isArray(iJson.data)) setInventoryItems(iJson.data);
            }
            if (baysRes.ok && isMountedRef.current) {
                const bJson = await baysRes.json();
                if (bJson.success && Array.isArray(bJson.data) && bJson.data.length > 0) {
                    setBaysList(bJson.data.filter((b) => b.is_active !== false));
                }
            }
        } catch (err) {
            console.warn('Selector lookup notice:', err.message);
        }
    };

    useEffect(() => {
        setOrder(null);
        setIsAddItemModalOpen(false);
        setPartSearchQuery('');
        setItemFormData({ part_id: '', description: '', quantity_or_hours: '1', unit_price: '' });
        handleCloseMediaModal();
        setActiveLightboxMedia(null);
        setDeleteMediaTarget(null);
        setDeleteItemTarget(null);

        if (id) {
            fetchOrderDetails();
            fetchSelectors();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id]);

    // Advance or change status
    const handleStatusChange = async (newStatus) => {
        if (!order || isUpdatingStatus) return;
        if (order.status === 'completed') {
            showNotification('Vehicle has been picked up (Completed). Status is permanently locked and cannot be changed.', 'warning');
            return;
        }
        if (newStatus !== order.status) {
            const allowed = VALID_STAGE_TRANSITIONS[order.status] || [];
            if (!allowed.includes(newStatus)) {
                showNotification(
                    `Cannot jump directly from '${order.status}' to '${newStatus}'. Allowed next stages: ${allowed.join(', ') || 'none'}.`,
                    'warning'
                );
                return;
            }
        }
        setIsUpdatingStatus(true);
        try {
            const res = await fetch(`${API_BASE_URL}/staff/work-orders/${encodeURIComponent(id)}/status`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: newStatus }),
            });
            if (res.ok) {
                showNotification(`Status advanced to ${newStatus.toUpperCase()}!`, 'success');
                fetchOrderDetails();
            } else {
                const errJson = await res.json();
                showNotification(errJson.error || 'Failed to update status', 'error');
            }
        } catch (err) {
            showNotification(`Error: ${err.message}`, 'error');
        } finally {
            setIsUpdatingStatus(false);
        }
    };

    // Save assignments (Bay, Staff, Observations)
    const handleSaveAssignments = async (e) => {
        e.preventDefault();
        if (isSavingAssignments) return;
        if (order?.status === 'completed' || order?.status === 'cancelled') {
            showNotification('Locked work orders cannot be modified.', 'warning');
            return;
        }
        setIsSavingAssignments(true);
        try {
            const res = await fetch(`${API_BASE_URL}/staff/work-orders/${encodeURIComponent(id)}/details`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(assignmentData),
            });
            if (res.ok) {
                showNotification('Workshop assignments & parameters saved!', 'success');
                fetchOrderDetails();
            } else {
                const errJson = await res.json();
                showNotification(errJson.error || 'Failed to save', 'error');
            }
        } catch (err) {
            showNotification(`Error: ${err.message}`, 'error');
        } finally {
            setIsSavingAssignments(false);
        }
    };

    const saveRemarks = async () => {
        setRemarks((r) => ({ ...r, saving: true }));
        try {
            const res = await fetch(`${API_BASE_URL}/staff/work-orders/${encodeURIComponent(id)}/details`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ remarks: remarks.text }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || 'The remarks could not be saved.');
            setOrder((o) => ({ ...o, remarks: json.data?.remarks ?? null }));
            showNotification('Remarks saved', 'success');
        } catch (err) {
            showNotification(err.message, 'error');
        } finally {
            setRemarks((r) => ({ ...r, saving: false }));
        }
    };

    // Part selection handler
    const handlePartSelect = (e) => {
        const partId = e.target.value;
        if (!partId) {
            setItemFormData((prev) => ({ ...prev, part_id: '', unit_price: '', description: '' }));
            return;
        }
        const selected = inventoryItems.find((i) => i.part_id === parseInt(partId, 10));
        if (selected) {
            setItemFormData((prev) => ({
                ...prev,
                part_id: String(selected.part_id),
                description: `${selected.part_name || selected.name || 'Part'} (${selected.sku || ''})`,
                unit_price: String(selected.selling_price ?? '0.00'),
                quantity_or_hours: prev.quantity_or_hours || '1',
            }));
        }
    };

    const openAddItemModal = (nextType) => {
        if (order?.status === 'completed' || order?.status === 'cancelled') {
            showNotification('Locked work orders cannot be modified.', 'warning');
            return;
        }
        setItemType(nextType);
        setPartSearchQuery('');
        setItemFormData({ part_id: '', description: '', quantity_or_hours: '1', unit_price: '' });
        fetchSelectors();
        setIsAddItemModalOpen(true);
    };

    const closeAddItemModal = () => {
        setIsAddItemModalOpen(false);
        setPartSearchQuery('');
        setItemFormData({ part_id: '', description: '', quantity_or_hours: '1', unit_price: '' });
    };

    // Add Line Item (Part or Labor)
    const handleAddLineItem = async (e) => {
        e.preventDefault();
        if (isSubmittingItem) return;
        if (order?.status === 'completed' || order?.status === 'cancelled') {
            showNotification('Locked work orders cannot be modified.', 'warning');
            return;
        }

        const parsedQty = parseFloat(itemFormData.quantity_or_hours);
        if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
            showNotification('Quantity / hours must be greater than zero.', 'error');
            return;
        }

        if (itemType === 'part' && itemFormData.part_id) {
            if (!Number.isInteger(parsedQty)) {
                showNotification('Inventory part quantity must be a whole number.', 'error');
                return;
            }
            const selectedPart = inventoryItems.find((i) => String(i.part_id) === String(itemFormData.part_id));
            const availableStock = parseInt(selectedPart?.stock_quantity ?? selectedPart?.stock, 10) || 0;
            if (availableStock < parsedQty) {
                showNotification(
                    `Insufficient stock for ${selectedPart?.part_name || 'selected part'}. Available: ${availableStock}, requested: ${parsedQty}.`,
                    'error'
                );
                return;
            }
        }

        setIsSubmittingItem(true);
        try {
            const res = await fetch(`${API_BASE_URL}/staff/work-orders/${encodeURIComponent(id)}/items`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    item_type: itemType,
                    part_id: itemType === 'part' ? itemFormData.part_id : null,
                    description: itemFormData.description,
                    quantity_or_hours: itemFormData.quantity_or_hours,
                    unit_price: itemFormData.unit_price,
                }),
            });

            if (res.ok) {
                showNotification(`Added ${itemType.toUpperCase()} item to work order!`, 'success');
                closeAddItemModal();
                fetchOrderDetails();
                fetchSelectors();
            } else {
                const errJson = await res.json();
                showNotification(errJson.error || 'Failed to add item', 'error');
            }
        } catch (err) {
            showNotification(`Error: ${err.message}`, 'error');
        } finally {
            setIsSubmittingItem(false);
        }
    };

    // Delete Line Item (Triggered from Modal Confirmation)
    const handleConfirmDeleteLineItem = async () => {
        if (!deleteItemTarget || isDeletingItem) return;
        if (order?.status === 'completed' || order?.status === 'cancelled') {
            showNotification('Locked work orders cannot be modified.', 'warning');
            return;
        }
        setIsDeletingItem(true);
        try {
            const res = await fetch(`${API_BASE_URL}/staff/work-orders/${encodeURIComponent(id)}/items/${deleteItemTarget.item_id}`, {
                method: 'DELETE',
            });
            if (res.ok) {
                showNotification('Line item removed and inventory stock restored!', 'info');
                setDeleteItemTarget(null);
                fetchOrderDetails();
                fetchSelectors();
            } else {
                const errJson = await res.json();
                showNotification(errJson.error || 'Failed to remove line item', 'error');
            }
        } catch (err) {
            showNotification(`Error: ${err.message}`, 'error');
        } finally {
            setIsDeletingItem(false);
        }
    };

    // Process & Optimize Image File with HTML5 Canvas (Max 1600px, 0.85 quality)
    const processImageFile = (file) => {
        return new Promise((resolve, reject) => {
            if (!file || !file.type.startsWith('image/')) {
                reject(new Error('Please select a valid image file (JPG, PNG, WEBP, HEIC, etc.)'));
                return;
            }

            const reader = new FileReader();
            reader.onload = (e) => {
                const img = new Image();
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    let width = img.width;
                    let height = img.height;
                    const maxDim = 1600;

                    if (width > maxDim || height > maxDim) {
                        if (width > height) {
                            height = Math.round((height * maxDim) / width);
                            width = maxDim;
                        } else {
                            width = Math.round((width * maxDim) / height);
                            height = maxDim;
                        }
                    }

                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);

                    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
                    resolve(dataUrl);
                };
                img.onerror = () => reject(new Error('Unable to process the selected image.'));
                img.src = e.target.result;
            };
            reader.onerror = () => reject(new Error('Failed to read file from storage.'));
            reader.readAsDataURL(file);
        });
    };

    const handleSelectMediaFile = async (file) => {
        if (!file) return;
        setMediaFileError('');
        setIsCompressingImage(true);
        try {
            const previewUrl = await processImageFile(file);
            setMediaFile(file);
            setMediaFilePreview(previewUrl);
            const formattedSize =
                file.size > 1024 * 1024
                    ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
                    : `${Math.round(file.size / 1024)} KB`;
            setMediaFileSize(formattedSize);
        } catch (err) {
            setMediaFileError(err.message);
            setMediaFile(null);
            setMediaFilePreview('');
        } finally {
            setIsCompressingImage(false);
        }
    };

    const handleFileDrop = (e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            handleSelectMediaFile(e.dataTransfer.files[0]);
        }
    };

    const handleCloseMediaModal = () => {
        setIsMediaModalOpen(false);
        setMediaUploadMode('file');
        setMediaFile(null);
        setMediaFilePreview('');
        setMediaFileSize('');
        setMediaFileError('');
        setMediaFormData({ file_url: '', file_type: 'vehicle_condition' });
    };

    // Add Media Photo (Base64 file or image URL)
    const handleAddMedia = async (e) => {
        e.preventDefault();
        if (isSubmittingMedia) return;
        if (order?.status === 'completed' || order?.status === 'cancelled') {
            showNotification('Locked work orders cannot be modified.', 'warning');
            return;
        }

        let targetUrl = '';
        if (mediaUploadMode === 'file') {
            if (!mediaFilePreview) {
                setMediaFileError('Please select or drag an image to upload.');
                return;
            }
            targetUrl = mediaFilePreview;
        } else {
            if (!mediaFormData.file_url.trim()) {
                setMediaFileError('Please enter a valid image URL.');
                return;
            }
            targetUrl = mediaFormData.file_url.trim();
        }

        setIsSubmittingMedia(true);
        try {
            const res = await fetch(`${API_BASE_URL}/staff/work-orders/${id}/media`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    file_url: targetUrl,
                    file_type: mediaFormData.file_type,
                }),
            });
            if (res.ok) {
                showNotification('Inspection photo attached successfully!', 'success');
                handleCloseMediaModal();
                fetchOrderDetails();
            } else {
                const errData = await res.json();
                showNotification(errData.error || 'Failed to attach image', 'error');
            }
        } catch (err) {
            showNotification(`Error: ${err.message}`, 'error');
        } finally {
            setIsSubmittingMedia(false);
        }
    };

    // Delete Media Photo (Triggered from Modal Confirmation)
    const handleConfirmDeleteMedia = async () => {
        if (!deleteMediaTarget || isDeletingMedia) return;
        if (order?.status === 'completed' || order?.status === 'cancelled') {
            showNotification('Locked work orders cannot be modified.', 'warning');
            return;
        }
        setIsDeletingMedia(true);
        try {
            const res = await fetch(`${API_BASE_URL}/staff/work-orders/${id}/media/${deleteMediaTarget.media_id}`, {
                method: 'DELETE',
            });
            if (res.ok) {
                showNotification('Inspection photo removed successfully', 'info');
                setDeleteMediaTarget(null);
                if (activeLightboxMedia?.media_id === deleteMediaTarget.media_id) {
                    setActiveLightboxMedia(null);
                }
                fetchOrderDetails();
            } else {
                const errJson = await res.json();
                showNotification(errJson.error || 'Failed to remove photo', 'error');
            }
        } catch (err) {
            showNotification(`Error: ${err.message}`, 'error');
        } finally {
            setIsDeletingMedia(false);
        }
    };

    if (isLoading) {
        return (
            <div className="exec-layout">
                <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />
                <div className="exec-wrapper loading-center">
                    <button
                        type="button"
                        className="mobile-menu-btn loading-mobile-menu"
                        onClick={() => setIsSidebarOpen(true)}
                        aria-label="Open Navigation Menu"
                    >
                        <span className="material-symbols-outlined">menu</span>
                    </button>
                    <StyledLoading
                        message="Opening the job"
                        subtitle="Loading parts, photos and tasks"
                        icon="handyman"
                        badge="Workshop"
                    />
                </div>
            </div>
        );
    }

    if (!order) {
        return (
            <div className="exec-layout">
                <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />
                <div className="exec-wrapper loading-center">
                    <button
                        type="button"
                        className="mobile-menu-btn loading-mobile-menu"
                        onClick={() => setIsSidebarOpen(true)}
                        aria-label="Open Navigation Menu"
                    >
                        <span className="material-symbols-outlined">menu</span>
                    </button>
                    <p className="exec-not-found">This work order could not be found.</p>
                    <button type="button" className="primary-btn" onClick={() => navigate('/staff/dashboard')}>
                        Back to my jobs
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="exec-layout">
            <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />

            <div className="exec-wrapper">
                {/* Header */}
                <header className="exec-header">
                    <div className="header-left">
                        <button
                            type="button"
                            className="mobile-menu-btn"
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label="Open Navigation Menu"
                        >
                            <span className="material-symbols-outlined">menu</span>
                        </button>
                        <button className="back-btn" onClick={() => navigate('/staff/dashboard')}>
                            <ArrowBackIcon fontSize="small" />
                            <span>My jobs</span>
                        </button>
                        <div className="header-divider"></div>
                        <h2 className="header-wo-title">
                            <VehicleVisual
                                type={order.vehicle_type}
                                make={order.make}
                                model={order.model}
                                size="xs"
                                showBadge={false}
                            />
                            <span><span className="font-mono">{order.work_order_id}</span> <span className="header-wo-car">{order.year} {order.make} {order.model}</span></span>
                        </h2>
                    </div>

                    <div className="header-right">
                        <span className={`status-pill pill-${order.status || 'received'}`}>
                            {(order.status || 'received').replace('_', ' ')}
                        </span>
                    </div>
                </header>

                {/* Main Content */}
                <main className="exec-main">
                    <div className="exec-container">
                        {/* Toast */}
                        {notification && (
                            <div className={`exec-toast toast-${notification.type}`}>
                                <span>{notification.msg}</span>
                            </div>
                        )}

                        {/* Interactive Status Pipeline Stepper */}
                        <div className="pipeline-stepper-card">
                            <div className="stepper-title-row">
                                <span className={`stepper-tag ${order.status === 'completed' ? 'is-done' : order.status === 'cancelled' ? 'is-cancelled' : ''}`}>
                                    {order.status === 'completed'
                                        ? 'Car picked up. Stage is locked.'
                                        : order.status === 'cancelled'
                                          ? 'Work order cancelled. Edits are locked.'
                                          : 'Job stages'}
                                </span>
                                <span className="current-status-text">
                                    Current stage <strong className={order.status === 'completed' ? 'is-done' : order.status === 'cancelled' ? 'is-cancelled' : ''}>{(order.status || 'received').replace('_', ' ')}</strong>
                                </span>
                            </div>

                            <div className="pipeline-steps">
                                {(() => {
                                    const activeSteps = order.booked_by === 'customer' ? CUSTOMER_EXEC_STEPS : SHOP_EXEC_STEPS;
                                    const stepOrder = activeSteps.map((s) => s.key);
                                    const currentIdx = stepOrder.indexOf(order.status);
                                    const isOrderLocked = order.status === 'completed' || order.status === 'cancelled';
                                    const allowedNext = VALID_STAGE_TRANSITIONS[order.status] || [];

                                    return activeSteps.map((step, idx) => {
                                        const stepIdx = stepOrder.indexOf(step.key);
                                        const isCurrent = order.status === step.key;
                                        const isPast = currentIdx !== -1 && stepIdx < currentIdx;
                                        const isAllowedTarget = !isOrderLocked && (isCurrent || allowedNext.includes(step.key));
                                        const isDisabled = isOrderLocked || !isAllowedTarget;

                                        return (
                                            <button
                                                key={step.key}
                                                type="button"
                                                className={`step-node ${isCurrent ? 'node-active' : ''} ${isPast ? 'node-past' : ''} ${isDisabled ? 'node-locked' : ''}`}
                                                onClick={isDisabled ? undefined : () => handleStatusChange(step.key)}
                                                disabled={isDisabled}
                                                style={{ cursor: isDisabled ? 'not-allowed' : 'pointer' }}
                                                title={
                                                    order.status === 'completed'
                                                        ? 'Car picked up — status is permanently locked'
                                                        : order.status === 'cancelled'
                                                          ? 'Cancelled work order — reopen in Scheduling'
                                                          : isCurrent
                                                            ? 'Current stage'
                                                            : isAllowedTarget
                                                              ? `Move to ${step.label}`
                                                              : `Advance chronologically via: ${allowedNext.join(', ') || 'none'}`
                                                }
                                            >
                                                <span className="step-circle">{idx + 1}</span>
                                                <span className="step-label">{step.label}</span>
                                            </button>
                                        );
                                    });
                                })()}
                            </div>
                        </div>

                        {/* Two Column Grid */}
                        <div className="exec-grid">
                            {/* Left Column: Vehicle, Owner, and Workshop Assignment */}
                            <div className="exec-col-left">
                                {/* Vehicle Card */}
                                <div className="exec-card vehicle-exec-card">
                                    <div className="card-header">
                                        <DirectionsCarIcon className="card-icon" />
                                        <h3>Vehicle</h3>
                                    </div>
                                    <div className="exec-vehicle-hero-banner">
                                        <VehicleVisual
                                            type={order.vehicle_type}
                                            make={order.make}
                                            model={order.model}
                                            size="lg"
                                            showBadge={true}
                                        />
                                    </div>
                                    <div className="info-pairs-grid">
                                        <div>
                                            <span className="info-label">Vehicle</span>
                                            <span className="info-val">{order.year} {order.make} {order.model}</span>
                                        </div>
                                        <div>
                                            <span className="info-label">Body type</span>
                                            <span className="info-val is-capitalized">
                                                {order.vehicle_type || 'Sedan'}
                                            </span>
                                        </div>
                                        <div>
                                            <span className="info-label">License plate</span>
                                            <span className="info-val font-mono">{order.license_plate}</span>
                                        </div>
                                        <div>
                                            <span className="info-label">VIN</span>
                                            <span className="info-val font-mono is-small">{order.vin}</span>
                                        </div>
                                        <div>
                                            <span className="info-label">Vehicle ID</span>
                                            <span className="info-val font-mono">{order.vehicle_id}</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Owner Card */}
                                <div className="exec-card">
                                    <div className="card-header">
                                        <PersonIcon className="card-icon" />
                                        <h3>Owner</h3>
                                    </div>
                                    <div className="info-pairs-grid">
                                        <div>
                                            <span className="info-label">Owner name</span>
                                            <span className="info-val">
                                                {order.owner_name} {order.owner_is_vip && <StarIcon className="vip-icon" fontSize="inherit" />}
                                            </span>
                                        </div>
                                        <div>
                                            <span className="info-label">Phone number</span>
                                            <span className="info-val font-mono">{order.owner_phone}</span>
                                        </div>
                                        <div className="grid-full">
                                            <span className="info-label">Email address</span>
                                            <span className="info-val font-mono">{order.owner_email || 'None on file'}</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Workshop Assignments Form */}
                                <form onSubmit={handleSaveAssignments} className="exec-card">
                                    <div className="card-header">
                                        <BuildIcon className="card-icon" />
                                        <h3>Bay, technician and notes</h3>
                                    </div>

                                    <div className="form-stack">
                                        <div className="form-group">
                                            <label>Assigned repair bay</label>
                                            <select
                                                value={assignmentData.bay_assigned}
                                                onChange={(e) => setAssignmentData({ ...assignmentData, bay_assigned: e.target.value })}
                                                className="exec-input"
                                                disabled={order.status === 'completed' || order.status === 'cancelled'}
                                            >
                                                <option value="">-- Unassigned Bay --</option>
                                                {assignmentData.bay_assigned &&
                                                    !baysList.some((b) => b.bay_id === assignmentData.bay_assigned) && (
                                                        <option value={assignmentData.bay_assigned}>
                                                            {assignmentData.bay_assigned}
                                                        </option>
                                                    )}
                                                {baysList.map((b) => (
                                                    <option key={b.bay_id} value={b.bay_id}>
                                                        {b.bay_id} — {b.bay_name}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>

                                        <div className="form-group">
                                            <label>Lead technician</label>
                                            <select
                                                value={assignmentData.assigned_staff_id}
                                                onChange={(e) => setAssignmentData({ ...assignmentData, assigned_staff_id: e.target.value })}
                                                className="exec-input"
                                                disabled={order.status === 'completed' || order.status === 'cancelled'}
                                            >
                                                <option value="">-- Unassigned Staff --</option>
                                                {staffList.map((s) => (
                                                    <option key={s.staff_id} value={s.staff_id}>
                                                        {s.full_name} ({s.role} - {formatCurrency(s.hourly_rate)}/hr)
                                                    </option>
                                                ))}
                                            </select>
                                        </div>

                                        <div className="form-group">
                                            <label>Customer notes</label>
                                            <textarea
                                                rows={3}
                                                value={assignmentData.initial_observations}
                                                onChange={(e) => setAssignmentData({ ...assignmentData, initial_observations: e.target.value })}
                                                className="exec-input exec-textarea"
                                                disabled={order.status === 'completed' || order.status === 'cancelled'}
                                            />
                                        </div>

                                        {order.status !== 'completed' && order.status !== 'cancelled' && (
                                            <button
                                                type="submit"
                                                className="primary-btn save-details-btn"
                                                disabled={isSavingAssignments}
                                            >
                                                <SaveIcon fontSize="small" />
                                                <span>{isSavingAssignments ? 'Saving…' : 'Save'}</span>
                                            </button>
                                        )}
                                    </div>
                                </form>
                            </div>

                            {/* Right Column: Line Items (Parts & Labor) and Media */}
                            <div className="exec-col-right">
                                {/* Line Items Card */}
                                <div className="exec-card">
                                    <div className="card-header-with-actions">
                                        <div className="card-header-title">
                                            <HandymanIcon className="card-icon" />
                                            <h3>Parts and labour</h3>
                                        </div>
                                        {order.status !== 'completed' && order.status !== 'cancelled' && (
                                            <div className="header-btn-row">
                                                <button
                                                    type="button"
                                                    className="secondary-btn-small"
                                                    onClick={() => openAddItemModal('part')}
                                                >
                                                    <span>Add part</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    className="secondary-btn-small"
                                                    onClick={() => openAddItemModal('labor')}
                                                >
                                                    <BuildIcon fontSize="small" />
                                                    <span>Add labour</span>
                                                </button>
                                            </div>
                                        )}
                                    </div>

                                    {/* Items Table */}
                                    <div className="items-table-wrap">
                                        <table className="exec-table stack-table">
                                            <thead>
                                                <tr>
                                                    <th>Type</th>
                                                    <th>Description / SKU</th>
                                                    <th>Qty / hrs</th>
                                                    <th>Rate</th>
                                                    <th>Total</th>
                                                    <th></th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {order.items && order.items.length > 0 ? (
                                                    order.items.map((item) => (
                                                        <tr key={item.item_id}>
                                                            <td data-label="Type" data-place="id">
                                                                <span className={`item-type-badge type-${item.item_type || 'part'}`}>
                                                                    {item.item_type === 'labor' ? 'labour' : (item.item_type || 'part')}
                                                                </span>
                                                            </td>
                                                            <td data-label="Description" data-place="title">
                                                                <strong>{item.description}</strong>
                                                                {item.sku && <div className="item-sku-sub font-mono">{item.sku}</div>}
                                                            </td>
                                                            <td data-label="Qty / hrs" data-place="third" className="font-mono">{(parseFloat(item.quantity_or_hours) || 0).toFixed(2)}</td>
                                                            <td data-label="Rate" data-place="third" className="font-mono">{formatCurrency(item.unit_price)}</td>
                                                            <td data-label="Total" data-place="third" className="font-mono text-yellow font-bold">
                                                                {formatCurrency(item.total_price || ((Number(item.quantity_or_hours) || 0) * (Number(item.unit_price) || 0)) || 0)}
                                                            </td>
                                                            <td data-label="Remove" data-place="top" className="cell-actions">
                                                                {order.status !== 'completed' && order.status !== 'cancelled' && (
                                                                    <button
                                                                        type="button"
                                                                        className="delete-item-btn"
                                                                        onClick={() => setDeleteItemTarget(item)}
                                                                        title="Remove line"
                                                                    >
                                                                        <DeleteIcon fontSize="small" />
                                                                    </button>
                                                                )}
                                                            </td>
                                                        </tr>
                                                    ))
                                                ) : (
                                                    <tr>
                                                        <td colSpan="6" className="empty-table-cell">
                                                            Nothing logged yet. Add a part or labour above.
                                                        </td>
                                                    </tr>
                                                )}
                                            </tbody>
                                        </table>
                                    </div>

                                    {/* Remarks for the invoice */}
                                    <div className="remarks-box">
                                        <label htmlFor="job-remarks">Remarks for the invoice</label>
                                        {order.status === 'completed' || order.status === 'cancelled' ? (
                                            <p className="remarks-read">{order.remarks || 'No remarks.'}</p>
                                        ) : (
                                            <>
                                                <textarea
                                                    id="job-remarks"
                                                    rows={3}
                                                    maxLength={1000}
                                                    placeholder="e.g. Rear tyres are worn, change them at the next service."
                                                    value={remarks.text}
                                                    onChange={(e) => setRemarks((r) => ({ ...r, text: e.target.value }))}
                                                />
                                                <div className="remarks-actions">
                                                    <span>The customer sees these on the invoice.</span>
                                                    <button
                                                        type="button"
                                                        className="secondary-btn-small"
                                                        disabled={remarks.saving || remarks.text.trim() === (order.remarks || '').trim()}
                                                        onClick={saveRemarks}
                                                    >
                                                        {remarks.saving ? 'Saving…' : 'Save remarks'}
                                                    </button>
                                                </div>
                                            </>
                                        )}
                                    </div>

                                    {/* Grand Total Bar */}
                                    <div className="cost-summary-bar">
                                        <div className="cost-summary-item">
                                            <span className="summary-label">Total</span>
                                            <span className="summary-val font-mono text-yellow">
                                                {formatCurrency(order.total_cost || 0)}
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                {/* Vehicle Condition & Inspection Media Card */}
                                <div className="exec-card">
                                    <div className="card-header-with-actions">
                                        <div className="card-header-title">
                                            <AddPhotoAlternateIcon className="card-icon" />
                                            <h3>Photos</h3>
                                            {order.media && order.media.length > 0 && (
                                                <span className="count-pill font-mono">
                                                    {order.media.length}
                                                </span>
                                            )}
                                        </div>
                                        {order.status !== 'completed' && order.status !== 'cancelled' && (
                                            <button
                                                type="button"
                                                className="secondary-btn-small"
                                                onClick={() => setIsMediaModalOpen(true)}
                                                title="Add a photo"
                                            >
                                                <CloudUploadIcon fontSize="small" />
                                                <span>+ Upload Photo</span>
                                            </button>
                                        )}
                                    </div>

                                    <div className="media-grid-wrap">
                                        {order.media && order.media.length > 0 ? (
                                            order.media.map((m) => {
                                                const meta = MEDIA_TYPE_META[m.file_type] || MEDIA_TYPE_META.vehicle_condition;
                                                const formattedDate = m.uploaded_at
                                                    ? new Date(m.uploaded_at).toLocaleDateString('en-US', {
                                                          month: 'short',
                                                          day: 'numeric',
                                                          hour: '2-digit',
                                                          minute: '2-digit',
                                                      })
                                                    : 'Recently attached';

                                                return (
                                                    <div key={m.media_id} className="media-thumb-card">
                                                        <div
                                                            className="media-img-container"
                                                            onClick={() => setActiveLightboxMedia(m)}
                                                            title="Open photo"
                                                        >
                                                            <img
                                                                src={m.file_url}
                                                                alt={`Vehicle ${meta.label}`}
                                                                className="media-img"
                                                                loading="lazy"
                                                            />
                                                            <div className="media-overlay-actions">
                                                                <button
                                                                    type="button"
                                                                    className="media-action-icon-btn zoom-btn"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        setActiveLightboxMedia(m);
                                                                    }}
                                                                    title="Open photo"
                                                                >
                                                                    <ZoomInIcon fontSize="small" />
                                                                </button>
                                                                {order.status !== 'completed' && order.status !== 'cancelled' && (
                                                                    <button
                                                                        type="button"
                                                                        className="media-action-icon-btn delete-btn"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            setDeleteMediaTarget(m);
                                                                        }}
                                                                        title="Delete photo"
                                                                    >
                                                                        <DeleteIcon fontSize="small" />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </div>

                                                        <div className="media-caption">
                                                            <span className={`media-tag-pill ${meta.tagClass}`}>
                                                                <span className="material-symbols-outlined">
                                                                    {meta.icon}
                                                                </span>
                                                                <span>{meta.label}</span>
                                                            </span>
                                                            <span className="media-date-text">{formattedDate}</span>
                                                        </div>
                                                    </div>
                                                );
                                            })
                                        ) : (
                                            <div className="empty-media-box">
                                                <AddPhotoAlternateIcon className="empty-box-icon" />
                                                <p>No photos yet.</p>
                                                {order.status !== 'completed' && order.status !== 'cancelled' && (
                                                    <button
                                                        type="button"
                                                        className="secondary-btn-small"
                                                        onClick={() => setIsMediaModalOpen(true)}
                                                    >
                                                        <CloudUploadIcon fontSize="small" />
                                                        <span>Add the first photo</span>
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Scheduled Tasks for this Vehicle Card */}
                                <div className="exec-card">
                                    <div className="card-header-with-actions">
                                        <div className="card-header-title">
                                            <CalendarMonthIcon className="card-icon" />
                                            <h3>Bay bookings</h3>
                                        </div>
                                        <button
                                            type="button"
                                            className="secondary-btn-small"
                                            onClick={() => navigate('/staff/schedules')}
                                            title="Open schedule"
                                        >
                                            <CalendarMonthIcon fontSize="small" />
                                            <span>Schedule</span>
                                        </button>
                                    </div>

                                    <div className="scheduled-tasks-wrap">
                                        {order.scheduled_tasks && order.scheduled_tasks.length > 0 ? (
                                            <div className="tasks-cards-list">
                                                {order.scheduled_tasks.map((task) => (
                                                    <div key={task.task_id} className={`task-schedule-item priority-${task.priority || 'standard'}`}>
                                                        <div className="task-top-row">
                                                            <div className="task-title-group">
                                                                <span className={`task-priority-pill priority-${task.priority || 'standard'}`}>
                                                                    {(task.priority || 'standard')}
                                                                </span>
                                                                <h4 className="task-heading">{task.task_title}</h4>
                                                            </div>
                                                            {task.bay_assigned && (
                                                                <span className="bay-badge font-mono">Bay {task.bay_assigned}</span>
                                                            )}
                                                        </div>

                                                        {task.task_description && (
                                                            <p className="task-desc">{task.task_description}</p>
                                                        )}

                                                        <div className="task-meta-footer font-mono">
                                                            <div className="meta-pair">
                                                                <CalendarMonthIcon fontSize="inherit" />
                                                                <span>{task.scheduled_date || 'Today'}</span>
                                                            </div>
                                                            <div className="meta-pair">
                                                                <AccessTimeIcon fontSize="inherit" />
                                                                <span>{task.start_time} - {task.end_time} ({task.duration_hours || '1.0'}h)</span>
                                                            </div>
                                                            {task.assigned_staff_name && (
                                                                <div className="meta-pair tech-pair">
                                                                    <PersonIcon fontSize="inherit" />
                                                                    <span>{task.assigned_staff_name}</span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        ) : (
                                            <div className="empty-tasks-box">
                                                <CalendarMonthIcon className="empty-box-icon" />
                                                <p>No bay bookings for this car yet.</p>
                                                <button
                                                    type="button"
                                                    className="view-schedule-link-btn font-mono"
                                                    onClick={() => navigate('/staff/schedules')}
                                                >
                                                    Open Workshop Schedule →
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                                {/* Activity History Card */}
                                <div className="exec-card">
                                    <div className="card-header">
                                        <HistoryIcon className="card-icon" />
                                        <h3>Activity history</h3>
                                    </div>
                                    <ActivityFeed
                                        entries={order.timeline || []}
                                        collapsible={6}
                                        emptyText="No activity recorded for this work order yet."
                                    />
                                </div>
                            </div>
                        </div>
                    </div>
                </main>
            </div>

            {/* Modal: Add Line Item */}
            {isAddItemModalOpen && (
                <div className="modal-overlay">
                    <div className="modal-content">
                        <div className="modal-header">
                            <h3>{itemType === 'part' ? 'Add a part' : 'Add labour'}</h3>
                            <button className="modal-close" onClick={closeAddItemModal}>
                                <CloseIcon />
                            </button>
                        </div>

                        <form onSubmit={handleAddLineItem} className="modal-form">
                            {itemType === 'part' && (
                                <div className="form-group">
                                    <div className="label-row">
                                        <label>From inventory</label>
                                        <span className="label-row-hint">
                                            {inventoryItems.length} items available
                                        </span>
                                    </div>
                                    <input
                                        type="text"
                                        placeholder="Filter by name or SKU"
                                        value={partSearchQuery}
                                        onChange={(e) => setPartSearchQuery(e.target.value)}
                                        className="exec-input exec-filter-input"
                                    />
                                    <select value={itemFormData.part_id} onChange={handlePartSelect} className="exec-input">
                                        <option value="">Choose a part</option>
                                        {inventoryItems
                                            .filter((inv) => {
                                                if (!partSearchQuery.trim()) return true;
                                                const q = partSearchQuery.toLowerCase();
                                                return (
                                                    (inv.part_name && inv.part_name.toLowerCase().includes(q)) ||
                                                    (inv.sku && inv.sku.toLowerCase().includes(q)) ||
                                                    (inv.category && inv.category.toLowerCase().includes(q))
                                                );
                                            })
                                            .map((inv) => {
                                                const stock = parseInt(inv.stock_quantity ?? inv.stock, 10) || 0;
                                                const stockBadge = stock <= 0 ? 'Out of stock' : stock <= 5 ? `Low: ${stock}` : `In stock: ${stock}`;
                                                return (
                                                    <option key={inv.part_id} value={inv.part_id}>
                                                        {inv.part_name} ({inv.sku}) • {stockBadge} • {formatCurrency(inv.selling_price)}
                                                    </option>
                                                );
                                            })}
                                    </select>
                                </div>
                            )}

                            <div className="form-group">
                                <label>Description *</label>
                                <input
                                    type="text"
                                    placeholder={itemType === 'part' ? 'Part description' : 'e.g. Brake Caliper Replacement & Bleeding'}
                                    value={itemFormData.description}
                                    onChange={(e) => setItemFormData({ ...itemFormData, description: e.target.value })}
                                    required
                                    className="exec-input"
                                />
                            </div>

                            <div className="subform-2col">
                                <div className="form-group">
                                    <label>{itemType === 'part' ? 'Quantity' : 'Hours'} *</label>
                                    <input
                                        type="number"
                                        step={itemType === 'part' ? '1' : 'any'}
                                        min={itemType === 'part' ? '1' : '0.1'}
                                        value={itemFormData.quantity_or_hours}
                                        onChange={(e) => setItemFormData({ ...itemFormData, quantity_or_hours: e.target.value })}
                                        required
                                        className="exec-input font-mono"
                                    />
                                </div>

                                <div className="form-group">
                                    <label>Unit price ({currency.code || currency.symbol}) *</label>
                                    <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        placeholder="0.00"
                                        value={itemFormData.unit_price}
                                        onChange={(e) => setItemFormData({ ...itemFormData, unit_price: e.target.value })}
                                        required
                                        className="exec-input font-mono"
                                    />
                                </div>
                            </div>

                            <div className="modal-actions">
                                <button
                                    type="button"
                                    className="btn-cancel"
                                    onClick={closeAddItemModal}
                                    disabled={isSubmittingItem}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="primary-btn"
                                    disabled={isSubmittingItem}
                                >
                                    {isSubmittingItem ? 'Adding to Order...' : 'Add to Work Order'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Modal: Upload / Attach Inspection Photo */}
            {isMediaModalOpen && (
                <div
                    className="modal-overlay"
                    onClick={() => !isSubmittingMedia && handleCloseMediaModal()}
                    style={{ zIndex: 9990 }}
                >
                    <div
                        className="modal-content"
                        style={{ maxWidth: '540px' }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header">
                            <div className="modal-title-wrap">
                                <h3>Add a photo</h3>
                                <p className="modal-subtitle">
                                    Condition at check-in, damage found, or repair progress.
                                </p>
                            </div>
                            <button
                                type="button"
                                className="modal-close"
                                onClick={handleCloseMediaModal}
                                disabled={isSubmittingMedia}
                            >
                                <CloseIcon />
                            </button>
                        </div>

                        {/* Upload Mode Selector (File Upload vs URL) */}
                        <div className="upload-tabs-wrap">
                            <button
                                type="button"
                                className={`upload-tab-btn ${mediaUploadMode === 'file' ? 'active' : ''}`}
                                onClick={() => {
                                    setMediaUploadMode('file');
                                    setMediaFileError('');
                                }}
                            >
                                <CloudUploadIcon fontSize="small" />
                                <span>From device</span>
                            </button>
                            <button
                                type="button"
                                className={`upload-tab-btn ${mediaUploadMode === 'url' ? 'active' : ''}`}
                                onClick={() => {
                                    setMediaUploadMode('url');
                                    setMediaFileError('');
                                }}
                            >
                                <LinkIcon fontSize="small" />
                                <span>From link</span>
                            </button>
                        </div>

                        <form onSubmit={handleAddMedia} className="modal-form">
                            {/* File Upload Mode (Dropzone) */}
                            {mediaUploadMode === 'file' ? (
                                <div className="form-group">
                                    <label>Photo *</label>

                                    <input
                                        type="file"
                                        ref={fileInputRef}
                                        accept="image/*"
                                        style={{ display: 'none' }}
                                        onChange={(e) => {
                                            if (e.target.files && e.target.files[0]) {
                                                handleSelectMediaFile(e.target.files[0]);
                                            }
                                        }}
                                    />

                                    {!mediaFilePreview ? (
                                        <div
                                            className={`media-dropzone ${isDragOver ? 'drag-active' : ''}`}
                                            onClick={() => fileInputRef.current?.click()}
                                            onDragOver={(e) => {
                                                e.preventDefault();
                                                setIsDragOver(true);
                                            }}
                                            onDragLeave={() => setIsDragOver(false)}
                                            onDrop={handleFileDrop}
                                        >
                                            <CloudUploadIcon className="dropzone-icon" />
                                            <p className="dropzone-title">
                                                {isCompressingImage
                                                    ? 'Optimising image…'
                                                    : 'Choose a photo or drop it here'}
                                            </p>
                                            <p className="dropzone-hint">
                                                JPG, PNG, WEBP or HEIC. Large images are resized automatically.
                                            </p>
                                        </div>
                                    ) : (
                                        <div className="dropzone-preview-wrap">
                                            <img
                                                src={mediaFilePreview}
                                                alt="Upload thumbnail"
                                                className="dropzone-preview-img"
                                            />
                                            <div className="preview-badge-overlay">
                                                <span>
                                                    {mediaFile?.name || 'Selected image'} ({mediaFileSize})
                                                </span>
                                                <button
                                                    type="button"
                                                    className="preview-clear-btn"
                                                    onClick={() => {
                                                        setMediaFile(null);
                                                        setMediaFilePreview('');
                                                        setMediaFileSize('');
                                                        if (fileInputRef.current) fileInputRef.current.value = '';
                                                    }}
                                                >
                                                    <CloseIcon style={{ fontSize: '14px' }} />
                                                    <span>Change</span>
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    {mediaFileError && (
                                        <div style={{ color: 'var(--danger)', fontSize: '11.5px', marginTop: '6px', fontFamily: 'var(--font-mono)' }}>
                                            {mediaFileError}
                                        </div>
                                    )}
                                </div>
                            ) : (
                                /* URL Mode */
                                <div className="form-group">
                                    <label>Image link *</label>
                                    <input
                                        type="url"
                                        placeholder="https://"
                                        value={mediaFormData.file_url}
                                        onChange={(e) => {
                                            setMediaFormData({ ...mediaFormData, file_url: e.target.value });
                                            setMediaFileError('');
                                        }}
                                        required={mediaUploadMode === 'url'}
                                        className="exec-input"
                                    />
                                    {mediaFormData.file_url.trim() && (
                                        <div className="dropzone-preview-wrap" style={{ marginTop: '10px' }}>
                                            <img
                                                src={mediaFormData.file_url.trim()}
                                                alt="Web source thumbnail"
                                                className="dropzone-preview-img"
                                                onError={() => setMediaFileError('That link did not load an image. Check the address.')}
                                            />
                                        </div>
                                    )}
                                    {mediaFileError && (
                                        <div style={{ color: 'var(--danger)', fontSize: '11.5px', marginTop: '6px', fontFamily: 'var(--font-mono)' }}>
                                            {mediaFileError}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Media Category Selection */}
                            <div className="form-group">
                                <label>Category</label>
                                <div className="category-picker-grid">
                                    {Object.entries(MEDIA_TYPE_META).map(([typeKey, meta]) => {
                                        const isSelected = mediaFormData.file_type === typeKey;
                                        return (
                                            <div
                                                key={typeKey}
                                                className={`category-radio-card ${isSelected ? 'selected' : ''}`}
                                                onClick={() => setMediaFormData({ ...mediaFormData, file_type: typeKey })}
                                            >
                                                <div className="category-card-header">
                                                    <span className="material-symbols-outlined" style={{ fontSize: '16px', color: isSelected ? 'var(--accent-yellow)' : 'var(--text-muted)' }}>
                                                        {meta.icon}
                                                    </span>
                                                    <span>{meta.label}</span>
                                                    {isSelected && (
                                                        <CheckCircleIcon style={{ fontSize: '14px', marginLeft: 'auto', color: 'var(--accent-yellow)' }} />
                                                    )}
                                                </div>
                                                <span className="category-card-desc">{meta.desc}</span>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="modal-actions">
                                <button
                                    type="button"
                                    className="btn-cancel"
                                    onClick={handleCloseMediaModal}
                                    disabled={isSubmittingMedia}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="primary-btn"
                                    disabled={isSubmittingMedia || isCompressingImage || (mediaUploadMode === 'file' && !mediaFilePreview)}
                                >
                                    <CloudUploadIcon fontSize="small" />
                                    <span>{isSubmittingMedia ? 'Attaching Photo...' : 'Upload & Attach Photo'}</span>
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Modal: Fullscreen Image Lightbox */}
            {activeLightboxMedia && (
                <div
                    className="lightbox-overlay"
                    onClick={() => setActiveLightboxMedia(null)}
                >
                    <div
                        className="lightbox-content-box"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="lightbox-header-bar">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                {(() => {
                                    const meta = MEDIA_TYPE_META[activeLightboxMedia.file_type] || MEDIA_TYPE_META.vehicle_condition;
                                    return (
                                        <span className={`media-tag-pill ${meta.tagClass}`} style={{ fontSize: '12px', padding: '4px 10px' }}>
                                            <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>{meta.icon}</span>
                                            <span>{meta.label}</span>
                                        </span>
                                    );
                                })()}
                                <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                                    {activeLightboxMedia.uploaded_at
                                        ? new Date(activeLightboxMedia.uploaded_at).toLocaleString('en-US')
                                        : 'Inspection Photo'}
                                </span>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <button
                                    type="button"
                                    className="media-action-icon-btn delete-btn"
                                    onClick={() => setDeleteMediaTarget(activeLightboxMedia)}
                                    title="Delete this photo"
                                >
                                    <DeleteIcon fontSize="small" />
                                </button>
                                <button
                                    type="button"
                                    className="modal-close"
                                    onClick={() => setActiveLightboxMedia(null)}
                                    style={{ color: 'var(--ink)' }}
                                    title="Close fullscreen view"
                                >
                                    <CloseIcon style={{ fontSize: '24px' }} />
                                </button>
                            </div>
                        </div>

                        <img
                            src={activeLightboxMedia.file_url}
                            alt="Inspection record"
                            className="lightbox-img-full"
                        />

                        <div className="lightbox-footer-bar">
                            <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                                Work Order: <strong>{order?.work_order_id}</strong> • Vehicle: <strong>{order?.make} {order?.model} ({order?.license_plate})</strong>
                            </span>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal: Delete Photo Confirmation Overlay */}
            {deleteMediaTarget && (
                <div
                    className="modal-overlay"
                    onClick={() => !isDeletingMedia && setDeleteMediaTarget(null)}
                    style={{ zIndex: 9999 }}
                >
                    <div
                        className="modal-content"
                        style={{ maxWidth: '440px', borderColor: 'rgba(180, 35, 24, 0.48)' }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <div
                                    style={{
                                        width: '36px',
                                        height: '36px',
                                        borderRadius: '8px',
                                        backgroundColor: 'rgba(180, 35, 24, 0.135)',
                                        color: 'var(--danger)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}
                                >
                                    <WarningAmberIcon style={{ fontSize: '22px' }} />
                                </div>
                                <div>
                                    <h3 style={{ margin: 0, fontSize: '17px', color: 'var(--ink)' }}>
                                        Delete this photo?
                                    </h3>
                                    <p style={{ margin: '2px 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>
                                        It will be removed from this job
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="modal-close"
                                onClick={() => setDeleteMediaTarget(null)}
                                disabled={isDeletingMedia}
                            >
                                <CloseIcon />
                            </button>
                        </div>

                        <div
                            style={{
                                display: 'flex',
                                gap: '12px',
                                alignItems: 'center',
                                backgroundColor: 'rgba(16, 24, 32, 0.06)',
                                border: '1px solid var(--border-glass)',
                                borderRadius: '8px',
                                padding: '10px',
                                margin: '14px 0',
                            }}
                        >
                            <img
                                src={deleteMediaTarget.file_url}
                                alt="Target item"
                                style={{ width: '64px', height: '64px', objectFit: 'cover', borderRadius: '6px' }}
                            />
                            <div style={{ flex: 1, fontSize: '12px' }}>
                                <div style={{ color: 'var(--text-main)', fontWeight: 600, marginBottom: '4px' }}>
                                    {MEDIA_TYPE_META[deleteMediaTarget.file_type]?.label || 'Vehicle photo'}
                                </div>
                                <div style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: '11px' }}>
                                    {deleteMediaTarget.uploaded_at
                                        ? new Date(deleteMediaTarget.uploaded_at).toLocaleDateString('en-US', {
                                              month: 'short',
                                              day: 'numeric',
                                              hour: '2-digit',
                                              minute: '2-digit',
                                          })
                                        : 'Photo'}
                                </div>
                            </div>
                        </div>

                        <p style={{ fontSize: '12px', color: 'var(--text-muted)', lineHeight: '1.5', margin: '0 0 18px 0' }}>
                            The photo is removed from this job's inspection record. This cannot be undone.
                        </p>

                        <div className="modal-actions">
                            <button
                                type="button"
                                className="btn-cancel"
                                onClick={() => setDeleteMediaTarget(null)}
                                disabled={isDeletingMedia}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="btn-danger-confirm"
                                onClick={handleConfirmDeleteMedia}
                                disabled={isDeletingMedia}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                            >
                                <DeleteIcon fontSize="small" />
                                <span>{isDeletingMedia ? 'Deleting…' : 'Delete photo'}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal: Delete Line Item Confirmation Overlay */}
            {deleteItemTarget && (
                <div
                    className="modal-overlay"
                    onClick={() => !isDeletingItem && setDeleteItemTarget(null)}
                    style={{ zIndex: 9999 }}
                >
                    <div
                        className="modal-content"
                        style={{ maxWidth: '460px', borderColor: 'rgba(180, 35, 24, 0.48)' }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <div
                                    style={{
                                        width: '36px',
                                        height: '36px',
                                        borderRadius: '8px',
                                        backgroundColor: 'rgba(180, 35, 24, 0.135)',
                                        color: 'var(--danger)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}
                                >
                                    <span className="material-symbols-outlined" style={{ fontSize: '22px' }}>warning</span>
                                </div>
                                <div>
                                    <h3 style={{ margin: 0, fontSize: '17px', color: 'var(--ink)' }}>
                                        Remove this line?
                                    </h3>
                                    <p style={{ margin: '2px 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>
                                        It comes off the parts and labour list
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="modal-close"
                                onClick={() => setDeleteItemTarget(null)}
                                disabled={isDeletingItem}
                            >
                                <CloseIcon />
                            </button>
                        </div>

                        {/* Item Details Box */}
                        <div
                            style={{
                                backgroundColor: 'rgba(16, 24, 32, 0.06)',
                                border: '1px solid rgba(194, 65, 12, 0.225)',
                                borderRadius: '8px',
                                padding: '14px',
                                margin: '16px 0',
                            }}
                        >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <span className={`item-type-badge type-${deleteItemTarget.item_type || 'part'}`}>
                                    {(deleteItemTarget.item_type || 'part').toUpperCase()}
                                </span>
                                <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent-yellow)', fontWeight: 700, fontSize: '15px' }}>
                                    {formatCurrency(deleteItemTarget.total_price || ((Number(deleteItemTarget.quantity_or_hours) || 0) * (Number(deleteItemTarget.unit_price) || 0)) || 0)}
                                </span>
                            </div>
                            <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main, var(--ink))', marginBottom: '4px' }}>
                                {deleteItemTarget.description}
                            </div>
                            {deleteItemTarget.sku && (
                                <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', marginBottom: '6px' }}>
                                    SKU: {deleteItemTarget.sku}
                                </div>
                            )}
                            <div style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'flex', gap: '16px', marginTop: '6px' }}>
                                <span>Qty or hours <strong style={{ color: 'var(--ink)' }}>{(parseFloat(deleteItemTarget.quantity_or_hours) || 0).toFixed(2)}</strong></span>
                                <span>Rate <strong style={{ color: 'var(--ink)' }}>{formatCurrency(deleteItemTarget.unit_price)}</strong></span>
                            </div>
                        </div>

                        <p style={{ fontSize: '12px', color: 'var(--text-muted)', lineHeight: '1.5', margin: '0 0 20px 0' }}>
                            <strong>Stock Restoration:</strong> If this is an inventory spare part, the allocated quantity will be automatically returned to parts inventory stock.
                        </p>

                        <div className="modal-actions">
                            <button
                                type="button"
                                className="btn-cancel"
                                onClick={() => setDeleteItemTarget(null)}
                                disabled={isDeletingItem}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={handleConfirmDeleteLineItem}
                                disabled={isDeletingItem}
                                style={{
                                    height: '38px',
                                    padding: '0 18px',
                                    backgroundColor: 'var(--danger)',
                                    border: 'none',
                                    color: '#FFFFFF',
                                    borderRadius: '6px',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    fontSize: '13px',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                }}
                            >
                                <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>delete</span>
                                {isDeletingItem ? 'Removing…' : 'Remove line'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
