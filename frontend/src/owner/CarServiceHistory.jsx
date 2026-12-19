import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import StyledLoading from '../components/StyledLoading';
import SearchIcon from '@mui/icons-material/Search';
import DirectionsCarIcon from '@mui/icons-material/DirectionsCar';
import RefreshIcon from '@mui/icons-material/Refresh';
import MenuIcon from '@mui/icons-material/Menu';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import HistoryIcon from '@mui/icons-material/History';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ZoomInIcon from '@mui/icons-material/ZoomIn';
import CloseIcon from '@mui/icons-material/Close';
import './CarServiceHistory.css';
import VehicleVisual from '../components/VehicleVisual';
import { API_BASE_URL } from '../config/api';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';

const MEDIA_TYPE_META = {
    vehicle_condition: {
        label: 'Vehicle Condition',
        icon: 'directions_car',
        tagClass: 'tag-condition',
    },
    part_damage: {
        label: 'Part Damage',
        icon: 'warning',
        tagClass: 'tag-damage',
    },
    receipt: {
        label: 'Supplier Receipt',
        icon: 'receipt_long',
        tagClass: 'tag-receipt',
    },
    other: {
        label: 'Repair Progress & QC',
        icon: 'photo_camera',
        tagClass: 'tag-other',
    },
};

