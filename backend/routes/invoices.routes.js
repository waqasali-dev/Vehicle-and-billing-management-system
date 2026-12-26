import express from "express";
import pool from "../db.js";
import { getCache, setCache, deleteCachePattern } from "../redis.js";
import { authenticateToken, requireRole } from "../middleware/auth.js";
import {
    calculateTaxAmount,
    calculateTotalAmount,
    getWorkshopFinancialSettings,
} from "../utils/financial.js";
import { clearPayment, readPayment, savePayment } from "../utils/invoicePayment.js";
import { readDay } from "../utils/purchases.js";

const router = express.Router();
router.use(authenticateToken);

const VALID_INVOICE_STATUSES = ["pending", "paid", "overdue", "cancelled"];

/**
 * Invalidates cached invoice, work order, vehicle, owner, and dashboard entries.
 */
const invalidateInvoiceCaches = async () => {
    await Promise.all([
        deleteCachePattern("garage:cache:invoice*"),
        deleteCachePattern("garage:cache:workorder*"),
        deleteCachePattern("garage:cache:vehicle*"),
        deleteCachePattern("garage:cache:owner*"),
        deleteCachePattern("garage:cache:dashboard:*"),
    ]);
};

/**
 * Parses either tax_percentage (0..100) or legacy tax_rate (<1 fractional e.g. 0.05 -> 5%, >=1 treated as %).
 */
const resolveTaxPercentageInput = ({ tax_percentage, tax_rate }) => {
    if (tax_percentage !== undefined && tax_percentage !== null && tax_percentage !== "") {
        const parsed = parseFloat(tax_percentage);
        return Number.isFinite(parsed) ? parsed : NaN;
    }
    if (tax_rate !== undefined && tax_rate !== null && tax_rate !== "") {
        const parsedRate = parseFloat(tax_rate);
        if (!Number.isFinite(parsedRate)) return NaN;
        return parsedRate > 0 && parsedRate < 1 ? parsedRate * 100 : parsedRate;
    }
    return undefined;
};

// GET /api/invoices - List all invoices with owner and vehicle details
router.get("/", async (req, res) => {
    const rawRole = (req.user?.role || "").toLowerCase();
    const isOwner = rawRole === "car_owner" || rawRole === "owner";

    if (isOwner && !req.user?.owner_id) {
        return res.status(403).json({ error: "Access denied. Owner account ID not identified." });
    }

    const { owner_id } = req.query;
    const effectiveOwnerId = isOwner ? req.user.owner_id : (owner_id && owner_id.trim() ? owner_id.trim() : null);
    const cacheKey = `garage:cache:invoices:list:${effectiveOwnerId || "all"}`;

    try {
        const cached = await getCache(cacheKey);
        if (cached) {
            if (Array.isArray(cached)) {
                return res.json({ success: true, source: "redis", data: cached });
            }
            if (cached && Array.isArray(cached.invoices)) {
                return res.json({ success: true, source: "redis", data: cached.invoices, settings: cached.settings });
            }
            return res.json({ success: true, source: "redis", data: cached });
        }

        let whereClause = "1=1";
        const queryParams = [];
        if (effectiveOwnerId) {
            queryParams.push(effectiveOwnerId);
            whereClause += ` AND i.owner_id = $${queryParams.length}`;
        }

        const query = `
            SELECT 
                i.invoice_id,
                i.work_order_id,
                i.owner_id,
                i.subtotal,
                i.tax_amount,
                COALESCE(i.tax_percentage, 5.00)::float AS tax_percentage,
                i.total_amount,
                i.referral_credit_amount,
                i.discount_amount,
                i.currency_code_snapshot,
                i.currency_symbol_snapshot,
                i.currency_decimals_snapshot,
                i.status,
                COALESCE(i.customer_vat, o.vat_number, '') AS customer_vat,
                TO_CHAR(i.date_issued, 'YYYY-MM-DD') AS date_issued,
                TO_CHAR(i.date_due, 'YYYY-MM-DD') AS date_due,
                TO_CHAR(i.date_paid, 'YYYY-MM-DD') AS date_paid,
                i.payment_method, i.paid_cash, i.paid_bank, i.paid_transfer,
                o.full_name AS owner_name,
                o.phone_number AS owner_phone,
                o.email_address AS owner_email,
                o.is_vip AS owner_is_vip,
                v.vehicle_id,
                v.vin,
                v.make,
                v.model,
                v.year,
                v.license_plate,
                v.vehicle_type,
                w.status AS work_order_status,
                c.display_name AS issuer_company,
                c.legal_name AS issuer_legal_name,
                c.vat_number AS issuer_vat_number,
                c.cr_number AS issuer_cr_number,
                gl.location_name AS issuer_garage,
                gl.phone AS issuer_phone,
                gl.address AS issuer_address,
                w.remarks
            FROM invoice_data i
            JOIN car_owners o ON i.owner_id = o.owner_id
            JOIN work_order_data w ON i.work_order_id = w.work_order_id
            JOIN vehicles v ON w.vehicle_id = v.vehicle_id
            JOIN companies c ON c.company_id = i.company_id
            -- the garage that carried out the work issues the invoice
            LEFT JOIN workshop_locations gl ON gl.location_id = COALESCE(w.location_id, i.location_id)
            WHERE ${whereClause}
            ORDER BY i.date_issued DESC, i.invoice_id DESC;
        `;
        const result = await pool.query(query, queryParams);

        // Fetch active workshop settings for tax and currency
        let workshopSettings = { tax_percentage: 5.0, currency_code: 'USD', currency_symbol: '$', currency_decimals: 2 };
        try {
            const settingsRes = await pool.query("SELECT tax_percentage::float, currency_code, currency_symbol, currency_decimals FROM workshop_settings WHERE location_id = NULLIF(current_setting('app.location_id', true),'')::bigint");
            if (settingsRes.rows.length > 0) {
                workshopSettings = settingsRes.rows[0];
            }
        } catch (sErr) {
            console.warn("Could not fetch workshop settings for invoices:", sErr.message);
        }

        const responsePayload = {
            invoices: result.rows,
            settings: workshopSettings,
        };

        await setCache(cacheKey, responsePayload, 300);

        res.json({ success: true, source: "postgres", data: result.rows, settings: workshopSettings });
    } catch (err) {
        console.error("Error fetching invoices list:", err);
        res.status(500).json({ error: "Failed to fetch invoices", details: err.message });
    }
});

