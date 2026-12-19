import express from "express";
import pool from "../db.js";
import { getCache, setCache, deleteCachePattern } from "../redis.js";
import { authenticateToken, requireRole } from "../middleware/auth.js";
import { cleanScheduleLayout } from "../utils/scheduleLayout.js";

const router = express.Router();
const cacheKeyFor = (req) => `garage:cache:settings:${req.user?.company_id}:${req.user?.location_id || "all"}`;

// GET /api/settings - Fetch workshop settings (tax, currency, etc.)
router.get("/", authenticateToken, requireRole(["admin", "staff", "owner", "company_owner"]), async (req, res) => {
    try {
        const cacheKey = cacheKeyFor(req);
        const locationId = req.user.location_id;
        const cached = await getCache(cacheKey);
        if (cached) {
            return res.json({ success: true, source: "redis", data: cached });
        }

        const query = `
            SELECT 
                id,
                tax_percentage::float AS tax_percentage,
                currency_code,
                currency_symbol,
                currency_decimals,
                workshop_name,
                c.display_name AS brand_name,
                c.logo_path,
                working_hours,
                schedule_layout,
                COALESCE(valuation_method, 'fifo') AS valuation_method,
                s.updated_at
            FROM workshop_settings s JOIN companies c ON c.company_id=s.company_id
            WHERE s.company_id = $1 AND s.location_id = $2;
        `;
        let result = await pool.query(query, [req.user.company_id, locationId]);

        const defaultWorkingHours = {
            operating_days: [1, 2, 3, 4, 5, 6],
            slot_duration_minutes: 60,
            shifts: [
                { id: "shift-1", start: "08:00", end: "13:00", label: "Morning Shift" },
                { id: "shift-2", start: "16:00", end: "20:00", label: "Evening Shift" },
            ],
        };

        if (result.rows.length === 0) {
            // Seed fallback default
            await pool.query(`
                INSERT INTO workshop_settings (company_id, location_id, tax_percentage, currency_code, currency_symbol, currency_decimals, working_hours)
                VALUES ($1, $2, 5.00, 'USD', '$', 2, $3::JSONB)
                ON CONFLICT (company_id, location_id) DO NOTHING;
            `, [req.user.company_id, locationId, JSON.stringify(defaultWorkingHours)]);
            result = await pool.query(query, [req.user.company_id, locationId]);
        }

        const settings = result.rows[0];
        if (!settings.working_hours || !Array.isArray(settings.working_hours.shifts) || settings.working_hours.shifts.length === 0) {
            settings.working_hours = defaultWorkingHours;
        }

        await setCache(cacheKey, settings, 300);

        res.json({ success: true, source: "postgres", data: settings });
    } catch (err) {
        console.error("Error fetching workshop settings:", err);
        res.status(500).json({ error: "Failed to fetch settings", details: err.message });
    }
});

// PUT /api/settings/schedule-layout - How this garage's scheduling screen looks (Admin only)
router.put("/schedule-layout", authenticateToken, requireRole(["admin"]), async (req, res) => {
    const { layout, error } = cleanScheduleLayout(req.body);
    if (error) return res.status(400).json({ error });
    try {
        const result = await pool.query(
            `UPDATE workshop_settings SET schedule_layout = $1::JSONB
             WHERE company_id = $2 AND location_id = $3
             RETURNING schedule_layout;`,
            [JSON.stringify(layout), req.user.company_id, req.user.location_id]
        );
        if (!result.rowCount) return res.status(404).json({ error: "This garage has no settings yet. Reload the page and try again." });
        await deleteCachePattern("garage:cache:settings*");
        res.json({ success: true, data: result.rows[0].schedule_layout });
    } catch (err) {
        console.error("Error saving the schedule layout:", err);
        res.status(500).json({ error: "Failed to save the layout", details: err.message });
    }
});