export default function CarServiceHistory() {
    const { vin: paramVin } = useParams();
    const navigate = useNavigate();
    const { isAdmin, isStaff } = useAuth();
    const { formatCurrency, taxPercentage } = useCurrency();
    const activeTaxRate = parseFloat(taxPercentage) || 0;
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);

    const [vinInput, setVinInput] = useState(paramVin ? decodeURIComponent(paramVin).toUpperCase() : '');
    const [historyData, setHistoryData] = useState(null);
    const [isLoading, setIsLoading] = useState(Boolean(paramVin));
    const [errorMsg, setErrorMsg] = useState(null);
    const [activeLightboxMedia, setActiveLightboxMedia] = useState(null);
    const fetchAbortRef = useRef(null);

    useEffect(() => {
        return () => {
            if (fetchAbortRef.current) fetchAbortRef.current.abort();
        };
    }, []);

    const fetchHistoryForVin = async (targetVin) => {
        if (!targetVin || !targetVin.trim()) {
            setIsLoading(false);
            return;
        }
        if (fetchAbortRef.current) {
            fetchAbortRef.current.abort();
        }
        const controller = new AbortController();
        fetchAbortRef.current = controller;
        setIsLoading(true);
        setErrorMsg(null);
        try {
            const res = await fetch(
                `${API_BASE_URL}/vehicles/vin/${encodeURIComponent(targetVin.trim())}/history`,
                { signal: controller.signal }
            );
            if (!res.ok) {
                const errJson = await res.json().catch(() => ({}));
                setErrorMsg(errJson.error || `Vehicle with VIN ${targetVin} was not found.`);
                setHistoryData(null);
                return;
            }
            const json = await res.json();
            if (json.success && json.data) {
                setHistoryData(json.data);
            }
        } catch (err) {
            if (err.name === 'AbortError') return;
            console.error('Error fetching VIN history:', err);
            setErrorMsg(`Server connection error: ${err.message}`);
            setHistoryData(null);
        } finally {
            if (fetchAbortRef.current === controller) {
                setIsLoading(false);
            }
        }
    };

    useEffect(() => {
        if (paramVin) {
            const cleanVin = decodeURIComponent(paramVin).toUpperCase();
            setVinInput(cleanVin);
            fetchHistoryForVin(cleanVin);
        } else {
            if (fetchAbortRef.current) fetchAbortRef.current.abort();
            setVinInput('');
            setHistoryData(null);
            setErrorMsg(null);
            setIsLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [paramVin]);

    const handleSearchSubmit = (e) => {
        e.preventDefault();
        const cleanVin = vinInput.trim().toUpperCase();
        if (!cleanVin) return;
        const currentParamVin = paramVin ? decodeURIComponent(paramVin).toUpperCase() : '';
        if (cleanVin === currentParamVin) {
            fetchHistoryForVin(cleanVin);
        } else {
            navigate(`/owner/history/${encodeURIComponent(cleanVin)}`);
        }
    };

    return (
        <div className="vin-history-layout">
            <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />

            <div className="vin-history-wrapper">
                {/* Header */}
                <header className="vin-history-header">
                    <div className="header-left">
                        <button
                            className="mobile-menu-btn"
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label="Open Menu"
                        >
                            <MenuIcon fontSize="small" />
                        </button>

                        <Link to="/owner/cars" className="nav-link-btn">
                            <ArrowBackIcon fontSize="small" />
                            <span>My cars</span>
                        </Link>

                        <div className="header-title-badge">
                            <HistoryIcon fontSize="small" />
                            <span>Service history</span>
                        </div>

                        {/* Search by VIN Form */}
                        <form onSubmit={handleSearchSubmit} className="vin-search-form">
                            <SearchIcon fontSize="small" className="vin-search-icon" />
                            <input
                                type="text"
                                placeholder="Look up another VIN"
                                value={vinInput}
                                onChange={(e) => setVinInput(e.target.value.toUpperCase())}
                            />
                            <button type="submit" className="vin-search-submit-btn">
                                Search
                            </button>
                        </form>
                    </div>

                    <div className="header-right">
                        <button
                            type="button"
                            className="icon-btn"
                            onClick={() => fetchHistoryForVin(vinInput)}
                            disabled={isLoading || !vinInput.trim()}
                            title="Refresh" aria-label="Refresh"
                        >
                            <RefreshIcon className={isLoading ? 'refresh-spin' : ''} fontSize="small" />
                        </button>
                    </div>
                </header>

                {/* Main Content */}
                <main className="vin-history-main">
                    <div className="vin-history-container">
                        {/* Loading State */}
                        {isLoading && (
                            <StyledLoading
                                variant="card"
                                size="md"
                                message="Loading service history"
                                subtitle={`VIN ${vinInput || ''}`}
                                icon="history"
                                badge="Service history"
                            />
                        )}

                        {/* Error / Not Found State */}
                        {!isLoading && errorMsg && (
                            <div className="empty-history-box is-error">
                                <DirectionsCarIcon className="empty-history-icon" />
                                <h3>No records for this VIN</h3>
                                <p>{errorMsg}</p>
                                <Link to="/owner/cars" className="nav-link-btn">
                                    Back to my cars
                                </Link>
                            </div>
                        )}

                        {/* Empty / Search Prompt State for /owner/history */}
                        {!isLoading && !errorMsg && !historyData && (
                            <div className="empty-history-box">
                                <HistoryIcon className="empty-history-icon" />
                                <h3>Look up a car by VIN</h3>
                                <p>Enter a 17-character VIN above, or open one of your cars.</p>
                                <Link to="/owner/cars" className="nav-link-btn">
                                    Back to my cars
                                </Link>
                            </div>
                        )}

                        {/* Vehicle History Presentation (Only Selected Car) */}
                        {!isLoading && historyData && (
                            <>
                                {/* Hero Vehicle Profile Card */}
                                <section className="vehicle-hero-card">
                                    <div className="hero-top-row">
                                        <div className="hero-vehicle-identity-stack">
                                            <VehicleVisual
                                                type={historyData.vehicle.vehicle_type}
                                                make={historyData.vehicle.make}
                                                model={historyData.vehicle.model}
                                                size="lg"
                                                showBadge={true}
                                            />
                                            <div className="hero-title-group">
                                                <h1 className="hero-main-title">
                                                    {historyData.vehicle.year} {historyData.vehicle.make} {historyData.vehicle.model}
                                                </h1>
                                                <div className="hero-meta-pills">
                                                    <span className="hero-vin-badge">
                                                        {historyData.vehicle.vin}
                                                    </span>
                                                    <span className="hero-plate-badge">
                                                        {historyData.vehicle.license_plate}
                                                    </span>
                                                    <span className="hero-plate-badge">
                                                        {historyData.vehicle.vehicle_id}
                                                    </span>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="hero-owner-box">
                                            <span className="owner-title">Registered owner</span>
                                            <span className="owner-name-val">
                                                {historyData.vehicle.owner_name} {historyData.vehicle.is_vip ? <span className="vip-tag">VIP</span> : null}
                                            </span>
                                            <span className="owner-contact-sub">
                                                {historyData.vehicle.owner_phone || '—'}
                                            </span>
                                            <span className="owner-contact-sub">
                                                {historyData.vehicle.owner_email || '—'}
                                            </span>
                                        </div>
                                    </div>

                                    {/* High-Level Stats Bar */}
                                    <div className="hero-stats-grid">
                                        <div className="hero-stat-item">
                                            <span className="hero-stat-lbl">Visits</span>
                                            <span className="hero-stat-val font-mono">{historyData.totalVisits}</span>
                                        </div>
                                        <div className="hero-stat-item">
                                            <span className="hero-stat-lbl">Spent to date</span>
                                            <span className="hero-stat-val font-mono">
                                                {formatCurrency(historyData.totalSpent || 0)}
                                            </span>
                                        </div>
                                        <div className="hero-stat-item">
                                            <span className="hero-stat-lbl">Parts replaced</span>
                                            <span className="hero-stat-val font-mono">{historyData.totalPartsReplaced}</span>
                                        </div>
                                        <div className="hero-stat-item">
                                            <span className="hero-stat-lbl">Right now</span>
                                            <span className={`hero-stat-val is-status ${historyData.hasActiveOrder ? 'is-active' : 'is-clear'}`}>
                                                {historyData.hasActiveOrder ? `In the workshop · ${(historyData.activeStatus || 'active').replace(/_/g, ' ')}` : 'Nothing open'}
                                            </span>
                                        </div>
                                    </div>
                                </section>

                                {/* Chronological Service Timeline Section */}
                                <section className="timeline-section">
                                    <div className="timeline-section-title">
                                        <h2>Service log</h2>
                                        <span className="events-count-tag">
                                            {historyData.workOrders.length} {historyData.workOrders.length === 1 ? 'visit' : 'visits'}
                                        </span>
                                    </div>

                                    {historyData.workOrders.length === 0 ? (
                                        <div className="empty-history-box">
                                            <CalendarMonthIcon className="empty-history-icon" />
                                            <h3>No visits yet</h3>
                                            <p>This car is registered but has no work orders yet.</p>
                                        </div>
                                    ) : (
                                        <div className="timeline-cards-list">
                                            {historyData.workOrders.map((wo) => {
                                                const dateStr = wo.created_at
                                                    ? new Date(wo.created_at).toLocaleDateString('en-US', {
                                                          month: 'long',
                                                          day: 'numeric',
                                                          year: 'numeric',
                                                      })
                                                    : 'Date not recorded';

                                                return (
                                                    <article key={wo.work_order_id} className="timeline-card">
                                                        <div className="timeline-marker-dot"></div>

                                                        {/* Header: WO #, Date, Status */}
                                                        <div className="t-card-header">
                                                            <div className="t-header-title-group">
                                                                {isAdmin || isStaff ? (
                                                                    <Link
                                                                        to={
                                                                            isAdmin
                                                                                ? `/work-orders/${wo.work_order_id}`
                                                                                : `/staff/work-orders/${wo.work_order_id}`
                                                                        }
                                                                        className="t-wo-id font-mono"
                                                                        title="Open work order"
                                                                    >
                                                                        {wo.work_order_id}
                                                                    </Link>
                                                                ) : (
                                                                    <span className="t-wo-id is-static font-mono">
                                                                        {wo.work_order_id}
                                                                    </span>
                                                                )}
                                                                <span className="t-date-tag">{dateStr}</span>
                                                                {wo.bay_assigned && (
                                                                    <span className="t-bay-tag font-mono">
                                                                        Bay {wo.bay_assigned}
                                                                    </span>
                                                                )}
                                                            </div>

                                                            <span className={`t-status-pill status-${(wo.status || 'received').replace(/_/g, '-')}`}>
                                                                {(wo.status || 'received').replace(/_/g, ' ')}
                                                            </span>
                                                        </div>

                                                        {/* Customer Observations / Diagnostics Notes */}
                                                        {(wo.initial_observations || wo.notes) && (
                                                            <div className="t-complaint-box">
                                                                <span className="t-complaint-lbl">What was reported</span>
                                                                <p className="t-complaint-txt">{wo.initial_observations || wo.notes}</p>
                                                            </div>
                                                        )}

                                                        {/* Itemized Parts & Labor Table */}
                                                        {wo.items && wo.items.length > 0 && (
                                                            <div className="t-items-table-wrap">
                                                                <table className="t-items-table font-mono stack-table">
                                                                    <thead>
                                                                        <tr>
                                                                            <th className="col-type">Type</th>
                                                                            <th>Item</th>
                                                                            <th className="col-num">Qty / hrs</th>
                                                                            <th className="col-num">Rate</th>
                                                                            <th className="col-num">Total</th>
                                                                        </tr>
                                                                    </thead>
                                                                    <tbody>
                                                                        {wo.items.map((item) => (
                                                                            <tr key={item.item_id}>
                                                                                <td data-label="Type" data-place="id">
                                                                                    <span className={`t-item-type-tag ${item.item_type === 'part' ? 'tag-part' : 'tag-labor'}`}>
                                                                                        {item.item_type}
                                                                                    </span>
                                                                                </td>
                                                                                <td data-label="Item" data-place="title">
                                                                                    {item.item_type === 'part'
                                                                                        ? `${item.part_name || item.description || 'Replacement part'} (${item.sku || 'N/A'})`
                                                                                        : (item.description || 'Labour')}
                                                                                </td>
                                                                                <td data-label="Qty / hrs" data-place="third">{parseFloat(item.quantity_or_hours ?? item.quantity ?? 1).toFixed(item.item_type === 'part' ? 0 : 1)}</td>
                                                                                <td data-label="Rate" data-place="third">{formatCurrency(item.unit_price || 0)}</td>
                                                                                <td data-label="Total" data-place="third" className="col-num is-total">
                                                                                    {formatCurrency(item.total_price || 0)}
                                                                                </td>
                                                                            </tr>
                                                                        ))}
                                                                    </tbody>
                                                                </table>
                                                            </div>
                                                        )}

                                                        {/* Attached Photos / Visual Inspection Gallery */}
                                                        {wo.media && wo.media.length > 0 && (
                                                            <div className="t-media-section">
                                                                <div className="t-media-header">
                                                                    <span className="material-symbols-outlined">photo_camera</span>
                                                                    <span className="t-media-title">Photos ({wo.media.length})</span>
                                                                </div>
                                                                <div className="t-media-grid">
                                                                    {wo.media.map((m) => {
                                                                        const meta = MEDIA_TYPE_META[m.file_type] || MEDIA_TYPE_META.vehicle_condition;
                                                                        const dateFormatted = m.uploaded_at
                                                                            ? new Date(m.uploaded_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                                                                            : '';
                                                                        return (
                                                                            <div
                                                                                key={m.media_id}
                                                                                className="t-media-card"
                                                                                onClick={() => setActiveLightboxMedia({ ...m, work_order_id: wo.work_order_id, vehicle: historyData.vehicle })}
                                                                                title="Open photo"
                                                                            >
                                                                                <div className="t-media-img-wrap">
                                                                                    <img src={m.file_url} alt="Inspection" className="t-media-img" loading="lazy" />
                                                                                    <div className="t-media-zoom-overlay">
                                                                                        <ZoomInIcon />
                                                                                        <span>Open</span>
                                                                                    </div>
                                                                                </div>
                                                                                <div className="t-media-info">
                                                                                    <span className={`t-media-pill ${meta.tagClass}`}>
                                                                                        <span className="material-symbols-outlined">{meta.icon}</span>
                                                                                        <span>{meta.label}</span>
                                                                                    </span>
                                                                                    {dateFormatted && <span className="t-media-date">{dateFormatted}</span>}
                                                                                </div>
                                                                            </div>
                                                                        );
                                                                    })}
                                                                </div>
                                                            </div>
                                                        )}

                                                        {/* Footer: Tech & Total Billing Cost */}
                                                        <div className="t-card-footer">
                                                            <div className="t-footer-tech">
                                                                <span>Technician <strong>{wo.assigned_staff_name || 'Not recorded'}</strong></span>
                                                                {wo.service_advisor_name && <span> · Advisor {wo.service_advisor_name}</span>}
                                                            </div>

                                                            {(() => {
                                                                const effectiveTaxRate = wo.tax_rate != null ? parseFloat(wo.tax_rate) : activeTaxRate;
                                                                const baseSubtotal = parseFloat(wo.invoice_subtotal ?? wo.total_cost ?? wo.estimated_cost ?? 0);
                                                                const computedTotal = wo.total_with_tax != null
                                                                    ? parseFloat(wo.total_with_tax)
                                                                    : baseSubtotal * (1 + effectiveTaxRate / 100);
                                                                return (
                                                                    <div className="t-cost-total">
                                                                        <span className="t-cost-label">Invoice total {effectiveTaxRate > 0 ? `incl. ${effectiveTaxRate}% tax` : 'no tax'}</span>
                                                                        <span>{formatCurrency(computedTotal)}</span>
                                                                    </div>
                                                                );
                                                            })()}
                                                        </div>
                                                    </article>
                                                );
                                            })}
                                        </div>
                                    )}
                                </section>
                            </>
                        )}
                    </div>
                </main>
            </div>

            {/* Fullscreen Lightbox Modal for Owner Inspection */}
            {activeLightboxMedia && (
                <div className="lightbox-overlay" onClick={() => setActiveLightboxMedia(null)}>
                    <div className="lightbox-content-box" onClick={(e) => e.stopPropagation()}>
                        <div className="lightbox-header-bar">
                            <div className="lightbox-meta">
                                {(() => {
                                    const meta = MEDIA_TYPE_META[activeLightboxMedia.file_type] || MEDIA_TYPE_META.vehicle_condition;
                                    return (
                                        <span className={`t-media-pill ${meta.tagClass}`}>
                                            <span className="material-symbols-outlined">{meta.icon}</span>
                                            <span>{meta.label}</span>
                                        </span>
                                    );
                                })()}
                                <span className="lightbox-date font-mono">
                                    {activeLightboxMedia.uploaded_at
                                        ? new Date(activeLightboxMedia.uploaded_at).toLocaleString('en-US')
                                        : 'Inspection photo'}
                                </span>
                            </div>

                            <button
                                type="button"
                                className="modal-close"
                                onClick={() => setActiveLightboxMedia(null)}
                                title="Close" aria-label="Close"
                            >
                                <CloseIcon />
                            </button>
                        </div>

                        <img
                            src={activeLightboxMedia.file_url}
                            alt="Vehicle inspection record"
                            className="lightbox-img-full"
                        />

                        <div className="lightbox-footer-bar">
                            <span className="lightbox-date font-mono">
                                Work order <strong>{activeLightboxMedia.work_order_id}</strong>
                                {activeLightboxMedia.vehicle && (
                                    <span> · <strong>{activeLightboxMedia.vehicle.year} {activeLightboxMedia.vehicle.make} {activeLightboxMedia.vehicle.model} ({activeLightboxMedia.vehicle.license_plate})</strong></span>
                                )}
                            </span>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