// GET /api/invoices/:id - Get complete Tax Invoice details with line items
router.get("/:id", async (req, res) => {
    const { id } = req.params;
    const cleanId = (id || "").trim();
    const rawRole = (req.user?.role || "").toLowerCase();
    const isOwner = rawRole === "car_owner" || rawRole === "owner";
    const cacheKey = `garage:cache:invoice:details:${cleanId.toUpperCase()}`;

    try {
        const cached = await getCache(cacheKey);
        if (cached) {
            if (isOwner && (!req.user?.owner_id || cached.owner_id !== req.user.owner_id)) {
                return res.status(403).json({
                    error: "Access denied. You do not have permission to view this invoice.",
                    code: "FORBIDDEN_INVOICE",
                });
            }
            return res.json({ success: true, source: "redis", data: cached });
        }

        const invoiceQuery = `
            SELECT 
                i.invoice_id,
                i.work_order_id,
                i.owner_id,
                i.subtotal,
                i.tax_amount,
                COALESCE(i.tax_percentage, 5.00)::float AS tax_percentage,
                i.total_amount,
                i.referral_credit_amount,
                i.discount_amount,
                i.currency_code_snapshot,
                i.currency_symbol_snapshot,
                i.currency_decimals_snapshot,
                i.status,
                COALESCE(i.customer_vat, o.vat_number, '') AS customer_vat,
                TO_CHAR(i.date_issued, 'YYYY-MM-DD') AS date_issued,
                TO_CHAR(i.date_due, 'YYYY-MM-DD') AS date_due,
                TO_CHAR(i.date_paid, 'YYYY-MM-DD') AS date_paid,
                i.payment_method, i.paid_cash, i.paid_bank, i.paid_transfer,
                o.full_name AS owner_name,
                o.phone_number AS owner_phone,
                o.email_address AS owner_email,
                o.billing_address AS owner_address,
                o.is_vip AS owner_is_vip,
                v.vehicle_id,
                v.vin,
                v.make,
                v.model,
                v.year,
                v.license_plate,
                v.vehicle_type,
                w.status AS work_order_status,
                c.display_name AS issuer_company,
                c.legal_name AS issuer_legal_name,
                c.vat_number AS issuer_vat_number,
                c.cr_number AS issuer_cr_number,
                gl.location_name AS issuer_garage,
                gl.phone AS issuer_phone,
                gl.address AS issuer_address,
                w.initial_observations,
                w.remarks,
                s.full_name AS lead_technician_name
            FROM invoice_data i
            JOIN car_owners o ON i.owner_id = o.owner_id
            JOIN work_order_data w ON i.work_order_id = w.work_order_id
            JOIN vehicles v ON w.vehicle_id = v.vehicle_id
            JOIN companies c ON c.company_id = i.company_id
            -- the garage that carried out the work issues the invoice
            LEFT JOIN workshop_locations gl ON gl.location_id = COALESCE(w.location_id, i.location_id)
            LEFT JOIN staff_data s ON w.assigned_staff_id = s.staff_id
            WHERE UPPER(TRIM(i.invoice_id)) = UPPER(TRIM($1))
               OR UPPER(TRIM(i.work_order_id)) = UPPER(TRIM($1));
        `;
        const invoiceResult = await pool.query(invoiceQuery, [cleanId]);

        if (invoiceResult.rows.length === 0) {
            return res.status(404).json({ error: "Invoice not found." });
        }

        const invoice = invoiceResult.rows[0];
        if (isOwner && (!req.user?.owner_id || invoice.owner_id !== req.user.owner_id)) {
            return res.status(403).json({
                error: "Access denied. You do not have permission to view this invoice.",
                code: "FORBIDDEN_INVOICE",
            });
        }

        // Fetch line items for this work order
        const itemsQuery = `
            SELECT 
                wi.item_id,
                wi.item_type,
                wi.description,
                wi.quantity_or_hours,
                wi.unit_price,
                wi.total_price,
                i.sku,
                i.part_name
            FROM work_order_items wi
            LEFT JOIN inventory_data i ON wi.part_id = i.part_id
            WHERE UPPER(TRIM(wi.work_order_id)) = UPPER(TRIM($1))
            ORDER BY wi.item_id ASC;
        `;
        const itemsResult = await pool.query(itemsQuery, [invoice.work_order_id]);

        const fullInvoice = {
            ...invoice,
            items: itemsResult.rows,
        };

        await setCache(cacheKey, fullInvoice, 300);

        res.json({ success: true, source: "postgres", data: fullInvoice });
    } catch (err) {
        console.error("Error fetching invoice details:", err);
        res.status(500).json({ error: "Failed to fetch invoice details", details: err.message });
    }
});

