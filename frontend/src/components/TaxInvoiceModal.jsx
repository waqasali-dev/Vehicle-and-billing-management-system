import React, { useState, useEffect, useRef } from 'react';
import PrintIcon from '@mui/icons-material/Print';
import CloseIcon from '@mui/icons-material/Close';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckIcon from '@mui/icons-material/Check';
import SaveIcon from '@mui/icons-material/Save';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import { API_BASE_URL } from '../config/api';
import VehicleVisual from './VehicleVisual';
import { PAYMENT_METHODS, localToday, methodLabel } from './PaymentDialog';
import './css/TaxInvoiceModal.css';

export default function TaxInvoiceModal({ invoice, onClose, onInvoiceUpdated }) {
    const { isAdmin } = useAuth();
    const { currency, taxPercentage: defaultTaxRate, workshopName } = useCurrency();
    const [copied, setCopied] = useState(false);

    // Initial tax rate resolution from invoice or global settings (default 5%)
    const getInitialTax = () => {
        if (invoice?.tax_percentage !== undefined && invoice?.tax_percentage !== null) {
            return String(parseFloat(invoice.tax_percentage));
        }
        return String(defaultTaxRate !== undefined ? defaultTaxRate : 5);
    };

    const [taxPercentage, setTaxPercentage] = useState(getInitialTax);
    const [savedTaxPercentage, setSavedTaxPercentage] = useState(() => parseFloat(getInitialTax()) || 0);
    const [isSavingTax, setIsSavingTax] = useState(false);
    const [saveSuccessMsg, setSaveSuccessMsg] = useState('');
    const [saveErrorMsg, setSaveErrorMsg] = useState('');

    // Customer VAT State
    const [customerVat, setCustomerVat] = useState(invoice?.customer_vat || '');
    const [isEditingVat, setIsEditingVat] = useState(false);
    const [vatInput, setVatInput] = useState(invoice?.customer_vat || '');
    const [isSavingVat, setIsSavingVat] = useState(false);
    const [vatSuccessMsg, setVatSuccessMsg] = useState('');
    const [vatErrorMsg, setVatErrorMsg] = useState('');
    const prevInvoiceKeyRef = useRef(null);

    // Discount and invoice date
    const [details, setDetails] = useState({ discount: '', date: '', remarks: '' });
    const [detailsState, setDetailsState] = useState({});

    // Keep state in sync with invoice prop, clearing feedback toasts only when switching invoices
    useEffect(() => {
        if (invoice) {
            const invoiceKey = `${invoice.invoice_id || ''}::${invoice.work_order_id || ''}`;
            const isDifferentInvoice = prevInvoiceKeyRef.current !== invoiceKey;
            prevInvoiceKeyRef.current = invoiceKey;

            const tax = invoice.tax_percentage !== undefined && invoice.tax_percentage !== null
                ? parseFloat(invoice.tax_percentage)
                : (defaultTaxRate !== undefined ? defaultTaxRate : 5);
            setTaxPercentage(String(tax));
            setSavedTaxPercentage(tax);
            setCustomerVat(invoice.customer_vat || '');
            setVatInput(invoice.customer_vat || '');
            setDetails({ discount: Number(invoice.discount_amount) ? String(Number(invoice.discount_amount)) : '', date: String(invoice.date_issued || '').slice(0, 10), remarks: invoice.remarks || '' });
            if (isDifferentInvoice) setDetailsState({});
            if (isDifferentInvoice) {
                setSaveSuccessMsg('');
                setSaveErrorMsg('');
                setVatSuccessMsg('');
                setVatErrorMsg('');
                setIsEditingVat(false);
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [invoice?.invoice_id, invoice?.work_order_id, invoice?.tax_percentage, invoice?.customer_vat, invoice?.discount_amount, invoice?.date_issued, defaultTaxRate]);

    if (!invoice) return null;

    const handlePrint = () => {
        window.print();
    };

    // Customer & Vehicle data resolution
    const ownerName = invoice.owner_name || invoice.full_name || 'Valued Customer';
    // Issuer: the company's name and numbers, and the garage that did the work.
    const issuerCompany = invoice.issuer_company || workshopName || 'Garage';
    const issuerGarage = invoice.issuer_garage && invoice.issuer_garage !== issuerCompany ? invoice.issuer_garage : '';
    const issuerPhone = invoice.issuer_phone || '';
    const issuerAddress = invoice.issuer_address || '';
    const issuerVat = invoice.issuer_vat_number || '';
    const issuerCr = invoice.issuer_cr_number || '';
    const ownerPhone = invoice.owner_phone || invoice.phone_number || '--';
    const vehiclePlate = invoice.license_plate || '--';
    const vehicleModel = `${invoice.year || ''} ${invoice.make || ''} ${invoice.model || ''}`.trim() || 'Vehicle';
    const vehicleVin = invoice.vin ? `${invoice.vin}` : '196320 Kms';
    const invoiceId = invoice.invoice_id || `INV-${invoice.work_order_id || '82-4756'}`;
    // Format date as DD-MM-YY safely from YYYY-MM-DD, ISO string, or Date
    let formattedDate = '--';
    const rawDateStr = invoice.date_issued
        ? (typeof invoice.date_issued === 'string' ? invoice.date_issued : new Date(invoice.date_issued).toISOString())
        : new Date().toISOString();
    const dateOnly = rawDateStr.split('T')[0].trim();
    const dateParts = dateOnly.split('-');
    if (dateParts.length === 3 && dateParts[0].length === 4) {
        formattedDate = `${dateParts[2].padStart(2, '0')}-${dateParts[1].padStart(2, '0')}-${dateParts[0].slice(-2)}`;
    } else {
        const d = new Date(rawDateStr);
        if (!isNaN(d.getTime())) {
            const day = String(d.getDate()).padStart(2, '0');
            const month = String(d.getMonth() + 1).padStart(2, '0');
            const year = String(d.getFullYear()).slice(-2);
            formattedDate = `${day}-${month}-${year}`;
        } else {
            formattedDate = dateOnly || '--';
        }
    }

    // Items list resolution
    const rawItems = invoice.items || [];
    const fallbackAmount = parseFloat(invoice.subtotal ?? invoice.total_cost ?? invoice.total_amount ?? 0);
    const resolvedFallbackAmount = Number.isFinite(fallbackAmount) ? fallbackAmount : 0;
    const items = rawItems.length > 0 ? rawItems : [
        {
            item_id: 1,
            description: invoice.initial_observations || 'Comprehensive Vehicle Repair & Diagnostic Service',
            quantity_or_hours: 1,
            unit_price: resolvedFallbackAmount,
            total_price: resolvedFallbackAmount,
        }
    ];

    // Calculate line items breakdown with customizable VAT rate (Default 5%)
    // Base unit price is exclusive of tax; Tax is generated ON TOP of the base price.
    const currDecimals = currency?.decimals !== undefined ? currency.decimals : 2;
    const currSymbol = currency?.symbol || currency?.code || '$';
    const currentTaxRate = (parseFloat(taxPercentage) || 0) / 100;
    // A discount comes off before VAT, so every line carries a little less VAT.
    const discount = Number(invoice.discount_amount) || 0;
    const credit = Number(invoice.referral_credit_amount) || 0;
    const linesSum = items.reduce((s, i) => s + (Number(i.total_price) || (Number(i.quantity_or_hours) || 1) * (Number(i.unit_price) || 0)), 0);
    const vatShare = linesSum > 0 ? Math.max(0, 1 - discount / linesSum) : 1;
    let totalExclVatSum = 0;
    let totalVatSum = 0;
    let totalInclVatSum = 0;
    let totalQtySum = 0;

    const tableRows = items.map((item, index) => {
        const qty = parseFloat(item.quantity_or_hours || 1);
        const unitPriceBase = parseFloat(
            item.unit_price !== undefined && item.unit_price !== null
                ? item.unit_price
                : (item.total_price ? item.total_price / qty : 0)
        );

        const lineBase = qty * unitPriceBase;
        const lineVat = lineBase * vatShare * currentTaxRate;
        const lineTotal = lineBase + lineVat;

        totalQtySum += qty;
        totalExclVatSum += lineBase;
        totalVatSum += lineVat;
        totalInclVatSum += lineTotal;

        return {
            index: index + 1,
            description: item.description || item.part_name || 'Vehicle Service',
            qty: qty,
            unitPrice: unitPriceBase.toFixed(currDecimals),
            amountExcl: lineBase.toFixed(currDecimals),
            vat: lineVat.toFixed(currDecimals),
            amountTotal: lineTotal.toFixed(currDecimals),
        };
    });

    // The saved invoice is what the customer owes; only an unsaved VAT rate is worked out here.
    const isSaved = Boolean(invoice.invoice_id) && Number(taxPercentage) === Number(invoice.tax_percentage);
    const vatDue = isSaved ? Number(invoice.tax_amount) : totalVatSum;
    const grandTotal = isSaved ? Number(invoice.total_amount) : Math.max(0, totalInclVatSum - discount - credit);

    const isPaid = invoice.status === 'paid';
    const paidAmount = isPaid ? grandTotal.toFixed(currDecimals) : (0).toFixed(currDecimals);
    const outstandingAmount = isPaid ? (0).toFixed(currDecimals) : grandTotal.toFixed(currDecimals);

    const parsedTaxInput = parseFloat(taxPercentage);
    const hasUnsavedTaxChanges =
        taxPercentage !== '' &&
        Number.isFinite(parsedTaxInput) &&
        parsedTaxInput !== parseFloat(savedTaxPercentage ?? 0);

    const handleSaveTaxRate = async () => {
        const targetId = invoice.invoice_id || invoice.work_order_id;
        if (!targetId) return;

        // Hard Lock: Settled/paid invoices cannot have tax percentage changed
        if (isPaid) {
            setSaveErrorMsg("This invoice is marked as 'Paid'. The tax percentage is locked on settled invoices.");
            setTimeout(() => setSaveErrorMsg(''), 4000);
            return;
        }

        const numTax = parseFloat(taxPercentage);
        if (isNaN(numTax) || numTax < 0 || numTax > 100) {
            setSaveErrorMsg('Tax rate must be between 0% and 100%');
            setTimeout(() => setSaveErrorMsg(''), 4000);
            return;
        }

        setIsSavingTax(true);
        setSaveErrorMsg('');
        setSaveSuccessMsg('');

        try {
            const res = await fetch(`${API_BASE_URL}/invoices/${encodeURIComponent(targetId)}/tax`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tax_percentage: numTax }),
            });
            const json = await res.json();
            if (res.ok && json.success) {
                setSavedTaxPercentage(numTax);
                setSaveSuccessMsg(`Saved! Tax rate set to ${numTax}%`);
                setTimeout(() => setSaveSuccessMsg(''), 4000);

                const updatedInvoice = {
                    ...invoice,
                    ...(json.data || {}),
                    tax_percentage: numTax,
                    tax_amount: json.data?.tax_amount !== undefined ? json.data.tax_amount : totalVatSum.toFixed(currDecimals),
                    total_amount: json.data?.total_amount !== undefined ? json.data.total_amount : grandTotal.toFixed(currDecimals),
                };

                if (onInvoiceUpdated) {
                    onInvoiceUpdated(updatedInvoice);
                }
            } else {
                setSaveErrorMsg(json.error || 'Failed to save tax rate');
                setTimeout(() => setSaveErrorMsg(''), 4000);
            }
        } catch (err) {
            setSaveErrorMsg(`Error: ${err.message}`);
            setTimeout(() => setSaveErrorMsg(''), 4000);
        } finally {
            setIsSavingTax(false);
        }
    };

    // Save or update Customer VAT / TRN
    const handleSaveCustomerVat = async () => {
        const targetId = invoice.invoice_id || invoice.work_order_id;
        if (!targetId) return;

        setIsSavingVat(true);
        setVatErrorMsg('');
        setVatSuccessMsg('');

        try {
            const cleanVat = (vatInput || '').trim();
            const res = await fetch(`${API_BASE_URL}/invoices/${encodeURIComponent(targetId)}/customer-vat`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ customer_vat: cleanVat }),
            });
            const json = await res.json();
            if (res.ok && json.success) {
                setCustomerVat(cleanVat);
                setIsEditingVat(false);
                setVatSuccessMsg(cleanVat ? `Customer VAT saved as ${cleanVat}!` : 'Customer VAT cleared!');
                setTimeout(() => setVatSuccessMsg(''), 4000);

                const updatedInvoice = {
                    ...invoice,
                    customer_vat: cleanVat,
                };

                if (onInvoiceUpdated) {
                    onInvoiceUpdated(updatedInvoice);
                }
            } else {
                setVatErrorMsg(json.error || 'Failed to update customer VAT');
                setTimeout(() => setVatErrorMsg(''), 4000);
            }
        } catch (err) {
            setVatErrorMsg(`Error: ${err.message}`);
            setTimeout(() => setVatErrorMsg(''), 4000);
        } finally {
            setIsSavingVat(false);
        }
    };

    const saveDetails = async (e) => {
        e.preventDefault(); setDetailsState({ saving: true });
        try {
            const res = await fetch(`${API_BASE_URL}/invoices/${encodeURIComponent(invoice.invoice_id)}/details`, {
                method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ discount_amount: details.discount, date_issued: details.date, remarks: details.remarks }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || 'The invoice could not be updated.');
            setDetailsState({ saved: true });
            onInvoiceUpdated?.({ ...invoice, ...json.data });
        } catch (err) { setDetailsState({ error: err.message }); }
    };
    const detailsChanged = Number(details.discount || 0) !== discount || details.date !== String(invoice.date_issued || '').slice(0, 10) || details.remarks.trim() !== (invoice.remarks || '').trim();

    const handleCopySummary = () => {
        const text = `Official Tax Invoice #${invoiceId}
Date: ${formattedDate}
Customer: ${ownerName} (${ownerPhone})${customerVat ? ` | VAT: ${customerVat}` : ''}
Vehicle: ${vehicleModel} [Plate: ${vehiclePlate} | VIN: ${vehicleVin}]
VAT Rate: ${(parseFloat(taxPercentage) || 0)}%
Total Amount: ${currSymbol} ${grandTotal.toFixed(currDecimals)} (${isPaid ? 'PAID IN FULL' : 'PAYMENT DUE: ' + currSymbol + ' ' + outstandingAmount})
${issuerCompany}${issuerGarage ? ` · ${issuerGarage}` : ''}${issuerVat ? ` · VAT ${issuerVat}` : ''}${issuerCr ? ` · CR ${issuerCr}` : ''}`;
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
    };

    return (
        <div className="tax-invoice-modal-overlay" onClick={onClose}>
            <div className="tax-invoice-modal-container" onClick={(e) => e.stopPropagation()}>
                {/* On-Screen Action Toolbar */}
                <div className="tax-invoice-modal-toolbar">
                    {/* Top Row: Title, ID Badge, Actions */}
                    <div className="toolbar-top-row">
                        <div className="toolbar-left-info">
                            <div className="toolbar-main-heading">
                                <span className="material-symbols-outlined toolbar-icon">receipt_long</span>
                                <span className="toolbar-title-text">Official Tax Invoice</span>
                            </div>
                            <div className="toolbar-sub-badges">
                                <span className="invoice-id-pill font-mono">{invoiceId}</span>
                                <span className="currency-pill">{currency?.code || 'USD'} Standard</span>
                            </div>
                        </div>

                        <div className="toolbar-actions">
                            {isAdmin && !isPaid && hasUnsavedTaxChanges && (
                                <button
                                    type="button"
                                    className="btn-save-invoice-top"
                                    onClick={handleSaveTaxRate}
                                    disabled={isSavingTax}
                                    title="Save modified tax rate to database"
                                >
                                    <SaveIcon fontSize="small" />
                                    <span>{isSavingTax ? 'Saving...' : `Save Tax (${taxPercentage}%)`}</span>
                                </button>
                            )}
                            <button
                                type="button"
                                className="btn-copy-invoice"
                                onClick={handleCopySummary}
                                title="Copy invoice summary to clipboard"
                            >
                                {copied ? (
                                    <>
                                        <CheckIcon fontSize="small" style={{ color: 'var(--success)' }} />
                                        <span style={{ color: 'var(--success)', fontWeight: 700 }}>Copied!</span>
                                    </>
                                ) : (
                                    <>
                                        <ContentCopyIcon fontSize="small" />
                                        <span>Copy Summary</span>
                                    </>
                                )}
                            </button>
                            <button type="button" className="btn-print-invoice" onClick={handlePrint}>
                                <PrintIcon fontSize="small" />
                                <span>Print / Save as PDF</span>
                            </button>
                            <button type="button" className="btn-close-modal" onClick={onClose} title="Close Preview">
                                <CloseIcon fontSize="small" />
                            </button>
                        </div>
                    </div>

                    {/* Bottom Strips: Tax Rate Selector & Customer VAT Option (Admin only) */}
                    {isAdmin && (
                        <div className="toolbar-sub-strips">
                            {/* Tax Rate Strip: Locked when Paid, Editable when Pending/Overdue */}
                            {isPaid ? (
                                <div className="toolbar-tax-strip tax-strip-locked">
                                    <div className="tax-strip-label">
                                        <span className="material-symbols-outlined" style={{ fontSize: '18px', color: 'var(--success)' }}>lock</span>
                                        <span>VAT Tax Rate:</span>
                                    </div>
                                    <div className="tax-locked-chip font-mono">
                                        {parseFloat(taxPercentage) || 0}% VAT (LOCKED - SETTLED)
                                    </div>
                                    <span className="tax-locked-hint">
                                        This invoice has been marked as <strong>PAID</strong>. Tax percentage is locked on settled invoices.
                                    </span>
                                </div>
                            ) : (
                                <div className="toolbar-tax-strip">
                                    <div className="tax-strip-label">
                                        <span className="material-symbols-outlined" style={{ fontSize: '17px', color: 'var(--accent)' }}>tune</span>
                                        <span>VAT Tax Rate:</span>
                                    </div>

                                    <div className="tax-strip-presets">
                                        {[
                                            { val: 0, label: '0% (Tax Free)' },
                                            { val: 5, label: '5% (Standard Default)' },
                                            { val: 10, label: '10%' },
                                            { val: 15, label: '15%' }
                                        ].map((preset) => {
                                            const isActive = parseFloat(taxPercentage) === preset.val;
                                            return (
                                                <button
                                                    key={preset.val}
                                                    type="button"
                                                    className={`tax-preset-chip ${isActive ? 'active' : ''}`}
                                                    onClick={() => setTaxPercentage(preset.val)}
                                                    title={`Set invoice VAT to ${preset.val}%`}
                                                >
                                                    {preset.label}
                                                </button>
                                            );
                                        })}
                                    </div>

                                    <div className="tax-custom-input-wrap">
                                        <span className="custom-input-label">Custom:</span>
                                        <div className="custom-input-box-inner">
                                            <input
                                                type="number"
                                                min="0"
                                                max="100"
                                                step="0.5"
                                                className="tax-num-field font-mono"
                                                value={taxPercentage}
                                                onChange={(e) => setTaxPercentage(e.target.value)}
                                                title="Custom VAT percentage"
                                                placeholder="5"
                                            />
                                            <span className="tax-percent-symbol">%</span>
                                        </div>
                                    </div>

                                    {/* Prominent Save Tax Rate Button */}
                                    <div className="tax-save-action-wrap">
                                        <button
                                            type="button"
                                            className={`btn-save-tax-rate ${hasUnsavedTaxChanges ? 'has-unsaved' : 'is-saved'}`}
                                            onClick={handleSaveTaxRate}
                                            disabled={isSavingTax}
                                            title={hasUnsavedTaxChanges ? `Click to save ${taxPercentage}% tax rate to DB` : 'Tax rate is saved'}
                                        >
                                            {isSavingTax ? (
                                                <span>Saving...</span>
                                            ) : hasUnsavedTaxChanges ? (
                                                <>
                                                    <SaveIcon fontSize="small" />
                                                    <span>Save Tax ({taxPercentage}%)</span>
                                                </>
                                            ) : (
                                                <>
                                                    <CheckIcon fontSize="small" style={{ color: 'var(--success)' }} />
                                                    <span>Saved ({savedTaxPercentage}%)</span>
                                                </>
                                            )}
                                        </button>

                                        {saveSuccessMsg && (
                                            <span className="tax-save-feedback success-feedback">
                                                ✓ {saveSuccessMsg}
                                            </span>
                                        )}
                                        {saveErrorMsg && (
                                            <span className="tax-save-feedback error-feedback">
                                                {saveErrorMsg}
                                            </span>
                                        )}
                                    </div>
                                </div>
                            )}

                            {!isPaid && invoice.invoice_id && <form className="toolbar-details-strip" onSubmit={saveDetails}>
                                <label>Discount ({currSymbol}), before VAT<input type="number" inputMode="decimal" min="0" step="any" placeholder="0" value={details.discount} onChange={(e) => setDetails((d) => ({ ...d, discount: e.target.value }))} /></label>
                                <label>Invoice date<input type="date" max={localToday()} value={details.date} onChange={(e) => setDetails((d) => ({ ...d, date: e.target.value }))} required /></label>
                                <label className="details-remarks">Remarks, printed on the invoice<textarea rows={2} maxLength={1000} placeholder="The technician's remarks show here" value={details.remarks} onChange={(e) => setDetails((d) => ({ ...d, remarks: e.target.value }))} /></label>
                                <button className="btn-vat-save" disabled={!detailsChanged || detailsState.saving}>{detailsState.saving ? 'Saving…' : 'Save'}</button>
                                {detailsState.saved && !detailsChanged && <span className="tax-save-feedback success-feedback" role="status">Saved</span>}
                                {detailsState.error && <span className="tax-save-feedback error-feedback" role="alert">{detailsState.error}</span>}
                            </form>}

                            {/* Customer VAT / TRN Management Strip */}
                            <div className="toolbar-vat-strip">
                                <div className="vat-strip-label">
                                    <span className="material-symbols-outlined" style={{ fontSize: '18px', color: 'var(--info)' }}>badge</span>
                                    <span>Customer VAT / TRN:</span>
                                </div>

                                {isEditingVat ? (
                                    <div className="vat-strip-edit-wrap">
                                        <input
                                            type="text"
                                            className="vat-input-field font-mono"
                                            value={vatInput}
                                            onChange={(e) => setVatInput(e.target.value)}
                                            placeholder="Enter Customer VAT # (e.g. OM1100349203)"
                                            autoFocus
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') handleSaveCustomerVat();
                                                if (e.key === 'Escape') {
                                                    setVatInput(customerVat);
                                                    setIsEditingVat(false);
                                                }
                                            }}
                                        />
                                        <button
                                            type="button"
                                            className="btn-vat-save"
                                            onClick={handleSaveCustomerVat}
                                            disabled={isSavingVat}
                                        >
                                            <SaveIcon fontSize="small" />
                                            <span>{isSavingVat ? 'Saving...' : 'Save VAT'}</span>
                                        </button>
                                        <button
                                            type="button"
                                            className="btn-vat-cancel"
                                            onClick={() => {
                                                setVatInput(customerVat);
                                                setIsEditingVat(false);
                                            }}
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                ) : (
                                    <div className="vat-strip-display-wrap">
                                        <span className={`vat-val-badge font-mono ${customerVat ? 'has-vat' : 'no-vat'}`}>
                                            {customerVat ? customerVat : 'No Customer VAT on file'}
                                        </span>
                                        <button
                                            type="button"
                                            className="btn-vat-edit-toggle"
                                            onClick={() => {
                                                setVatInput(customerVat);
                                                setIsEditingVat(true);
                                            }}
                                            title="Add or update Customer VAT number"
                                        >
                                            <span className="material-symbols-outlined" style={{ fontSize: '15px' }}>edit</span>
                                            <span>{customerVat ? 'Change VAT' : '+ Add Customer VAT'}</span>
                                        </button>
                                    </div>
                                )}

                                {vatSuccessMsg && (
                                    <span className="tax-save-feedback success-feedback">
                                        ✓ {vatSuccessMsg}
                                    </span>
                                )}
                                {vatErrorMsg && (
                                    <span className="tax-save-feedback error-feedback">
                                        {vatErrorMsg}
                                    </span>
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {/* ========================================================= */}
                {/* TAX INVOICE A4 DOCUMENT CONTAINER (MATCHING SAMPLE IMAGE) */}
                {/* ========================================================= */}
                <div className="tax-invoice-paper" id="printable-tax-invoice">
                    {/* Header */}
                    <header className="invoice-doc-header">
                        {/* Brand Logo Box Left */}
                        <div className="invoice-brand-box">
                            <span className="brand-main-txt">{issuerCompany}</span>
                            {issuerGarage && <span className="brand-sub-txt">{issuerGarage}</span>}
                        </div>

                        {/* Company Details Center */}
                        <div className="invoice-center-info">
                            <h1 className="invoice-company-title">
                                {issuerCompany}
                            </h1>
                            {issuerGarage && <p className="invoice-company-details">{issuerGarage}</p>}
                            {issuerPhone && <p className="invoice-company-details">Phone # {issuerPhone}</p>}
                            {issuerAddress && <p className="invoice-company-details">{issuerAddress}</p>}
                            {issuerVat && <p className="invoice-company-details">VAT # {issuerVat}</p>}
                            <div className="invoice-doc-type-title">
                                TAX INVOICE
                            </div>
                        </div>

                        {/* Right box mirrors the left so the title stays centred */}
                        <div className="invoice-header-spacer" aria-hidden="true" />
                    </header>

                    {/* Metadata Section */}
                    <section className="invoice-metadata-grid">
                        {/* Column 1: Bill To */}
                        <div className="meta-column">
                            {issuerCr && <div>CR # {issuerCr}</div>}
                            <div className="meta-label-strong">Bill To :</div>
                            <div className="meta-label-strong">{ownerName}</div>
                            <div>{ownerPhone}</div>
                            {customerVat ? (
                                <div className="doc-customer-vat-box">
                                    <span className="meta-label-strong">VAT / TRN #: </span>
                                    <span className="font-mono">{customerVat}</span>
                                </div>
                            ) : null}
                        </div>

                        {/* Column 2: Vehicle */}
                        <div className="meta-column" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '10px' }}>
                            <VehicleVisual
                                type={invoice.vehicle_type}
                                make={invoice.make}
                                model={invoice.model}
                                size="xs"
                                showBadge={false}
                            />
                            <div>
                                <div className="meta-label-strong">Vehicle: {vehicleModel}</div>
                                <div>Plate: {vehiclePlate}</div>
                                <div>VIN: {vehicleVin}</div>
                            </div>
                        </div>

                        {/* Column 3: Tax Invoice Details */}
                        <div className="meta-column meta-right-align">
                            <div className="meta-row-right">
                                <span className="meta-label-strong">Tax Invoice #</span>
                                <span>{invoiceId}</span>
                            </div>
                            <div className="meta-row-right">
                                <span className="meta-label-strong">Date:</span>
                                <span>{formattedDate}</span>
                            </div>
                        </div>
                    </section>

                    {/* Items Table */}
                    <section className="invoice-table-section">
                        <table className="invoice-items-table stack-table">
                            <thead>
                                <tr>
                                    <th style={{ width: '35px' }} className="col-center">#</th>
                                    <th>Service</th>
                                    <th style={{ width: '45px' }} className="col-center">Qty</th>
                                    <th style={{ width: '80px' }} className="col-right">Unit Price</th>
                                    <th style={{ width: '80px' }} className="col-right">Amount</th>
                                    <th style={{ width: '75px' }} className="col-right">
                                        VAT ({parseFloat(taxPercentage) || 0}%)
                                    </th>
                                    <th style={{ width: '85px' }} className="col-right">Amount</th>
                                </tr>
                            </thead>
                            <tbody>
                                {tableRows.map((row) => (
                                    <tr key={row.index}>
                                        <td data-label="#" data-place="id" className="col-center">{row.index}</td>
                                        <td data-label="Service" data-place="title">{row.description}</td>
                                        <td data-label="Qty" data-place="third" className="col-center">{row.qty}</td>
                                        <td data-label="Unit price" data-place="third" className="col-right">{row.unitPrice}</td>
                                        <td data-label="Amount" data-place="third" className="col-right">{row.amountExcl}</td>
                                        <td data-label="VAT" data-place="third" className="col-right">{row.vat}</td>
                                        <td data-label="Total" data-place="third" className="col-right">{row.amountTotal}</td>
                                    </tr>
                                ))}
                            </tbody>
                            <tfoot>
                                <tr className="table-summary-bar">
                                    <td colSpan="2"></td>
                                    <td className="col-center">{totalQtySum}</td>
                                    <td></td>
                                    <td className="col-right">{totalExclVatSum.toFixed(currDecimals)}</td>
                                    <td className="col-right">{totalVatSum.toFixed(currDecimals)}</td>
                                    <td className="col-right">{totalInclVatSum.toFixed(currDecimals)}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </section>

                    {/* Financial Totals Breakdown Box (Right Aligned) */}
                    <section className="invoice-totals-wrapper">
                        <div className="invoice-totals-box">
                            <div className="totals-line-row">
                                <span>Sub Total</span>
                                <span>{totalExclVatSum.toFixed(currDecimals)}</span>
                            </div>
                            {discount > 0 && <div className="totals-line-row"><span>Discount</span><span>− {discount.toFixed(currDecimals)}</span></div>}
                            <div className="totals-line-row">
                                <span>VAT ({parseFloat(taxPercentage) || 0}%)</span>
                                <span>{vatDue.toFixed(currDecimals)}</span>
                            </div>
                            {credit > 0 && <div className="totals-line-row"><span>Referral reward</span><span>− {credit.toFixed(currDecimals)}</span></div>}
                            <div className="totals-grand-bar">
                                <span>Grand Total ({currency?.code || currSymbol})</span>
                                <span>{grandTotal.toFixed(currDecimals)}</span>
                            </div>
                            <div className="totals-line-row" style={{ marginTop: '4px' }}>
                                <span>Paid Amount</span>
                                <span>{paidAmount}</span>
                            </div>
                            {isPaid && invoice.payment_method && (
                                <div className="totals-line-row">
                                    <span>Paid by</span>
                                    <span>{invoice.payment_method === 'split'
                                        ? PAYMENT_METHODS.filter((m) => Number(invoice[`paid_${m.id}`]) > 0).map((m) => `${m.label} ${Number(invoice[`paid_${m.id}`]).toFixed(currDecimals)}`).join(', ')
                                        : methodLabel(invoice.payment_method)}</span>
                                </div>
                            )}
                            <div className="totals-line-row">
                                <span>Outstanding</span>
                                <span>{outstandingAmount}</span>
                            </div>
                        </div>
                    </section>

                    {invoice.remarks && (
                        <section className="invoice-remarks">
                            <strong>Remarks</strong>
                            <p>{invoice.remarks}</p>
                        </section>
                    )}

                    {/* Warranty & Guarantee Assurance Banner */}
                    <div className="invoice-guarantee-banner">
                        <span className="material-symbols-outlined guarantee-icon">verified_user</span>
                        <div className="guarantee-text">
                            <strong>Guarantee:</strong> The parts fitted and the work done are guaranteed for 14 days from the invoice date.
                        </div>
                    </div>

                    {/* Signatures & Seal Section */}
                    <footer className="invoice-signatures-section">
                        {/* Receiver Sign Left */}
                        <div className="sig-box-left">
                            <div className="sig-name">{ownerName}</div>
                            <div className="sig-sub-label">Receiver's Sign</div>
                        </div>

                        {/* Acknowledgment Center */}
                        <div className="sig-box-center">
                            <div className="sig-ack-title">ACKNOWLEDGMENT</div>
                            <div className="sig-sub-label">{issuerCompany}</div>
                        </div>

                        {/* Physical Seal & Sign Placeholder Right */}
                        <div className="sig-box-right">
                            <div className="seal-sign-space"></div>
                            <div className="sig-sub-label">Workshop Seal & Sign</div>
                        </div>
                    </footer>
                </div>
            </div>
        </div>
    );
}
