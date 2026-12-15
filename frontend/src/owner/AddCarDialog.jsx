import React, { useEffect, useRef, useState } from 'react';
import CloseIcon from '@mui/icons-material/Close';
import { API_BASE_URL } from '../config/api';
import { VEHICLE_TYPES } from '../utils/vehicleVisuals';

const blank = { vin: '', make: '', model: '', year: '', license_plate: '', vehicle_type: 'Sedan' };

// A customer adds their own car with the same details the garage asks for at
// intake. The car is linked to the customer's account, so the garage finds the
// customer automatically when it types the car's VIN.
export default function AddCarDialog({ onClose, onAdded }) {
    const [form, setForm] = useState(blank);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState({ message: '', field: '' });
    const vinRef = useRef(null);

    useEffect(() => {
        vinRef.current?.focus();
        const onKey = (event) => { if (event.key === 'Escape' && !saving) onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose, saving]);

    const change = (event) => {
        const { name, value } = event.target;
        setForm((current) => ({ ...current, [name]: name === 'vin' || name === 'license_plate' ? value.toUpperCase() : value }));
        if (error.field === name) setError({ message: '', field: '' });
    };

    const submit = async (event) => {
        event.preventDefault();
        setSaving(true);
        setError({ message: '', field: '' });
        try {
            const res = await fetch(`${API_BASE_URL}/owner/vehicles`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...form, year: Number(form.year) }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) { setError({ message: json.error || 'The car could not be added.', field: json.field || '' }); return; }
            onAdded(json.data, json.message);
        } catch (e) {
            setError({ message: e.message, field: '' });
        } finally {
            setSaving(false);
        }
    };

    const thisYear = new Date().getFullYear();
    const invalid = (name) => (error.field === name ? { 'aria-invalid': true } : {});

    return (
        <div className="customer-modal-overlay add-car-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
            <div className="customer-modal-box add-car-box" role="dialog" aria-modal="true" aria-labelledby="add-car-title">
                <div className="customer-modal-header">
                    <div>
                        <h3 id="add-car-title"><span className="material-symbols-outlined" aria-hidden="true">directions_car</span><span>Add a car</span></h3>
                        <p>Enter it once and the garage will recognise it, and you, from the VIN.</p>
                    </div>
                    <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close" disabled={saving}><CloseIcon /></button>
                </div>
                <form onSubmit={submit} className="customer-modal-form add-car-form">
                    {error.message && <p className="add-car-error" role="alert">{error.message}</p>}
                    <div className="customer-form-group add-car-wide">
                        <label htmlFor="add-car-vin">VIN (chassis number) *</label>
                        <input id="add-car-vin" ref={vinRef} name="vin" value={form.vin} onChange={change} required minLength={5} maxLength={17} autoComplete="off" spellCheck={false} placeholder="e.g. JTDBR32E720123456" {...invalid('vin')} />
                        <small>Printed on the registration card, and inside the windscreen on the driver's side.</small>
                    </div>
                    <div className="customer-form-group">
                        <label htmlFor="add-car-make">Make *</label>
                        <input id="add-car-make" name="make" value={form.make} onChange={change} required maxLength={60} placeholder="Toyota" {...invalid('make')} />
                    </div>
                    <div className="customer-form-group">
                        <label htmlFor="add-car-model">Model *</label>
                        <input id="add-car-model" name="model" value={form.model} onChange={change} required maxLength={60} placeholder="Corolla" {...invalid('model')} />
                    </div>
                    <div className="customer-form-group">
                        <label htmlFor="add-car-year">Year *</label>
                        <input id="add-car-year" name="year" type="number" inputMode="numeric" min="1900" max={thisYear + 1} value={form.year} onChange={change} required placeholder={String(thisYear - 3)} {...invalid('year')} />
                    </div>
                    <div className="customer-form-group">
                        <label htmlFor="add-car-plate">Number plate *</label>
                        <input id="add-car-plate" name="license_plate" value={form.license_plate} onChange={change} required maxLength={20} autoComplete="off" placeholder="ABC-123" {...invalid('license_plate')} />
                    </div>
                    <div className="customer-form-group add-car-wide">
                        <label htmlFor="add-car-type">Body type</label>
                        <select id="add-car-type" name="vehicle_type" value={form.vehicle_type} onChange={change}>
                            {VEHICLE_TYPES.map((type) => <option key={type.id} value={type.id}>{type.label}</option>)}
                        </select>
                    </div>
                    <div className="customer-modal-footer add-car-wide">
                        <button type="button" className="btn-modal-cancel" onClick={onClose} disabled={saving}>Cancel</button>
                        <button type="submit" className="btn-book-appointment-header" disabled={saving}>{saving ? 'Adding…' : 'Add car'}</button>
                    </div>
                </form>
            </div>
        </div>
    );
}