// POST /api/invoices/generate - Create or refresh Tax Invoice from a Work Order
router.post("/generate", requireRole(["admin", "staff"]), async (req, res) => {
    const { work_order_id } = req.body;

    if (!work_order_id || !String(work_order_id).trim()) {
        return res.status(400).json({ error: "Work order ID is required to generate invoice." });
    }

    const parsedInputTax = resolveTaxPercentageInput(req.body);
    if (Number.isNaN(parsedInputTax) || (parsedInputTax !== undefined && (parsedInputTax < 0 || parsedInputTax > 100))) {
        return res.status(400).json({ error: "Tax percentage must be a valid number between 0 and 100." });
    }

    // A finished job's invoice is settled straight away only when it says how it
    // was paid; otherwise it waits as pending.
    const payment = req.body.payment_method ? readPayment(req.body) : null;
    if (payment?.error) return res.status(400).json(payment);

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const woQuery = `
            SELECT 
                w.work_order_id,
                w.vehicle_id,
                w.status,
                w.total_cost,
                v.owner_id,
                o.vat_number AS owner_vat
            FROM work_order_data w
            JOIN vehicles v ON w.vehicle_id = v.vehicle_id
            LEFT JOIN car_owners o ON v.owner_id = o.owner_id
            WHERE UPPER(TRIM(w.work_order_id)) = UPPER(TRIM($1))
            FOR UPDATE OF w;
        `;
        const woResult = await client.query(woQuery, [String(work_order_id).trim()]);

        if (woResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: `Work order '${work_order_id}' was not found.` });
        }

        const wo = woResult.rows[0];

        const existingInvRes = await client.query(
            "SELECT invoice_id, status, discount_amount FROM invoice_data WHERE work_order_id = $1 FOR UPDATE;",
            [wo.work_order_id]
        );
        if (existingInvRes.rows.length > 0 && existingInvRes.rows[0].status === "paid") {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "This invoice has already been marked as 'Paid' and cannot be regenerated or overwritten.",
                code: "INVOICE_PAID_LOCKED",
            });
        }

        // Calculate subtotal from items
        const itemsQuery = `
            SELECT COALESCE(SUM(total_price), 0) AS calculated_subtotal
            FROM work_order_items
            WHERE UPPER(TRIM(work_order_id)) = UPPER(TRIM($1));
        `;
        const itemsResult = await client.query(itemsQuery, [wo.work_order_id]);
        let subtotal = parseFloat(itemsResult.rows[0].calculated_subtotal || 0);

        if (subtotal === 0 && parseFloat(wo.total_cost || 0) > 0) {
            subtotal = parseFloat(wo.total_cost);
        }

        const settings = await getWorkshopFinancialSettings(client);
        const decimals = settings.currency_decimals;
        const effectiveTaxPercentage =
            parsedInputTax !== undefined
                ? parseFloat(parsedInputTax.toFixed(2))
                : parseFloat(settings.tax_percentage.toFixed(2));

        subtotal = Number(subtotal.toFixed(decimals));
        // A discount already given stays, and comes off before VAT.
        const discount = Math.min(parseFloat(existingInvRes.rows[0]?.discount_amount || 0), subtotal);
        const taxAmount = calculateTaxAmount(subtotal - discount, effectiveTaxPercentage, decimals);
        const totalWithTax = calculateTotalAmount(subtotal - discount, taxAmount, decimals);
        const initialStatus = wo.status === "completed" && payment ? "paid" : "pending";

        // Upsert invoice record including tax_percentage, customer_vat, and date_paid when auto-settled
        const upsertQuery = `
            INSERT INTO invoice_data (
                work_order_id,
                owner_id,
                subtotal,
                tax_percentage,
                tax_amount,
                status,
                customer_vat,
                date_issued,
                date_due,
                date_paid
                ,currency_code_snapshot
                ,currency_symbol_snapshot
                ,currency_decimals_snapshot
            )
            VALUES (
                $1, $2, $3, $4, $5, $6::invoice_status, $7, CURRENT_DATE,
                CURRENT_DATE + INTERVAL '14 days',
                CASE WHEN $6::text = 'paid' THEN CURRENT_DATE ELSE NULL END,
                $8,$9,$10
            )
            ON CONFLICT (work_order_id) DO UPDATE SET
                subtotal = EXCLUDED.subtotal,
                tax_percentage = EXCLUDED.tax_percentage,
                tax_amount = EXCLUDED.tax_amount,
                discount_amount = LEAST(invoice_data.discount_amount, EXCLUDED.subtotal),
                customer_vat = COALESCE(invoice_data.customer_vat, EXCLUDED.customer_vat),
                status = EXCLUDED.status,
                currency_code_snapshot = EXCLUDED.currency_code_snapshot,
                currency_symbol_snapshot = EXCLUDED.currency_symbol_snapshot,
                currency_decimals_snapshot = EXCLUDED.currency_decimals_snapshot,
                date_paid = CASE
                    WHEN EXCLUDED.status = 'paid' THEN COALESCE(invoice_data.date_paid, CURRENT_DATE)
                    ELSE invoice_data.date_paid
                END
            RETURNING *;
        `;
        const invoiceResult = await client.query(upsertQuery, [
            wo.work_order_id,
            wo.owner_id,
            subtotal,
            effectiveTaxPercentage,
            taxAmount,
            initialStatus,
            wo.owner_vat || null,
            settings.currency_code,
            settings.currency_symbol,
            decimals,
        ]);

        const invoice = invoiceResult.rows[0];
        if (initialStatus === "paid") {
            const saved = await savePayment(client, invoice.invoice_id, payment.value);
            if (saved.error) { await client.query("ROLLBACK"); return res.status(400).json(saved); }
            Object.assign(invoice, saved.value);
        }

        try {
            await client.query(
                `INSERT INTO audit_logs (work_order_id, event_type, description, payload_json)
                 VALUES ($1, 'INVOICE_GENERATED', $2, $3);`,
                [
                    wo.work_order_id,
                    `Tax Invoice ${invoice.invoice_id} generated for total ${settings.currency_symbol}${totalWithTax.toFixed(decimals)}.`,
                    JSON.stringify({ invoice_id: invoice.invoice_id, subtotal, tax_amount: taxAmount }),
                ]
            );
        } catch (auditErr) {
            console.warn("Notice: Audit log for invoice failed:", auditErr.message);
        }

        await client.query("COMMIT");

        await invalidateInvoiceCaches();

        res.status(201).json({
            success: true,
            message: `Tax Invoice ${invoice.invoice_id} created successfully!`,
            data: invoice,
        });
    } catch (err) {
        await client.query("ROLLBACK");
        console.error("Error generating invoice:", err);
        res.status(500).json({ error: "Failed to generate invoice", details: err.message });
    } finally {
        client.release();
    }
});