const normalizeHHMM = (raw) => {
    const match = String(raw || "").trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (!match) return null;
    const h = parseInt(match[1], 10);
    const m = parseInt(match[2], 10);
    if (h < 0 || h > 24 || m < 0 || m > 59 || (h === 24 && m !== 0)) return null;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

const toShiftMinutes = (hhmm, isEnd = false) => {
    const [h, m] = hhmm.split(":").map(Number);
    if (isEnd && h === 0 && m === 0) return 24 * 60;
    return h * 60 + m;
};

// PUT /api/settings - Update workshop settings (Admin only)
router.put("/", authenticateToken, requireRole(["admin"]), async (req, res) => {
    const {
        tax_percentage,
        currency_code,
        currency_symbol,
        currency_decimals,
        workshop_name,
        working_hours,
        valuation_method,
        recalculate_pending = false,
    } = req.body;

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const existingRes = await client.query("SELECT * FROM workshop_settings WHERE company_id=$1 AND location_id=$2 FOR UPDATE;", [req.user.company_id, req.user.location_id]);
        const existing = existingRes.rows[0] || {};

        let parsedTax =
            existing.tax_percentage !== null && existing.tax_percentage !== undefined
                ? Number(existing.tax_percentage)
                : 5.0;
        if (tax_percentage !== undefined) {
            if (tax_percentage === null || tax_percentage === "") {
                await client.query("ROLLBACK");
                return res.status(400).json({ error: "Tax percentage must be a number between 0 and 100." });
            }
            parsedTax = parseFloat(tax_percentage);
            if (!Number.isFinite(parsedTax) || parsedTax < 0 || parsedTax > 100) {
                await client.query("ROLLBACK");
                return res.status(400).json({ error: "Tax percentage must be a number between 0 and 100." });
            }
        }

        const cleanCode =
            currency_code !== undefined && currency_code !== null && String(currency_code).trim()
                ? String(currency_code).trim().toUpperCase().slice(0, 10)
                : (existing.currency_code || "USD");

        const cleanSymbol =
            currency_symbol !== undefined && currency_symbol !== null && String(currency_symbol).trim()
                ? String(currency_symbol).trim().slice(0, 10)
                : (existing.currency_symbol || cleanCode);

        const defaultDecimals = cleanCode === "OMR" || cleanCode === "KWD" || cleanCode === "BHD" ? 3 : 2;
        let decimals =
            existing.currency_decimals !== null && existing.currency_decimals !== undefined
                ? Math.max(0, Math.min(4, Number(existing.currency_decimals)))
                : defaultDecimals;
        if (currency_decimals !== undefined) {
            if (currency_decimals === null || currency_decimals === "") {
                decimals =
                    existing.currency_decimals !== null && existing.currency_decimals !== undefined && currency_code === undefined
                        ? Math.max(0, Math.min(4, Number(existing.currency_decimals)))
                        : defaultDecimals;
            } else {
                const parsedDecimals = parseInt(currency_decimals, 10);
                if (!Number.isInteger(parsedDecimals) || parsedDecimals < 0 || parsedDecimals > 4) {
                    await client.query("ROLLBACK");
                    return res.status(400).json({ error: "currency_decimals must be an integer between 0 and 4." });
                }
                decimals = parsedDecimals;
            }
        }

        const name =
            workshop_name !== undefined && workshop_name !== null && String(workshop_name).trim()
                ? String(workshop_name).trim().slice(0, 100)
                : (existing.workshop_name || "Precision Garage");

        // Validation for valuation_method
        let cleanValuation = null;
        if (valuation_method !== undefined && valuation_method !== null) {
            const v = String(valuation_method).toLowerCase().trim();
            if (["fifo", "lifo", "normal"].includes(v)) {
                cleanValuation = v;
            } else {
                await client.query("ROLLBACK");
                return res.status(400).json({ error: "Valuation method must be one of: 'fifo', 'lifo', 'normal'." });
            }
        }

        // Validation for working_hours
        let cleanWorkingHours = null;
        if (working_hours !== undefined && working_hours !== null) {
            if (typeof working_hours !== "object" || Array.isArray(working_hours)) {
                await client.query("ROLLBACK");
                return res.status(400).json({ error: "working_hours must be an object." });
            }
            const rawShifts = Array.isArray(working_hours.shifts) ? working_hours.shifts : [];
            if (rawShifts.length === 0) {
                await client.query("ROLLBACK");
                return res.status(400).json({ error: "At least one operating shift window must be specified." });
            }

            const normalizedShifts = [];
            for (let i = 0; i < rawShifts.length; i++) {
                const s = rawShifts[i] || {};
                const paddedStart = normalizeHHMM(s.start);
                const paddedEnd = normalizeHHMM(s.end);
                if (!paddedStart || !paddedEnd) {
                    await client.query("ROLLBACK");
                    return res.status(400).json({
                        error: `Shift ${i + 1} must specify valid HH:MM start and end times.`,
                    });
                }
                if (toShiftMinutes(paddedStart, false) >= toShiftMinutes(paddedEnd, true)) {
                    await client.query("ROLLBACK");
                    return res.status(400).json({
                        error: `Shift ${i + 1} (${s.label || "Shift"}) end time (${paddedEnd}) must be after start time (${paddedStart}).`,
                    });
                }
                normalizedShifts.push({
                    id: s.id || `shift-${i + 1}`,
                    start: paddedStart,
                    end: paddedEnd,
                    label: s.label || (i === 0 ? "Morning Shift" : i === 1 ? "Evening Shift" : `Shift ${i + 1}`),
                });
            }

            // Sort shifts chronologically after padding
            normalizedShifts.sort((a, b) => toShiftMinutes(a.start) - toShiftMinutes(b.start));

            // Check for overlapping shifts
            for (let i = 0; i < normalizedShifts.length - 1; i++) {
                if (toShiftMinutes(normalizedShifts[i].end, true) > toShiftMinutes(normalizedShifts[i + 1].start, false)) {
                    await client.query("ROLLBACK");
                    return res.status(400).json({
                        error: `Shift '${normalizedShifts[i].label || i + 1}' (${normalizedShifts[i].start} - ${normalizedShifts[i].end}) overlaps with Shift '${normalizedShifts[i + 1].label || i + 2}' (${normalizedShifts[i + 1].start} - ${normalizedShifts[i + 1].end}). Shift intervals must be distinct.`,
                    });
                }
            }

            const operating_days =
                Array.isArray(working_hours.operating_days) && working_hours.operating_days.length > 0
                    ? working_hours.operating_days.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
                    : (existing.working_hours?.operating_days || [1, 2, 3, 4, 5, 6]);

            let slotDuration = existing.working_hours?.slot_duration_minutes || 60;
            if (working_hours.slot_duration_minutes !== undefined && working_hours.slot_duration_minutes !== null && working_hours.slot_duration_minutes !== "") {
                const parsedSlot = parseInt(working_hours.slot_duration_minutes, 10);
                if (!Number.isInteger(parsedSlot) || parsedSlot < 5 || parsedSlot > 480) {
                    await client.query("ROLLBACK");
                    return res.status(400).json({ error: "slot_duration_minutes must be between 5 and 480 minutes." });
                }
                slotDuration = parsedSlot;
            }

            cleanWorkingHours = {
                operating_days,
                slot_duration_minutes: slotDuration,
                shifts: normalizedShifts,
                daily_overrides:
                    working_hours.daily_overrides !== undefined
                        ? working_hours.daily_overrides
                        : (existing.working_hours?.daily_overrides || {}),
            };
        }

        const updateQuery = `
            INSERT INTO workshop_settings (company_id, location_id, tax_percentage, currency_code, currency_symbol, currency_decimals, workshop_name, working_hours, valuation_method, updated_at)
            VALUES ($8, $9, $1, $2, $3, $4, $5, COALESCE($6::JSONB, (SELECT working_hours FROM workshop_settings WHERE company_id=$8 AND location_id=$9)), COALESCE($7, 'fifo'), CURRENT_TIMESTAMP)
            ON CONFLICT (company_id, location_id) DO UPDATE SET
                tax_percentage = EXCLUDED.tax_percentage,
                currency_code = EXCLUDED.currency_code,
                currency_symbol = EXCLUDED.currency_symbol,
                currency_decimals = EXCLUDED.currency_decimals,
                workshop_name = EXCLUDED.workshop_name,
                working_hours = CASE WHEN $6::JSONB IS NOT NULL THEN $6::JSONB ELSE workshop_settings.working_hours END,
                valuation_method = CASE WHEN $7 IS NOT NULL THEN $7 ELSE workshop_settings.valuation_method END,
                updated_at = CURRENT_TIMESTAMP
            RETURNING 
                id,
                tax_percentage::float AS tax_percentage,
                currency_code,
                currency_symbol,
                currency_decimals,
                workshop_name,
                working_hours,
                schedule_layout,
                COALESCE(valuation_method, 'fifo') AS valuation_method,
                updated_at,
                (SELECT display_name FROM companies WHERE company_id=$8) AS brand_name,
                (SELECT logo_path FROM companies WHERE company_id=$8) AS logo_path;
        `;
        const result = await client.query(updateQuery, [
            parsedTax,
            cleanCode,
            cleanSymbol,
            decimals,
            name,
            cleanWorkingHours ? JSON.stringify(cleanWorkingHours) : null,
            cleanValuation,
            req.user.company_id,
            req.user.location_id,
        ]);

        const updatedSettings = result.rows[0];

        // Optionally recalculate pending invoices to match the newly set tax rate and decimal precision
        let recalculatedCount = 0;
        if (recalculate_pending) {
            const recalcResult = await client.query(
                `UPDATE invoice_data
                 SET 
                     tax_percentage = $1,
                     tax_amount = ROUND(subtotal * ($1 / 100.0), $2)
                 WHERE status = 'pending'
                 RETURNING invoice_id;`,
                [parsedTax, decimals]
            );
            recalculatedCount = recalcResult.rowCount;
        }

        // Audit Log
        try {
            const shiftsDesc = cleanWorkingHours?.shifts
                ? ` Working shifts: ${cleanWorkingHours.shifts.map((s) => `${s.start}-${s.end}`).join(", ")}.`
                : "";
            await client.query(
                `INSERT INTO audit_logs (staff_id, event_type, description, payload_json)
                 VALUES ($1, 'SETTINGS_UPDATED', $2, $3);`,
                [
                    req.user?.staff_id || null,
                    `Admin updated workshop settings: VAT ${parsedTax}%, Currency ${cleanCode} (${cleanSymbol}).${shiftsDesc}${recalculatedCount > 0 ? ` Recalculated ${recalculatedCount} pending invoices.` : ""}`,
                    JSON.stringify({ updatedSettings, recalculated_invoices: recalculatedCount }),
                ]
            );
        } catch (auditErr) {
            console.warn("Notice: Audit log for settings failed:", auditErr.message);
        }

        await client.query("COMMIT");

        // Clear all relevant caches
        await Promise.all([
            deleteCachePattern("garage:cache:settings*"),
            deleteCachePattern("garage:cache:bays*"),
            deleteCachePattern("garage:cache:appointments*"),
            deleteCachePattern("garage:cache:schedules*"),
            deleteCachePattern("garage:cache:invoice*"),
            deleteCachePattern("garage:cache:inventory*"),
        ]);

        res.json({
            success: true,
            message: "Workshop settings updated successfully.",
            data: updatedSettings,
            recalculatedCount,
        });
    } catch (err) {
        await client.query("ROLLBACK");
        console.error("Error updating workshop settings:", err);
        res.status(500).json({ error: "Failed to update settings", details: err.message });
    } finally {
        client.release();
    }
});

export default router;
