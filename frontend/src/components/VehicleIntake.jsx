import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import Sidebar from './Sidebar';
import VehicleVisual from './VehicleVisual';
import { VEHICLE_TYPES, resolveVehicleType } from '../utils/vehicleVisuals';
import './css/VehicleIntake.css';
import { useCurrency } from '../context/CurrencyContext';
import { API_BASE_URL } from '../config/api';
// Local API URL fallback: 'http://localhost:5000/api'

const INITIAL_FORM_STATE = {
    vin: '',
    make: '',
    model: '',
    year: '',
    licensePlate: '',
    vehicleType: 'Sedan',
    ownerSearch: '',
    fullName: '',
    phone: '',
    email: '',
    notes: '',
};

export default function VehicleIntake() {
    const navigate = useNavigate();
    const { formatCurrency } = useCurrency();
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const [formData, setFormData] = useState(INITIAL_FORM_STATE);
    const [selectedOwnerId, setSelectedOwnerId] = useState(null);
    const [ownerSearchResults, setOwnerSearchResults] = useState([]);
    const [isSearchingOwners, setIsSearchingOwners] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [notification, setNotification] = useState(null);
    const [intakeSuccessData, setIntakeSuccessData] = useState(null);

    const [phoneOwners, setPhoneOwners] = useState(null); // customers with the typed phone number, null = not looked up

    const isMountedRef = useRef(true);
    const ownerSourceRef = useRef(null); // 'search' | 'vin' | null
    const ownerSearchAbortRef = useRef(null);
    const vinLookupAbortRef = useRef(null);
    const notificationTimerRef = useRef(null);

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
            if (ownerSearchAbortRef.current) ownerSearchAbortRef.current.abort();
            if (vinLookupAbortRef.current) vinLookupAbortRef.current.abort();
            if (notificationTimerRef.current) clearTimeout(notificationTimerRef.current);
        };
    }, []);

    const showNotification = (msg, type = 'success') => {
        if (notificationTimerRef.current) clearTimeout(notificationTimerRef.current);
        setNotification({ msg, type });
        notificationTimerRef.current = setTimeout(() => {
            if (isMountedRef.current) setNotification(null);
        }, 5000);
    };

    // Live search for existing owners
    useEffect(() => {
        const query = formData.ownerSearch.trim();
        if (ownerSearchAbortRef.current) {
            ownerSearchAbortRef.current.abort();
            ownerSearchAbortRef.current = null;
        }
        if (query.length < 2) {
            setOwnerSearchResults([]);
            setIsSearchingOwners(false);
            return;
        }

        const controller = new AbortController();
        ownerSearchAbortRef.current = controller;

        const timer = setTimeout(async () => {
            if (isMountedRef.current) setIsSearchingOwners(true);
            try {
                const res = await fetch(`${API_BASE_URL}/owners/search?query=${encodeURIComponent(query)}`, {
                    signal: controller.signal,
                });
                if (res.ok && !controller.signal.aborted && isMountedRef.current) {
                    const data = await res.json();
                    if (data.success && !controller.signal.aborted && isMountedRef.current) {
                        setOwnerSearchResults(data.data);
                    }
                }
            } catch (err) {
                if (err.name !== 'AbortError') {
                    console.warn('Owner search error:', err.message);
                }
            } finally {
                if (isMountedRef.current && !controller.signal.aborted) {
                    setIsSearchingOwners(false);
                }
            }
        }, 250);

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [formData.ownerSearch]);

    // A phone number brings up its customer and all their cars.
    useEffect(() => {
        const phone = formData.phone.trim();
        setPhoneOwners(null);
        if (phone.replace(/\D/g, '').length < 7) return undefined;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const res = await fetch(`${API_BASE_URL}/owners/by-phone?phone=${encodeURIComponent(phone)}`, { signal: controller.signal });
                const json = await res.json();
                if (!res.ok || controller.signal.aborted) return;
                setPhoneOwners(json.data);
                // One customer has this number: fill in who they are, unless a name is already there.
                if (json.data.length === 1) {
                    const [owner] = json.data;
                    setFormData((prev) => (prev.fullName.trim() ? prev : { ...prev, fullName: owner.full_name || '', email: owner.email_address || prev.email }));
                }
            } catch (err) {
                if (err.name !== 'AbortError') console.warn('Phone lookup error:', err.message);
            }
        }, 350);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [formData.phone]);

    const linkOwner = (owner) => ({ fullName: owner.full_name || '', phone: formData.phone, email: owner.email_address || '' });
    const handlePickCar = (owner, car) => {
        ownerSourceRef.current = 'search';
        setSelectedOwnerId(owner.owner_id);
        setFormData((prev) => ({
            ...prev, ...linkOwner(owner), vin: car.vin || '', make: car.make || '', model: car.model || '', year: car.year ? String(car.year) : '',
            licensePlate: car.license_plate || '', vehicleType: car.vehicle_type || resolveVehicleType('', car.make, car.model) || 'Sedan',
        }));
    };
    const handleOtherCar = (owner) => {
        ownerSourceRef.current = 'search';
        setSelectedOwnerId(owner.owner_id);
        setFormData((prev) => ({ ...prev, ...linkOwner(owner), vin: '', make: '', model: '', year: '', licensePlate: '', vehicleType: 'Sedan' }));
        document.getElementById('vin')?.focus();
    };

    // Live auto-lookup for VIN as user types (debounced) or on blur/search
    const handleVinLookup = async (vinToQuery, isManual = false) => {
        const vin = (vinToQuery !== undefined ? vinToQuery : formData.vin).trim().toUpperCase();
        if (!vin || vin.length < 3) {
            if (isManual) {
                showNotification('Please enter at least 3 characters of a VIN to search.', 'warning');
            }
            return;
        }

        if (vinLookupAbortRef.current) {
            vinLookupAbortRef.current.abort();
        }
        const controller = new AbortController();
        vinLookupAbortRef.current = controller;

        try {
            const res = await fetch(`${API_BASE_URL}/vehicles/vin/${encodeURIComponent(vin)}`, {
                signal: controller.signal,
            });
            if (res.ok && !controller.signal.aborted && isMountedRef.current) {
                const json = await res.json();
                if (controller.signal.aborted || !isMountedRef.current) return;

                if (json.found && json.data) {
                    const v = json.data;
                    const resolvedType = v.vehicle_type || resolveVehicleType('', v.make, v.model) || 'Sedan';
                    setFormData((prev) => ({
                        ...prev,
                        vin: v.vin || vin,
                        make: v.make || prev.make,
                        model: v.model || prev.model,
                        year: v.year ? String(v.year) : prev.year,
                        licensePlate: v.license_plate || prev.licensePlate,
                        vehicleType: resolvedType || prev.vehicleType,
                        fullName: v.owner_name || prev.fullName,
                        phone: v.owner_phone || prev.phone,
                        email: v.owner_email || prev.email,
                    }));
                    if (v.owner_id) {
                        ownerSourceRef.current = 'vin';
                        setSelectedOwnerId(v.owner_id);
                    }
                    showNotification(`Auto-filled details for existing vehicle ${v.year || ''} ${v.make || ''} ${v.model || ''} (${resolvedType})`, 'success');
                } else {
                    if (ownerSourceRef.current === 'vin') {
                        ownerSourceRef.current = null;
                        setSelectedOwnerId(null);
                    }
                    if (isManual) {
                        showNotification(`VIN "${vin}" is not in database. Enter new vehicle & owner details below.`, 'info');
                    }
                }
            }
        } catch (err) {
            if (err.name !== 'AbortError') {
                console.warn('VIN lookup error:', err.message);
            }
        } finally {
            if (vinLookupAbortRef.current === controller) {
                vinLookupAbortRef.current = null;
            }
        }
    };

    // Auto-search VIN as user types (debounced 350ms)
    useEffect(() => {
        const vin = formData.vin.trim().toUpperCase();
        if (vin.length < 5) return;

        const timer = setTimeout(() => {
            handleVinLookup(vin, false);
        }, 350);

        return () => {
            clearTimeout(timer);
            if (vinLookupAbortRef.current) {
                vinLookupAbortRef.current.abort();
                vinLookupAbortRef.current = null;
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [formData.vin]);

    const handleVinBlur = () => {
        if (formData.vin.trim().length >= 3) {
            handleVinLookup(formData.vin.trim().toUpperCase(), false);
        }
    };

    const handleVehicleTypeSelect = (typeId) => {
        setFormData((prev) => ({
            ...prev,
            vehicleType: typeId,
        }));
    };

    const handleChange = (e) => {
        const { name, value } = e.target;
        setFormData((prev) => {
            const next = {
                ...prev,
                [name]: name === 'vin' || name === 'licensePlate' ? value.toUpperCase() : value,
            };

            // If user types model or make, intelligently suggest car body type if still default
            if ((name === 'make' || name === 'model') && (!prev.vehicleType || prev.vehicleType === 'Sedan')) {
                const suggested = resolveVehicleType('', next.make, next.model);
                if (suggested && suggested !== 'Sedan') {
                    next.vehicleType = suggested;
                }
            }

            return next;
        });

        // Clear VIN-derived owner link if VIN is edited, or clear any owner link when owner fields are edited manually
        if (name === 'vin' && ownerSourceRef.current === 'vin') {
            ownerSourceRef.current = null;
            setSelectedOwnerId(null);
        } else if (name === 'fullName' || name === 'phone' || name === 'email') {
            ownerSourceRef.current = null;
            setSelectedOwnerId(null);
        }
    };

    const handleSelectExistingOwner = (owner) => {
        ownerSourceRef.current = 'search';
        setSelectedOwnerId(owner.owner_id);
        setFormData((prev) => ({
            ...prev,
            ownerSearch: '',
            fullName: owner.full_name,
            phone: owner.phone_number,
            email: owner.email_address || '',
        }));
        setOwnerSearchResults([]);
        showNotification(`Selected existing owner: ${owner.full_name} (${owner.owner_id})`, 'info');
    };

    const handleClearSelectedOwner = () => {
        ownerSourceRef.current = null;
        setSelectedOwnerId(null);
        setFormData((prev) => ({
            ...prev,
            fullName: '',
            phone: '',
            email: '',
        }));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();

        // Validation
        if (!formData.vin.trim() || !formData.make.trim() || !formData.model.trim() || !formData.year || !formData.licensePlate.trim()) {
            showNotification('Please fill in all vehicle identification details.', 'error');
            return;
        }

        if (!formData.fullName.trim() || !formData.phone.trim()) {
            showNotification('Owner Full Name and Phone Number are required.', 'error');
            return;
        }

        setIsSubmitting(true);

        try {
            const response = await fetch(`${API_BASE_URL}/intake`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    vin: formData.vin,
                    make: formData.make,
                    model: formData.model,
                    year: formData.year,
                    licensePlate: formData.licensePlate,
                    vehicle_type: formData.vehicleType || 'Sedan',
                    vehicleType: formData.vehicleType || 'Sedan',
                    fullName: formData.fullName,
                    phone: formData.phone,
                    email: formData.email,
                    selectedOwnerId,
                    notes: formData.notes,
                }),
            });

            const data = await response.json();

            if (!response.ok) {
                showNotification(data.error || 'Failed to complete vehicle intake.', 'error');
                return;
            }

            setIntakeSuccessData(data.data);
            showNotification(`Work Order ${data.data.work_order_id} created successfully!`, 'success');
        } catch (err) {
            showNotification(`Server error during intake: ${err.message}`, 'error');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleResetForm = () => {
        if (vinLookupAbortRef.current) {
            vinLookupAbortRef.current.abort();
            vinLookupAbortRef.current = null;
        }
        ownerSourceRef.current = null;
        setFormData(INITIAL_FORM_STATE);
        setSelectedOwnerId(null);
        setIntakeSuccessData(null);
    };

    return (
        <div className="intake-layout">
            {/* Sidebar Navigation */}
            <Sidebar
                isOpen={isSidebarOpen}
                onClose={() => setIsSidebarOpen(false)}
            />

            {/* Main Content Viewport */}
            <div className="intake-wrapper">
                {/* Top App Bar Header */}
                <header className="intake-header">
                    <div className="header-left">
                        <button
                            className="mobile-menu-btn"
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label="Open Navigation Menu"
                        >
                            <span className="material-symbols-outlined">menu</span>
                        </button>
                        <h2 className="header-title">Vehicle intake</h2>
                    </div>

                    <div className="header-right">
                    </div>
                </header>

                {/* Scrollable Main Form Canvas */}
                <main className="intake-main">
                    {/* Toast Notification */}
                    {notification && (
                        <div className={`intake-toast intake-toast-${notification.type}`}>
                            <span className="material-symbols-outlined">
                                {notification.type === 'error' ? 'error' : notification.type === 'info' ? 'info' : 'check_circle'}
                            </span>
                            <span>{notification.msg}</span>
                        </div>
                    )}

                    <div className="page-header intake-page-header">
                        <div>
                            <span className="page-eyebrow">Front desk</span>
                            <h1 className="page-title">Check a vehicle in</h1>
                            <p className="page-subtitle">Start with the phone number or the VIN. Saving opens a work order.</p>
                        </div>
                    </div>

                    <form id="intakeForm" onSubmit={handleSubmit} className="intake-grid">
                        {/* Start here: a returning customer's phone number lists their cars */}
                        <section className="intake-card intake-phone col-span-12">
                            <div className="intake-phone-ask">
                                <label htmlFor="startPhone">Customer's phone number</label>
                                <input type="tel" id="startPhone" name="phone" autoComplete="off" placeholder="Type the number to see their cars" value={formData.phone} onChange={handleChange} className="font-mono" />
                                <p>New customer, or only have the VIN? Just fill in the form below.</p>
                            </div>
                            <div className="intake-phone-found" aria-live="polite">
                                {phoneOwners?.length === 0 && <p className="intake-phone-none">No customer has this number yet. Fill in the car and the owner below and they will be added.</p>}
                                {phoneOwners?.map((owner) => {
                                    const cars = owner.vehicles;
                                    return (
                                        <div key={owner.owner_id}>
                                            <h3>{cars.length === 0 ? `${owner.full_name} has no cars saved yet` : cars.length === 1 ? `${owner.full_name} has one car` : `${owner.full_name} has ${cars.length} cars. Which one is here today?`}</h3>
                                            <div className="intake-cars">
                                                {cars.map((car) => {
                                                    const on = selectedOwnerId === owner.owner_id && formData.vin.trim().toUpperCase() === String(car.vin || '').toUpperCase();
                                                    return (
                                                        <button key={car.vehicle_id} type="button" aria-pressed={on} className={on ? 'on' : ''} onClick={() => handlePickCar(owner, car)}>
                                                            <VehicleVisual size="xs" type={car.vehicle_type} make={car.make} model={car.model} showBadge={false} />
                                                            <span>
                                                                <b>{car.make} {car.model} {car.year}</b>
                                                                <span className="font-mono">{car.license_plate}</span>
                                                                <small className={car.open_job ? 'is-open' : ''}>{car.open_job ? `Already has an open job: ${car.open_job}` : car.last_visit ? `Last visit ${new Date(car.last_visit).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : 'First visit'}</small>
                                                            </span>
                                                            {on && <span className="material-symbols-outlined">check_circle</span>}
                                                        </button>
                                                    );
                                                })}
                                                <button type="button" className="is-new" onClick={() => handleOtherCar(owner)}><span className="material-symbols-outlined">add</span><span><b>A different car</b><small>Add it for {owner.full_name}</small></span></button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </section>

                        {/* Section 1: Vehicle Identification */}
                        <section className="intake-card col-span-8">
                            <div className="card-header">
                                <span className="material-symbols-outlined header-icon">
                                    directions_car
                                </span>
                                <div>
                                    <h3>Vehicle</h3>
                                    <p className="card-desc">VIN, make, model, year, plate and body style.</p>
                                </div>
                            </div>

                            {/* Dynamic Vehicle Visual Preview Banner */}
                            <div className="intake-vehicle-preview-banner">
                                <VehicleVisual size="md" type={formData.vehicleType} make={formData.make} model={formData.model} showBadge />
                                <div className="preview-text-block">
                                    <span className="preview-label">Preview</span>
                                    <h4 className="preview-headline">{formData.year || '202X'} {formData.make || 'Vehicle'} {formData.model || 'Model'}</h4>
                                    <span className="preview-plate font-mono">
                                        Plate {formData.licensePlate || '—'} · VIN {formData.vin ? formData.vin : '—'}
                                    </span>
                                </div>
                            </div>

                            <div className="form-grid">
                                {/* VIN Input */}
                                <div className="form-group col-span-12">
                                    <label htmlFor="vin">VIN *</label>
                                    <div className="input-with-action">
                                        <input
                                            type="text"
                                            id="vin"
                                            name="vin"
                                            maxLength={17}
                                            placeholder="17 characters, e.g. 1HGCR2F83HA001234"
                                            value={formData.vin}
                                            onChange={handleChange}
                                            onBlur={handleVinBlur}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    handleVinLookup(undefined, true);
                                                }
                                            }}
                                            className="uppercase-input font-mono"
                                            required
                                        />
                                        <button
                                            type="button"
                                            className="input-action-btn"
                                            onClick={() => handleVinLookup(undefined, true)}
                                            title="Lookup VIN in database"
                                        >
                                            <span className="material-symbols-outlined">search</span>
                                        </button>
                                    </div>
                                </div>

                                {/* Make */}
                                <div className="form-group col-span-6">
                                    <label htmlFor="make">Make *</label>
                                    <input
                                        type="text"
                                        id="make"
                                        name="make"
                                        placeholder="e.g., Toyota, BMW, Audi"
                                        value={formData.make}
                                        onChange={handleChange}
                                        required
                                    />
                                </div>

                                {/* Model */}
                                <div className="form-group col-span-6">
                                    <label htmlFor="model">Model *</label>
                                    <input
                                        type="text"
                                        id="model"
                                        name="model"
                                        placeholder="e.g., Camry, M3, Q5"
                                        value={formData.model}
                                        onChange={handleChange}
                                        required
                                    />
                                </div>

                                {/* Year */}
                                <div className="form-group col-span-6">
                                    <label htmlFor="year">Year *</label>
                                    <input
                                        type="number"
                                        id="year"
                                        name="year"
                                        min="1900"
                                        max="2100"
                                        placeholder="e.g., 2024"
                                        value={formData.year}
                                        onChange={handleChange}
                                        className="font-mono"
                                        required
                                    />
                                </div>

                                {/* License Plate */}
                                <div className="form-group col-span-6">
                                    <label htmlFor="licensePlate">License plate *</label>
                                    <input
                                        type="text"
                                        id="licensePlate"
                                        name="licensePlate"
                                        placeholder="e.g., 7XYZ890"
                                        value={formData.licensePlate}
                                        onChange={handleChange}
                                        className="uppercase-input font-mono"
                                        required
                                    />
                                </div>

                                {/* Car Body Type Selector */}
                                <div className="form-group col-span-12 vehicle-type-selector-group">
                                    <div className="type-selector-header">
                                        <label>Vehicle body type *</label>
                                        <span className="type-selector-hint">Shown on job cards across the workshop</span>
                                    </div>
                                    <div className="vehicle-type-cards-grid">
                                        {VEHICLE_TYPES.map((vt) => {
                                            const isSelected = formData.vehicleType === vt.id;
                                            return (
                                                <div
                                                    key={vt.id}
                                                    className={`vehicle-type-choice-card ${isSelected ? 'selected' : ''}`}
                                                    onClick={() => handleVehicleTypeSelect(vt.id)}
                                                    role="button"
                                                    tabIndex={0}
                                                    style={{
                                                        '--type-accent': vt.badgeColor,
                                                        '--type-accent-bg': vt.accentBg,
                                                        '--type-border': vt.borderColor,
                                                    }}
                                                >
                                                    <div className="type-card-thumb">
                                                        <VehicleVisual size="sm" type={vt.id} glow={false} />
                                                    </div>
                                                    <div className="type-card-info">
                                                        <span className="type-card-title">{vt.label}</span>
                                                        <span className="type-card-sub">{vt.subLabel}</span>
                                                    </div>
                                                    {isSelected && (
                                                        <div className="type-check-badge">
                                                            <span className="material-symbols-outlined">check_circle</span>
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        </section>

                        {/* Section 2: Owner Details */}
                        <section className="intake-card col-span-4">
                            <div className="card-header">
                                <span className="material-symbols-outlined header-icon">
                                    person
                                </span>
                                <div>
                                    <h3>Owner</h3>
                                    <p className="card-desc">Find an existing customer or add a new one.</p>
                                </div>
                            </div>

                            {/* Existing Owner Search Bar */}
                            <div className="form-group search-group">
                                <label>Find existing owner</label>
                                <div className="search-input-wrapper">
                                    <span className={`material-symbols-outlined search-icon ${isSearchingOwners ? 'spinning-icon' : ''}`}>
                                        {isSearchingOwners ? 'sync' : 'search'}
                                    </span>
                                    <input
                                        type="text"
                                        name="ownerSearch"
                                        placeholder="Search by name, phone, email, or ID..."
                                        value={formData.ownerSearch}
                                        onChange={handleChange}
                                    />
                                </div>

                                {/* Dropdown Search Results */}
                                {ownerSearchResults.length > 0 && (
                                    <div className="owner-search-dropdown">
                                        {ownerSearchResults.map((owner) => (
                                            <div
                                                key={owner.owner_id}
                                                className="owner-result-item"
                                                onClick={() => handleSelectExistingOwner(owner)}
                                            >
                                                <div className="owner-result-name">
                                                    <strong>{owner.full_name}</strong>
                                                    <span className="owner-result-id">{owner.owner_id}</span>
                                                </div>
                                                <div className="owner-result-details">
                                                    <span>{owner.phone_number}</span>
                                                    {owner.email_address && <span> • {owner.email_address}</span>}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {selectedOwnerId && (
                                <div className="selected-owner-chip">
                                    <span className="material-symbols-outlined chip-verified-icon">verified</span>
                                    <span className="chip-text">Linked owner <strong>{selectedOwnerId}</strong></span>
                                    <button type="button" onClick={handleClearSelectedOwner} className="chip-remove-btn" title="Clear selection">
                                        <span className="material-symbols-outlined chip-close-icon">close</span>
                                    </button>
                                </div>
                            )}

                            <div className="divider">
                                <span>{selectedOwnerId ? 'or edit their details' : 'or add a new owner'}</span>
                            </div>

                            <div className="form-stack">
                                <div className="form-group">
                                    <label htmlFor="fullName">Full name *</label>
                                    <input
                                        type="text"
                                        id="fullName"
                                        name="fullName"
                                        placeholder="First and last name"
                                        value={formData.fullName}
                                        onChange={handleChange}
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="phone">Phone number *</label>
                                    <input
                                        type="tel"
                                        id="phone"
                                        name="phone"
                                        placeholder="With or without country code"
                                        value={formData.phone}
                                        onChange={handleChange}
                                        className="font-mono"
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="email">Email address</label>
                                    <input
                                        type="email"
                                        id="email"
                                        name="email"
                                        placeholder="owner@example.com"
                                        value={formData.email}
                                        onChange={handleChange}
                                    />
                                </div>
                            </div>
                        </section>

                        {/* Section 3: Notes & Initial Observations */}
                        <section className="intake-card col-span-12">
                            <div className="card-header">
                                <span className="material-symbols-outlined header-icon">
                                    assignment
                                </span>
                                <div>
                                    <h3>Customer concerns</h3>
                                    <p className="card-desc">What the customer reported and anything you noticed at check-in.</p>
                                </div>
                            </div>

                            <div className="media-grid">
                                {/* Notes Column */}
                                <div className="form-group notes-group">
                                    <label htmlFor="notes">Notes</label>
                                    <textarea
                                        id="notes"
                                        name="notes"
                                        rows={4}
                                        placeholder="Reason for the visit, symptoms, visible damage"
                                        value={formData.notes}
                                        onChange={handleChange}
                                    />
                                </div>

                                {/* Work Order Defaults Metadata Box */}
                                <div className="intake-meta-card">
                                    <div className="meta-card-title">
                                        <span className="material-symbols-outlined">tune</span>
                                        <span>The new work order starts with</span>
                                    </div>
                                    <div className="meta-details-list">
                                        <div className="meta-item">
                                            <span className="meta-label">Status</span>
                                            <span className="meta-val status-received-badge">Received</span>
                                        </div>
                                        <div className="meta-item">
                                            <span className="meta-label">Estimate</span>
                                            <span className="meta-val font-mono">{formatCurrency(0)}</span>
                                        </div>
                                        <div className="meta-item">
                                            <span className="meta-label">Total</span>
                                            <span className="meta-val font-mono">{formatCurrency(0)}</span>
                                        </div>
                                        <div className="meta-item">
                                            <span className="meta-label">Bay and staff</span>
                                            <span className="meta-val is-muted">Unassigned</span>
                                        </div>
                                        <div className="meta-item">
                                            <span className="meta-label">Schedule</span>
                                            <span className="meta-val is-muted">Not scheduled</span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </section>
                    </form>
                </main>

                {/* Sticky Action Bar */}
                <footer className="intake-sticky-footer">
                    <div className="footer-actions">
                        <button type="button" className="cancel-btn" onClick={handleResetForm}>
                            Clear form
                        </button>
                        <button type="submit" form="intakeForm" className="submit-btn" disabled={isSubmitting}>
                            <span className="material-symbols-outlined">{isSubmitting ? 'hourglass_top' : 'save'}</span>
                            <span>{isSubmitting ? 'Saving…' : 'Save and open work order'}</span>
                        </button>
                    </div>
                </footer>
            </div>

            {/* Modal: Intake Success Summary */}
            {intakeSuccessData && (() => {
                const successVehicle = intakeSuccessData.vehicle || intakeSuccessData;
                const successOwner = intakeSuccessData.owner || intakeSuccessData;
                const resolvedType = successVehicle.vehicle_type || formData.vehicleType;
                const displayMake = successVehicle.make || formData.make;
                const displayModel = successVehicle.model || formData.model;
                const displayYear = successVehicle.year || formData.year;
                const displayVin = successVehicle.vin || formData.vin;
                const displayVehicleId = successVehicle.vehicle_id || '';
                const displayOwnerName = successOwner.full_name || intakeSuccessData.owner_name || formData.fullName;
                const displayOwnerId = successOwner.owner_id || '';
                const displayOwnerPhone = successOwner.phone_number || intakeSuccessData.owner_phone || formData.phone;

                return (
                    <div className="intake-modal-overlay">
                        <div className="intake-modal-content">
                            <div className="success-icon-wrap">
                                <span className="material-symbols-outlined success-check-icon">task_alt</span>
                            </div>
                            <h3 className="success-modal-title">Vehicle checked in</h3>
                            <p className="success-modal-subtitle">
                                A work order was opened with these details.
                            </p>

                            <div className="success-visual">
                                <VehicleVisual
                                    size="md"
                                    type={resolvedType}
                                    make={displayMake}
                                    model={displayModel}
                                    showBadge
                                />
                            </div>

                            <div className="success-details-grid">
                                <div className="success-detail-box">
                                    <span className="detail-label">Work order</span>
                                    <span className="detail-value text-yellow font-mono">{intakeSuccessData.work_order_id}</span>
                                </div>

                                <div className="success-detail-box">
                                    <span className="detail-label">Status</span>
                                    <span className="detail-value text-emerald font-mono">
                                        {(intakeSuccessData.status || 'received').toUpperCase()}
                                    </span>
                                </div>

                                <div className="success-detail-box">
                                    <span className="detail-label">Vehicle</span>
                                    <span className="detail-value">{displayYear} {displayMake} {displayModel}</span>
                                    <span className="detail-sub font-mono">
                                        {displayVehicleId ? `${displayVehicleId} • ` : ''}VIN: {displayVin}
                                    </span>
                                </div>

                                <div className="success-detail-box">
                                    <span className="detail-label">Owner</span>
                                    <span className="detail-value">{displayOwnerName}</span>
                                    <span className="detail-sub font-mono">
                                        {displayOwnerId ? `${displayOwnerId} • ` : ''}{displayOwnerPhone}
                                    </span>
                                </div>

                                {intakeSuccessData.initial_observations && (
                                    <div className="success-detail-box grid-full">
                                        <span className="detail-label">Notes</span>
                                        <span className="detail-value is-note">
                                            {intakeSuccessData.initial_observations}
                                        </span>
                                    </div>
                                )}
                            </div>

                            <div className="success-modal-actions">
                                <button type="button" className="secondary-btn" onClick={handleResetForm}>
                                    Check in another vehicle
                                </button>
                                <button
                                    type="button"
                                    className="primary-btn"
                                    onClick={() => {
                                        setIntakeSuccessData(null);
                                        navigate('/');
                                    }}
                                >
                                    <span className="material-symbols-outlined">dashboard</span>
                                    <span>Go to dashboard</span>
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}
        </div>
    );
}