// PATCH /api/invoices/:id/status - Update invoice payment status
router.patch("/:id/status", requireRole(["admin"]), async (req, res) => {
    const { id } = req.params;
    const { status } = req.body;

    if (!VALID_INVOICE_STATUSES.includes(status)) {
        return res.status(400).json({ error: `Invalid status. Must be one of: ${VALID_INVOICE_STATUSES.join(", ")}` });
    }
    const payment = status === "paid" ? readPayment(req.body) : null;
    if (payment?.error) return res.status(400).json(payment);

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const query = `
            UPDATE invoice_data
            SET 
                status = $1::invoice_status,
                date_paid = CASE WHEN $1::text = 'paid' THEN COALESCE(date_paid, CURRENT_DATE) ELSE NULL END
            WHERE UPPER(TRIM(invoice_id)) = UPPER(TRIM($2))
               OR UPPER(TRIM(work_order_id)) = UPPER(TRIM($2))
            RETURNING *;
        `;
        const result = await client.query(query, [status, id.trim()]);

        if (result.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Invoice not found" });
        }

        const invoice = result.rows[0];
        if (payment) {
            const saved = await savePayment(client, invoice.invoice_id, payment.value);
            if (saved.error) { await client.query("ROLLBACK"); return res.status(400).json(saved); }
            Object.assign(invoice, saved.value);
            await client.query(
                `INSERT INTO audit_logs (work_order_id, event_type, description, payload_json) VALUES ($1, 'INVOICE_PAID', $2, $3)`,
                [invoice.work_order_id, `Invoice ${invoice.invoice_id} paid by ${payment.value.method}.`, JSON.stringify({ invoice_id: invoice.invoice_id, user_id: req.user.user_id, ...saved.value })]
            );
        } else {
            await clearPayment(client, invoice.invoice_id);
            Object.assign(invoice, { payment_method: null, paid_cash: 0, paid_bank: 0, paid_transfer: 0 });
        }

        await client.query("COMMIT");
        await invalidateInvoiceCaches();

        res.json({
            success: true,
            message: `Invoice status updated to ${status}.`,
            data: { ...invoice, date_paid: payment ? invoice.date_paid : null },
        });
    } catch (err) {
        await client.query("ROLLBACK");
        console.error("Error updating invoice status:", err);
        res.status(500).json({ error: "Failed to update invoice status", details: err.message });
    } finally {
        client.release();
    }
});

