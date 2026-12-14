import React, { useCallback, useEffect, useState } from 'react';
import Sidebar from './Sidebar';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../config/api';
import { PortalAddressPanel } from './PortalSlugField';
import './css/CompanySettings.css';

const emptyCompany = { display_name: '', legal_name: '', country_code: '', support_email: '', support_phone: '', website: '', tax_identifier: '', vat_number: '', cr_number: '', brand_color: '#129167' };

export default function CompanySettings() {
    const { user } = useAuth();
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [garages, setGarages] = useState([]);
    const [companyId, setCompanyId] = useState('');
    const [company, setCompany] = useState(emptyCompany);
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
            // The picker lists companies; a company's garages are managed in My garages.
            const rows = data.portfolio?.companies || [];
            setGarages(rows);
            setCompanyId((current) => rows.some((garage) => String(garage.company_id) === String(current)) ? current : String(rows[0]?.company_id || ''));
        } catch (e) { setError(e.message); } finally { setLoading(false); }
    }, []);

    const loadProfile = useCallback(async (id) => {
        if (!id) { setCompany(emptyCompany); return; }
        setCompany(emptyCompany);
        setLogoPreview('');
        setLoading(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE_URL}/portfolio/garages/${id}/profile`);
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not load this garage profile.');
            setCompany({ ...emptyCompany, ...data.company });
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
                <section className="company-settings-intro"><div><span className="company-settings-eyebrow">Your company</span><h2>One name, logo and sign-in address for every garage.</h2><p>Everything here is shared by all of your garages. Add garages and their administrators in My garages.</p></div><div className="company-settings-intro-icon"></div></section>
                {message && <div className="company-settings-notice" role="status">{message}</div>}
                {error && <div className="company-settings-alert" role="alert">{error}</div>}
                {garages.length > 1 && <section className="company-settings-picker"><label htmlFor="company-settings-garage">Garage to configure</label><select id="company-settings-garage" value={companyId} disabled={loading || garages.length === 0} onChange={(event) => { setCompanyId(event.target.value); setMessage(''); setError(''); }}><option value="">{loading ? 'Loading garages…' : 'Choose a garage'}</option>{garages.map((garage) => <option key={garage.company_id} value={garage.company_id}>{garage.display_name} · Company #{garage.company_id}</option>)}</select><small>Changes on this page apply to the selected company.</small></section>}
                {!loading && !selectedGarage && <div className="company-settings-empty">No company found for this account.</div>}
                {loading && selectedGarage && <div className="company-settings-empty">Loading settings for {selectedGarage.display_name}…</div>}
                {selectedGarage && !loading && <>
                    {(!company.vat_number || !company.cr_number) && <div className="company-settings-alert" role="status">Add your company's VAT and CR numbers below. They are printed on every invoice your garages issue.</div>}
                    <form className="company-settings-card company-settings-profile" onSubmit={save}>
                        <div className="company-settings-card-heading"><div><span>Company profile</span><h2>Business identity</h2><p>These details appear in every garage's workspace and on customer documents.</p></div><span className="company-settings-status">{company.status}</span></div>
                        <div className="company-settings-form-grid">
                            {field('display_name','Brand / trading name','text','Your garage name')}{field('legal_name','Legal company name','text','Registered legal name')}{field('country_code','Country code','text','PK')}{field('support_email','Support email','email','help@yourgarage.com')}{field('support_phone','Business phone','tel','Phone number')}{field('website','Website','url','https://')}{field('vat_number','VAT number','text','Printed on every invoice')}{field('cr_number','CR number (company registration)','text','Printed on every invoice')}
                            <label className="company-settings-field"><span>Brand color</span><div className="company-settings-color"><input type="color" value={company.brand_color || '#129167'} onChange={(event) => setCompany((current) => ({ ...current, brand_color: event.target.value }))} /><code>{company.brand_color || '#129167'}</code></div></label>
                        </div>
                        <div className="company-settings-actions"><span>Applies to all of your garages.</span><button type="submit" disabled={saving || loading}>{saving ? 'Saving…' : 'Save company profile'}</button></div>
                    </form>

                    <section className="company-settings-card company-settings-portal">
                        <div className="company-settings-card-heading"><div><span>Company portal</span><h2>Sign-in address</h2><p>Every garage's administrator and staff, and all of your customers, sign in at this one address.</p></div></div>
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
                        <div className="company-settings-card-heading"><div><span>Branding</span><h2>Company logo</h2><p>Upload a PNG, JPEG, or WebP image smaller than 2 MB.</p></div></div>
                        <div className="company-settings-logo-row"><div className="company-settings-logo-preview">{logoPreview ? <img src={logoPreview} alt={`${company.display_name} logo`} /> : <span>Logo</span>}</div><label className="company-settings-upload">{logoLoading ? 'Uploading…' : 'Choose logo'}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={logoLoading} onChange={uploadLogo} /></label><small>One logo for your whole company. It shows in every garage you own, including ones you add later.</small></div>
                    </section>

                </>}
            </main>
        </div>
    </div>;
}
