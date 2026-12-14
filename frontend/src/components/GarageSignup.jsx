import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { API_BASE_URL } from '../config/api';
import './css/GarageSignup.css';
import { PortalSlugField, suggestPortalSlug } from './PortalSlugField';
import { portalHost, portalUrl } from '../config/portal';

const initialForm = {
    owner_name: '', owner_phone: '', email: '', password: '', company_name: '', vat_number: '', cr_number: '', country_code: '',
    location_name: '', address: '', phone: '', timezone: 'Asia/Karachi',
    currency_code: 'PKR', currency_symbol: 'Rs', tax_percentage: 5, terms_accepted: false, portal_slug: '',
};

function Field({ label, name, form, change, type = 'text', required = false, ...props }) {
    return <label className="garage-signup-field" htmlFor={`garage-${name}`}>
        <span>{label}{required && <i aria-hidden="true">*</i>}</span>
        <input id={`garage-${name}`} name={name} value={form[name]} onChange={change} type={type} required={required} {...props} />
    </label>;
}

export default function GarageSignup() {
    const [form, setForm] = useState(initialForm);
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');
    const [created, setCreated] = useState(null);
    const [loading, setLoading] = useState(false);
    const [slugTouched, setSlugTouched] = useState(false);
    const [slugStatus, setSlugStatus] = useState('idle');
    const change = (event) => {
        const { name, type, checked, value } = event.target;
        setForm((previous) => {
            const next = { ...previous, [name]: type === 'checkbox' ? checked : value };
            // Until the owner edits it, the portal address follows the company name.
            if (name === 'company_name' && !slugTouched) next.portal_slug = suggestPortalSlug(value);
            return next;
        });
    };

    const submit = async (event) => {
        event.preventDefault(); setError(''); setMessage('');
        if (slugStatus === 'unavailable') { setError('Choose a different portal address.'); return; }
        setLoading(true);
        try {
            const response = await fetch(`${API_BASE_URL}/companies/signup`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || 'Could not create the garage account.');
            setCreated(result);
            setMessage('Your garage workspace is ready. Sign in to start setting it up.');
        } catch (e) { setError(e.message); } finally { setLoading(false); }
    };

    return <main className="garage-signup-page">
        <header className="garage-signup-topbar">
            <Link className="garage-signup-brand" to="/login" aria-label="Garage Management home">
                <span className="garage-signup-brand-icon">G</span>
                <span>Garage<span className="garage-signup-brand-light">OS</span></span>
            </Link>
            <div className="garage-signup-top-login">Already have an account? <Link to="/login">Sign in <span aria-hidden="true">→</span></Link></div>
        </header>

        <div className="garage-signup-layout">
            <aside className="garage-signup-intro">
                <div className="garage-signup-eyebrow"><span /> For independent garages</div>
                <h1>Run the whole<br /><em>workshop</em> from one place.</h1>
                <p className="garage-signup-lead">One clear place to manage jobs, customers, staff, stock, and service history.</p>
                <div className="garage-signup-benefits">
                    <div><b>01</b><span><strong>Set up your company</strong><small>Add your garage name and owner details.</small></span></div>
                    <div><b>02</b><span><strong>Add your first workshop</strong><small>Start with one location and grow later.</small></span></div>
                    <div><b>03</b><span><strong>Make it yours</strong><small>Choose your currency, tax, and working defaults.</small></span></div>
                </div>
                <div className="garage-signup-note"><span aria-hidden="true"></span> You can change these settings any time.</div>
            </aside>

            <section className="garage-signup-card" aria-labelledby="garage-signup-title">
                {!created ? <>
                    <div className="garage-signup-card-head">
                        <div className="garage-signup-step">New garage account</div>
                        <h2 id="garage-signup-title">Create your workspace</h2>
                        <p>Tell us a little about your business. You can fill in the rest after you sign in.</p>
                    </div>
                    {error && <div className="garage-signup-alert" role="alert">{error}</div>}
                    <form onSubmit={submit} className="garage-signup-form">
                        <fieldset>
                            <legend><span>01</span> Company owner</legend>
                            <div className="garage-signup-fields">
                                <Field label="Your full name" name="owner_name" form={form} change={change} required autoComplete="name" placeholder="e.g. Waqas Ali" />
                                <Field label="Mobile number" name="owner_phone" form={form} change={change} type="tel" inputMode="tel" required autoComplete="tel" placeholder="0300 1234567" />
                                <Field label="Email address" name="email" form={form} change={change} type="email" required autoComplete="email" placeholder="you@yourgarage.com" />
                                <Field label="Password" name="password" form={form} change={change} type="password" required minLength={10} autoComplete="new-password" placeholder="At least 10 characters" />
                                <Field label="Company name" name="company_name" form={form} change={change} required autoComplete="organization" placeholder="e.g. Kashif's Workshop" />
                                <Field label="VAT number" name="vat_number" form={form} change={change} required maxLength={40} autoComplete="off" placeholder="Printed on your invoices" />
                                <Field label="CR number (company registration)" name="cr_number" form={form} change={change} required maxLength={40} autoComplete="off" placeholder="e.g. 1470856" />
                                <div className="garage-signup-wide">
                                    <PortalSlugField id="garage-portal_slug" value={form.portal_slug} onChange={(value) => { setSlugTouched(true); setForm((previous) => ({ ...previous, portal_slug: value })); }} onStatus={setSlugStatus} />
                                </div>
                            </div>
                        </fieldset>
                        <fieldset>
                            <legend><span>02</span> First workshop</legend>
                            <div className="garage-signup-fields">
                                <Field label="Workshop name" name="location_name" form={form} change={change} placeholder="e.g. Main Workshop" />
                                <Field label="Business phone" name="phone" form={form} change={change} type="tel" autoComplete="tel" placeholder="Phone number" />
                                <Field label="Workshop address" name="address" form={form} change={change} placeholder="Street, city" />
                                <Field label="Country code" name="country_code" form={form} change={change} maxLength={2} placeholder="PK" />
                            </div>
                        </fieldset>
                        <fieldset>
                            <legend><span>03</span> Local preferences</legend>
                            <div className="garage-signup-fields garage-signup-fields-three">
                                <Field label="Time zone" name="timezone" form={form} change={change} placeholder="Asia/Karachi" />
                                <Field label="Currency code" name="currency_code" form={form} change={change} placeholder="PKR" />
                                <Field label="Currency symbol" name="currency_symbol" form={form} change={change} placeholder="Rs" />
                                <Field label="Tax rate (%)" name="tax_percentage" form={form} change={change} type="number" min="0" max="100" step="0.01" />
                            </div>
                        </fieldset>
                        <label className="garage-signup-terms"><input type="checkbox" name="terms_accepted" checked={form.terms_accepted} onChange={change} required /><span>I accept the service terms.</span></label>
                        <button className="garage-signup-submit" disabled={loading} type="submit">{loading ? 'Creating your workspace…' : 'Create garage account'} <span aria-hidden="true">→</span></button>
                        <p className="garage-signup-privacy">Your details stay in your garage workspace.</p>
                    </form>
                </> : <div className="garage-signup-success" role="status">
                    <div className="garage-signup-success-icon"><span className="material-symbols-outlined">check</span></div>
                    <div className="garage-signup-step">Workspace created</div>
                    <h2 id="garage-signup-title">Welcome to {form.company_name}.</h2>
                    <p>{message}</p>
                    <div className="garage-signup-success-details">
                        <span>Garage account <strong>#{created.company_id}</strong></span>
                        <span>Sign in with <strong>{created.login_phone || form.owner_phone}</strong></span>
                        {created.portal_slug && <span>Your portal <strong>{portalHost(created.portal_slug)}</strong></span>}
                    </div>
                    {created.portal_slug
                        ? <a className="garage-signup-submit garage-signup-signin" href={`${portalUrl(created.portal_slug)}/login`}>Go to your garage portal <span aria-hidden="true">→</span></a>
                        : <Link className="garage-signup-submit garage-signup-signin" to="/login">Continue to sign in <span aria-hidden="true">→</span></Link>}
                    <button className="garage-signup-create-another" onClick={() => { setCreated(null); setMessage(''); setForm(initialForm); setSlugTouched(false); }}>Create another garage</button>
                </div>}
            </section>
        </div>
        <footer className="garage-signup-footer"><span>GarageOS</span><span>Built for the people who keep cars moving</span></footer>
    </main>;
}