// Helper to atomically update tax percentage on an unlocked invoice inside a transaction
const updateInvoiceTax = async (id, taxBody, res) => {
    const parsedInput = resolveTaxPercentageInput(taxBody);
    const parsedTax = parsedInput === undefined ? 5.0 : parsedInput;
    if (Number.isNaN(parsedTax) || parsedTax < 0 || parsedTax > 100) {
        return res.status(400).json({ error: "Tax percentage must be a valid number between 0 and 100." });
    }
    const cleanTax = parseFloat(parsedTax.toFixed(2));

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const checkQuery = `
            SELECT invoice_id, work_order_id, status 
            FROM invoice_data 
            WHERE UPPER(TRIM(invoice_id)) = UPPER(TRIM($1))
               OR UPPER(TRIM(work_order_id)) = UPPER(TRIM($1))
            FOR UPDATE;
        `;
        const checkResult = await client.query(checkQuery, [id.trim()]);
        if (checkResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Invoice not found." });
        }

        if (checkResult.rows[0].status === "paid") {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "This invoice has already been marked as 'Paid'. The tax percentage is locked and cannot be changed on settled invoices.",
                code: "INVOICE_PAID_TAX_LOCKED",
            });
        }

        const settings = await getWorkshopFinancialSettings(client);
        const query = `
            UPDATE invoice_data
            SET 
                tax_percentage = $1,
                tax_amount = ROUND((subtotal - discount_amount) * ($1 / 100.0), $2)
            WHERE invoice_id = $3
            RETURNING 
                invoice_id,
                work_order_id,
                owner_id,
                subtotal,
                tax_percentage::float,
                tax_amount,
                total_amount,
                status,
                customer_vat,
                TO_CHAR(date_issued, 'YYYY-MM-DD') AS date_issued,
                TO_CHAR(date_due, 'YYYY-MM-DD') AS date_due,
                TO_CHAR(date_paid, 'YYYY-MM-DD') AS date_paid;
        `;
        const result = await client.query(query, [
            cleanTax,
            settings.currency_decimals,
            checkResult.rows[0].invoice_id,
        ]);
        const updated = result.rows[0];

        try {
            await client.query(
                `INSERT INTO audit_logs (work_order_id, event_type, description, payload_json)
                 VALUES ($1, 'INVOICE_TAX_UPDATED', $2, $3);`,
                [
                    updated.work_order_id,
                    `Invoice ${updated.invoice_id} tax rate updated to ${cleanTax}%. Tax: ${updated.tax_amount}, Total: ${updated.total_amount}.`,
                    JSON.stringify({
                        invoice_id: updated.invoice_id,
                        tax_percentage: cleanTax,
                        tax_amount: updated.tax_amount,
                        total_amount: updated.total_amount,
                    }),
                ]
            );
        } catch (auditErr) {
            console.warn("Notice: Audit log for invoice tax update failed:", auditErr.message);
        }

        await client.query("COMMIT");
        await invalidateInvoiceCaches();

        return res.json({
            success: true,
            message: `Invoice tax updated to ${cleanTax}%. Total amount recalculated.`,
            data: updated,
        });
    } catch (err) {
        await client.query("ROLLBACK");
        console.error("Error updating invoice tax percentage:", err);
        return res.status(500).json({ error: "Failed to update invoice tax percentage", details: err.message });
    } finally {
        client.release();
    }
};

