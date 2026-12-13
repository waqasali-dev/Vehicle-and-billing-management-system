import React, { useCallback, useEffect, useState } from 'react';
import Sidebar from './Sidebar';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../config/api';
import { PortalAddressPanel } from './PortalSlugField';
import './css/CompanySettings.css';

const emptyCompany = { display_name: '', legal_name: '', country_code: '', support_email: '', support_phone: '', website: '', tax_identifier: '', brand_color: '#129167' };
const emptyLocation = { location_name: '', address: '', phone: '', timezone: 'Asia/Karachi', booking_email: '' };

export default function CompanySettings() {
    const { user } = useAuth();
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [garages, setGarages] = useState([]);
    const [companyId, setCompanyId] = useState('');
    const [company, setCompany] = useState(emptyCompany);
    const [locations, setLocations] = useState([]);
    const [newLocation, setNewLocation] = useState(emptyLocation);
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [logoLoading, setLogoLoading] = useState(false);
    const [logoPreview, setLogoPreview] = useState('');

    const loadPortfolio = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE_URL}/portfolio/garages`);
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not load your garage portfolio.');
            const rows = data.portfolio?.garages || [];
            setGarages(rows);
            setCompanyId((current) => rows.some((garage) => String(garage.company_id) === String(current)) ? current : String(rows[0]?.company_id || ''));
        } catch (e) { setError(e.message); } finally { setLoading(false); }
    }, []);

    const loadProfile = useCallback(async (id) => {
        if (!id) { setCompany(emptyCompany); setLocations([]); return; }
        setCompany(emptyCompany);
        setLocations([]);
        setLogoPreview('');
        setLoading(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE_URL}/portfolio/garages/${id}/profile`);
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not load this garage profile.');
            setCompany({ ...emptyCompany, ...data.company });
            setLocations(data.locations || []);
        } catch (e) { setError(e.message); } finally { setLoading(false); }
    }, []);

    useEffect(() => { loadPortfolio(); }, [loadPortfolio]);
    useEffect(() => { loadProfile(companyId); }, [companyId, loadProfile]);
    useEffect(() => {
        let objectUrl = '';
        let cancelled = false;
        if (company.logo_path && companyId) fetch(`${API_BASE_URL}/portfolio/garages/${companyId}/logo`).then((response) => response.ok ? response.blob() : null).then((blob) => {
            if (blob && !cancelled) { objectUrl = URL.createObjectURL(blob); setLogoPreview(objectUrl); }
        }).catch(() => {});
        else setLogoPreview('');
        return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }, [company.logo_path, companyId]);

    const save = async (event) => {
        event.preventDefault(); setMessage(''); setError(''); setSaving(true);
        try {
            const response = await fetch(`${API_BASE_URL}/portfolio/garages/${companyId}/profile`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(company) });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Company profile could not be saved.');
            setCompany((current) => ({ ...current, ...data.company }));
            setGarages((current) => current.map((garage) => String(garage.company_id) === String(companyId) ? { ...garage, display_name: data.company.display_name } : garage));
            setMessage('Company profile saved for this garage.');
        } catch (e) { setError(e.message); } finally { setSaving(false); }
    };

    const addLocation = async (event) => {
        event.preventDefault(); setMessage(''); setError(''); setSaving(true);
        try {
            const response = await fetch(`${API_BASE_URL}/portfolio/garages/${companyId}/locations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(newLocation) });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Workshop location could not be added.');
            setLocations((current) => [...current, data.location]);
            setNewLocation(emptyLocation);
            setMessage('Workshop location added to this garage.');
        } catch (e) { setError(e.message); } finally { setSaving(false); }
    };

    const uploadLogo = async (event) => {
        const file = event.target.files?.[0]; if (!file) return;
        setError(''); setMessage(''); setLogoLoading(true);
        try {
            if (file.size > 2 * 1024 * 1024) throw new Error('Choose an image smaller than 2 MB.');
            const image_data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
            const response = await fetch(`${API_BASE_URL}/portfolio/garages/${companyId}/logo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image_data }) });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Garage logo could not be uploaded.');
            setCompany((current) => ({ ...current, logo_path: data.logo_path }));
            setMessage(data.applied_to?.length > 1 ? `Logo updated for all ${data.applied_to.length} garages.` : 'Logo updated.');
        } catch (e) { setError(e.message); } finally { setLogoLoading(false); event.target.value = ''; }
    };

    const field = (name, label, type = 'text', placeholder = '') => <label className="company-settings-field" key={name}><span>{label}</span><input type={type} value={company[name] || ''} placeholder={placeholder} onChange={(event) => setCompany((current) => ({ ...current, [name]: event.target.value }))} /></label>;
    const selectedGarage = garages.find((garage) => String(garage.company_id) === String(companyId));

    return <div className="company-settings-layout">
        <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        <div className="company-settings-main">
            <header className="company-settings-header">
                <button type="button" className="company-settings-menu" aria-label="Open navigation" onClick={() => setSidebarOpen(true)}>☰</button>
                <div><span>Portfolio</span><h1>Company profile</h1></div>
                <span className="company-settings-owner">{user?.email || user?.phone}</span>
            </header>
            <main className="company-settings-content">
                <section className="company-settings-intro"><div><span className="company-settings-eyebrow">Brand & workshop control</span><h2>Make each garage feel like its own business.</h2><p>Choose one of your garages to manage its public company details, brand, logo, and workshop locations.</p></div><div className="company-settings-intro-icon"></div></section>
                {message && <div className="company-settings-notice" role="status">{message}</div>}
                {error && <div className="company-settings-alert" role="alert">{error}</div>}
                <section className="company-settings-picker"><label htmlFor="company-settings-garage">Garage to configure</label><select id="company-settings-garage" value={companyId} disabled={loading || garages.length === 0} onChange={(event) => { setCompanyId(event.target.value); setMessage(''); setError(''); }}><option value="">{loading ? 'Loading garages…' : 'Choose a garage'}</option>{garages.map((garage) => <option key={garage.company_id} value={garage.company_id}>{garage.display_name} · Garage #{garage.company_id}</option>)}</select><small>Changes on this page apply only to the selected garage.</small></section>
                {!loading && !selectedGarage && <div className="company-settings-empty">No garage is available in your portfolio yet. Create a garage first, then return here to set its company profile.</div>}
                {loading && selectedGarage && <div className="company-settings-empty">Loading settings for {selectedGarage.display_name}…</div>}
                {selectedGarage && !loading && <>
                    <form className="company-settings-card company-settings-profile" onSubmit={save}>
                        <div className="company-settings-card-heading"><div><span>Company profile · #{companyId}</span><h2>Business identity</h2><p>These details appear on your garage workspace and customer-facing documents.</p></div><span className="company-settings-status">{company.status}</span></div>
                        <div className="company-settings-form-grid">
                            {field('display_name','Brand / trading name','text','Your garage name')}{field('legal_name','Legal company name','text','Registered legal name')}{field('country_code','Country code','text','PK')}{field('support_email','Support email','email','help@yourgarage.com')}{field('support_phone','Business phone','tel','Phone number')}{field('website','Website','url','https://')}{field('tax_identifier','Tax / registration ID','text','Optional registration number')}
                            <label className="company-settings-field"><span>Brand color</span><div className="company-settings-color"><input type="color" value={company.brand_color || '#129167'} onChange={(event) => setCompany((current) => ({ ...current, brand_color: event.target.value }))} /><code>{company.brand_color || '#129167'}</code></div></label>
                        </div>
                        <div className="company-settings-actions"><span>Changes apply only to Garage #{companyId}.</span><button type="submit" disabled={saving || loading}>{saving ? 'Saving…' : 'Save company profile'}</button></div>
                    </form>

                    <section className="company-settings-card company-settings-portal">
                        <div className="company-settings-card-heading"><div><span>Garage portal</span><h2>Sign-in address</h2><p>Staff, administrators and customers of this garage sign in at its own address, showing its name and logo.</p></div></div>
                        <div className="company-settings-portal-body">
                            {loading ? <small>Loading…</small> : <PortalAddressPanel
                                key={companyId}
                                slug={company.portal_slug || null}
                                saveUrl={`${API_BASE_URL}/portfolio/garages/${companyId}/portal-slug`}
                                companyName={company.display_name}
                                onSaved={(slug) => { setCompany((current) => ({ ...current, portal_slug: slug })); setGarages((current) => current.map((garage) => String(garage.company_id) === String(companyId) ? { ...garage, portal_slug: slug } : garage)); setMessage('Portal address set.'); }}
                            />}
                        </div>
                    </section>
                    <section className="company-settings-card company-settings-logo">
                        <div className="company-settings-card-heading"><div><span>Garage branding</span><h2>Company logo</h2><p>Upload a PNG, JPEG, or WebP image smaller than 2 MB.</p></div></div>
                        <div className="company-settings-logo-row"><div className="company-settings-logo-preview">{logoPreview ? <img src={logoPreview} alt={`${company.display_name} logo`} /> : <span>Logo</span>}</div><label className="company-settings-upload">{logoLoading ? 'Uploading…' : 'Choose logo'}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={logoLoading} onChange={uploadLogo} /></label><small>One logo for your whole company. It shows in every garage you own, including ones you add later.</small></div>
                    </section>

                    <section className="company-settings-locations"><div className="company-settings-section-heading"><div><span>Workshop network</span><h2>Locations</h2><p>{locations.length} workshop {locations.length === 1 ? 'location' : 'locations'} assigned to this garage.</p></div></div>
                        {locations.length ? <div className="company-settings-location-grid">{locations.map((location, index) => <article className="company-settings-location" key={location.location_id}><div className="company-settings-location-icon">{String(index + 1).padStart(2,'0')}</div><div><span>Location #{location.location_id}</span><h3>{location.location_name}</h3><p>{location.address || 'Address not set'} · {location.timezone || 'Time zone not set'}</p>{location.phone && <small>{location.phone}</small>}</div><b>{location.status}</b></article>)}</div> : <div className="company-settings-empty">No workshop locations have been added.</div>}
                    </section>

                    <form className="company-settings-card company-settings-add-location" onSubmit={addLocation}>
                        <div className="company-settings-card-heading"><div><span>Expand this garage</span><h2>Add another workshop</h2><p>Every workshop gets its own local settings and location details.</p></div></div>
                        <div className="company-settings-form-grid">{Object.entries({ location_name: 'Location name', address: 'Address', phone: 'Phone', timezone: 'Time zone', booking_email: 'Booking email' }).map(([name,label]) => <label className="company-settings-field" key={name}><span>{label}</span><input type={name === 'booking_email' ? 'email' : 'text'} value={newLocation[name]} placeholder={name === 'location_name' ? 'e.g. North Workshop' : ''} onChange={(event) => setNewLocation((current) => ({ ...current, [name]: event.target.value }))} required={name === 'location_name'} /></label>)}</div>
                        <div className="company-settings-actions"><span>Added locations will belong to Garage #{companyId}.</span><button type="submit" disabled={saving}>{saving ? 'Adding…' : 'Add workshop location'}</button></div>
                    </form>
                </>}
            </main>
        </div>
    </div>;
}