// PATCH /api/invoices/:id/customer-vat - Add or update customer VAT / TRN snapshot
router.patch("/:id/customer-vat", requireRole(["admin"]), async (req, res) => {
    const { id } = req.params;
    const { customer_vat, sync_master_profile = false } = req.body;
    const cleanVat = customer_vat !== undefined && customer_vat !== null ? String(customer_vat).trim() : "";

    try {
        // Guard: Check if invoice exists and verify settlement state
        const checkQuery = `
            SELECT invoice_id, work_order_id, owner_id, status, customer_vat
            FROM invoice_data 
            WHERE UPPER(TRIM(invoice_id)) = UPPER(TRIM($1))
               OR UPPER(TRIM(work_order_id)) = UPPER(TRIM($1));
        `;
        const checkResult = await pool.query(checkQuery, [id.trim()]);
        if (checkResult.rows.length === 0) {
            return res.status(404).json({ error: "Invoice not found." });
        }

        const inv = checkResult.rows[0];

        // Hard lock: Historical tax snapshots are immutable on settled/paid invoices (Section 3.1 Issue 3)
        if (inv.status === "paid") {
            return res.status(403).json({
                error: "This invoice is finalized and marked as 'Paid'. Statutory tax numbers cannot be modified on settled tax invoices.",
                code: "INVOICE_PAID_VAT_LOCKED",
            });
        }

        const updateQuery = `
            UPDATE invoice_data
            SET customer_vat = $1
            WHERE UPPER(TRIM(invoice_id)) = UPPER(TRIM($2))
               OR UPPER(TRIM(work_order_id)) = UPPER(TRIM($2))
            RETURNING invoice_id, work_order_id, owner_id, customer_vat;
        `;
        const result = await pool.query(updateQuery, [cleanVat, id.trim()]);
        const updated = result.rows[0];

        // Explicitly opt-in only: Update car_owners master profile only if requested
        if (sync_master_profile && updated.owner_id && cleanVat) {
            await pool.query(
                "UPDATE car_owners SET vat_number = $1 WHERE owner_id = $2;",
                [cleanVat, updated.owner_id]
            );
            await deleteCachePattern("garage:cache:owner*");
        }

        await deleteCachePattern("garage:cache:invoice*");

        return res.json({
            success: true,
            message: cleanVat ? `Invoice tax snapshot VAT updated to ${cleanVat}.` : "Customer VAT cleared from invoice.",
            data: {
                invoice_id: updated.invoice_id,
                customer_vat: cleanVat,
                master_profile_updated: Boolean(sync_master_profile && cleanVat),
            },
        });
    } catch (err) {
        console.error("Error updating customer VAT:", err);
        return res.status(500).json({ error: "Failed to update customer VAT", details: err.message });
    }
});

// PATCH /api/invoices/:id/tax - Update invoice tax percentage
router.patch("/:id/tax", requireRole(["admin"]), async (req, res) => {
    const { id } = req.params;
    return updateInvoiceTax(id, req.body, res);
});

// PUT /api/invoices/:id/tax - Alias
router.put("/:id/tax", requireRole(["admin"]), async (req, res) => {
    const { id } = req.params;
    return updateInvoiceTax(id, req.body, res);
});

// PATCH /api/invoices/:id/details - The discount and the invoice date. Both feed
// the reports, so an admin can correct them until the invoice is paid.
router.patch("/:id/details", requireRole(["admin"]), async (req, res) => {
    const { discount_amount: typed, date_issued: typedDay } = req.body || {};
    const hasDiscount = typed !== undefined, discount = typed === "" || typed === null ? 0 : Number(typed);
    const day = readDay(typedDay, "Choose the invoice date.");
    if (day.error) return res.status(400).json({ error: day.error });
    const hasRemarks = typeof req.body?.remarks === "string";
    if (!hasDiscount && !day.value && !hasRemarks) return res.status(400).json({ error: "Nothing to save." });
    if (hasDiscount && !(Number.isFinite(discount) && discount >= 0)) return res.status(400).json({ error: "The discount must be zero or more." });

    const client = await pool.connect();
    const refuse = async (status, error) => { await client.query("ROLLBACK"); return res.status(status).json({ error }); };
    try {
        await client.query("BEGIN");
        const inv = (await client.query("SELECT invoice_id, work_order_id, subtotal, discount_amount, status::text AS status, TO_CHAR(date_issued,'YYYY-MM-DD') AS date_issued FROM invoice_data WHERE invoice_id = $1 OR work_order_id = $1 FOR UPDATE;", [req.params.id.trim()])).rows[0];
        if (!inv) return await refuse(404, "Invoice not found.");
        if (inv.status === "paid") return await refuse(403, "This invoice is paid. Set it back to pending on the Invoices page to change it.");
        if (hasDiscount && discount > Number(inv.subtotal)) return await refuse(400, "The discount is more than the invoice.");
        const { currency_decimals: decimals } = await getWorkshopFinancialSettings(client);
        const saved = (await client.query(
            `UPDATE invoice_data SET discount_amount = d.amount, tax_amount = ROUND((subtotal - d.amount) * (tax_percentage / 100.0), $3::int),
                 date_due = date_due + (COALESCE($4::date, date_issued) - date_issued), date_issued = COALESCE($4::date, date_issued)
             FROM (SELECT ROUND($2::numeric, $3::int) AS amount) d WHERE invoice_id = $1
             RETURNING invoice_id, work_order_id, subtotal, discount_amount, tax_percentage::float, tax_amount, total_amount, status,
                 TO_CHAR(date_issued,'YYYY-MM-DD') AS date_issued, TO_CHAR(date_due,'YYYY-MM-DD') AS date_due;`,
            [inv.invoice_id, hasDiscount ? discount : inv.discount_amount, decimals, day.value]
        )).rows[0];
        if (hasRemarks) {
            saved.remarks = (await client.query(
                "UPDATE work_order_data SET remarks = NULLIF($2, ''), updated_at = CURRENT_TIMESTAMP WHERE work_order_id = $1 RETURNING remarks;",
                [inv.work_order_id, req.body.remarks.trim().slice(0, 1000)]
            )).rows[0]?.remarks ?? null;
        }
        await client.query(
            "INSERT INTO audit_logs (work_order_id, event_type, description, payload_json) VALUES ($1, 'INVOICE_UPDATED', $2, $3);",
            [inv.work_order_id, `Invoice ${inv.invoice_id}: discount ${saved.discount_amount}, dated ${saved.date_issued}.`,
                JSON.stringify({ invoice_id: inv.invoice_id, user_id: req.user.user_id, before: { discount: inv.discount_amount, date: inv.date_issued }, after: { discount: saved.discount_amount, date: saved.date_issued } })]
        );
        await client.query("COMMIT");
        await invalidateInvoiceCaches();
        return res.json({ success: true, data: saved });
    } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Error updating invoice details:", err);
        return res.status(500).json({ error: "The invoice could not be updated." });
    } finally {
        client.release();
    }
});

// PATCH /api/invoices/:id - General atomic multi-field update (supports customer_vat, tax_percentage/tax_rate, and/or status)
router.patch("/:id", requireRole(["admin"]), async (req, res) => {
    const { id } = req.params;
    const { customer_vat, sync_master_profile = false, tax_percentage, tax_rate, status } = req.body;

    const hasVat = customer_vat !== undefined;
    const parsedTaxInput = resolveTaxPercentageInput({ tax_percentage, tax_rate });
    const hasTax = parsedTaxInput !== undefined;
    const hasStatus = status !== undefined;

    if (!hasVat && !hasTax && !hasStatus) {
        return res.status(400).json({
            error: "No valid fields provided to update (customer_vat, tax_percentage, or status required).",
        });
    }

    if (hasTax && (Number.isNaN(parsedTaxInput) || parsedTaxInput < 0 || parsedTaxInput > 100)) {
        return res.status(400).json({ error: "Tax percentage must be a valid number between 0 and 100." });
    }

    if (hasStatus && !VALID_INVOICE_STATUSES.includes(status)) {
        return res.status(400).json({ error: `Invalid status. Must be one of: ${VALID_INVOICE_STATUSES.join(", ")}` });
    }

    const payment = hasStatus && status === "paid" ? readPayment(req.body) : null;
    if (payment?.error) return res.status(400).json(payment);

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const checkRes = await client.query(
            `SELECT invoice_id, work_order_id, owner_id, subtotal, tax_percentage::float, status, customer_vat
             FROM invoice_data
             WHERE UPPER(TRIM(invoice_id)) = UPPER(TRIM($1))
                OR UPPER(TRIM(work_order_id)) = UPPER(TRIM($1))
             FOR UPDATE;`,
            [id.trim()]
        );

        if (checkRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Invoice not found." });
        }

        const existing = checkRes.rows[0];
        if (existing.status === "paid" && (hasVat || hasTax)) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "This invoice is finalized and marked as 'Paid'. Statutory VAT numbers and tax rates cannot be modified on settled invoices.",
                code: hasVat ? "INVOICE_PAID_VAT_LOCKED" : "INVOICE_PAID_TAX_LOCKED",
            });
        }

        const settings = await getWorkshopFinancialSettings(client);
        const cleanVat = hasVat ? (customer_vat !== null ? String(customer_vat).trim() : "") : existing.customer_vat;
        const nextTaxPct = hasTax ? parseFloat(parsedTaxInput.toFixed(2)) : Number(existing.tax_percentage ?? settings.tax_percentage);
        const nextStatus = hasStatus ? status : existing.status;

        const updateRes = await client.query(
            `UPDATE invoice_data
             SET
                 customer_vat = $1,
                 tax_percentage = $2,
                 tax_amount = CASE
                     WHEN $3::boolean THEN ROUND((subtotal - discount_amount) * ($2 / 100.0), $4)
                     ELSE tax_amount
                 END,
                 status = $5::invoice_status,
                 date_paid = CASE
                     WHEN $6::boolean AND $5::text = 'paid' THEN COALESCE(date_paid, CURRENT_DATE)
                     WHEN $6::boolean AND $5::text != 'paid' THEN NULL
                     ELSE date_paid
                 END
             WHERE invoice_id = $7
             RETURNING
                 invoice_id,
                 work_order_id,
                 owner_id,
                 subtotal,
                 tax_percentage::float,
                 tax_amount,
                 total_amount,
                 status,
                 customer_vat,
                 TO_CHAR(date_issued, 'YYYY-MM-DD') AS date_issued,
                 TO_CHAR(date_due, 'YYYY-MM-DD') AS date_due,
                 TO_CHAR(date_paid, 'YYYY-MM-DD') AS date_paid;`,
            [
                cleanVat,
                nextTaxPct,
                hasTax,
                settings.currency_decimals,
                nextStatus,
                hasStatus,
                existing.invoice_id,
            ]
        );
        const updated = updateRes.rows[0];
        if (payment) {
            const saved = await savePayment(client, updated.invoice_id, payment.value);
            if (saved.error) { await client.query("ROLLBACK"); return res.status(400).json(saved); }
            Object.assign(updated, saved.value);
        } else if (hasStatus) {
            await clearPayment(client, updated.invoice_id);
        }

        if (hasVat && sync_master_profile && updated.owner_id && cleanVat) {
            await client.query("UPDATE car_owners SET vat_number = $1 WHERE owner_id = $2;", [
                cleanVat,
                updated.owner_id,
            ]);
        }

        await client.query("COMMIT");
        await invalidateInvoiceCaches();

        return res.json({
            success: true,
            message: `Invoice ${updated.invoice_id} updated successfully.`,
            data: updated,
        });
    } catch (err) {
        await client.query("ROLLBACK");
        console.error("Error updating invoice:", err);
        return res.status(500).json({ error: "Failed to update invoice", details: err.message });
    } finally {
        client.release();
    }
});

// DELETE /api/invoices/:id - Delete an unlocked invoice
router.delete("/:id", authenticateToken, requireRole(["admin"]), async (req, res) => {
    const { id } = req.params;
    const cleanId = (id || "").trim();

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const checkRes = await client.query(
            `SELECT invoice_id, status
             FROM invoice_data
             WHERE UPPER(TRIM(invoice_id)) = UPPER(TRIM($1))
                OR UPPER(TRIM(work_order_id)) = UPPER(TRIM($1))
             FOR UPDATE;`,
            [cleanId]
        );
        if (checkRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Invoice not found." });
        }
        if (checkRes.rows[0].status === "paid") {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "Paid invoices cannot be deleted to preserve financial records.",
                code: "INVOICE_PAID_DELETE_LOCKED",
            });
        }

        const result = await client.query(
            "DELETE FROM invoice_data WHERE invoice_id = $1 RETURNING *;",
            [checkRes.rows[0].invoice_id]
        );

        await client.query("COMMIT");
        await invalidateInvoiceCaches();

        res.json({
            success: true,
            message: `Invoice [${result.rows[0].invoice_id}] deleted successfully.`,
            deletedInvoice: result.rows[0],
        });
    } catch (err) {
        await client.query("ROLLBACK");
        console.error("Error deleting invoice:", err);
        res.status(500).json({ error: "Failed to delete invoice", details: err.message });
    } finally {
        client.release();
    }
});

export default router;
