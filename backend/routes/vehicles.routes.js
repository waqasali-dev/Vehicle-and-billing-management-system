import express from "express";
import pool from "../db.js";
import { getCache, setCache, deleteCachePattern } from "../redis.js";
import { authenticateToken, requireRole } from "../middleware/auth.js";
import { toCents, fromCents, sumMonetary, getWorkshopFinancialSettings } from "../utils/financial.js";
import { cleanupExpiredScheduledTasks } from "../services/scheduleCleanup.js";

const router = express.Router();

// Enforce authentication across all vehicle endpoints
router.use(authenticateToken);

// GET /api/vehicles or /api/owner/vehicles - List all vehicles with owner, active work order, and service metrics
router.get(["/", "/vehicles"], async (req, res) => {
    try {
        await cleanupExpiredScheduledTasks();
    } catch (cleanupErr) {
        console.warn("Notice: pre-fetch vehicles cleanup skipped:", cleanupErr.message);
    }

    const { owner_id, search } = req.query;
    const role = (req.user?.role || "").toLowerCase();
    const isOwner = role === "owner" || role === "car_owner";

    // Car owners are strictly restricted to their own vehicle records
    let effectiveOwnerId = owner_id;
    if (isOwner) {
        effectiveOwnerId = req.user?.owner_id;
        if (!effectiveOwnerId) {
            return res.status(403).json({ error: "Access denied: Owner ID not associated with account." });
        }
    }

    const cacheKey = `garage:cache:owner:vehicles:${effectiveOwnerId || "all"}:${(search || "").trim().toLowerCase()}`;

    try {
        const cached = await getCache(cacheKey);
        if (cached) {
            return res.json({ success: true, source: "redis", data: cached });
        }

        let whereClause = "1=1";
        const queryParams = [];

        if (effectiveOwnerId && effectiveOwnerId.trim()) {
            queryParams.push(effectiveOwnerId.trim());
            whereClause += ` AND v.owner_id = $${queryParams.length}`;
        }

        if (search && search.trim()) {
            queryParams.push(`%${search.trim()}%`);
            const sIdx = queryParams.length;
            // Phone numbers also match on digits only, so "+968 9123-4567" finds "96891234567".
            const digits = search.replace(/[^0-9]/g, "");
            let phoneClause = "";
            if (digits.length >= 4) {
                queryParams.push(`%${digits}%`);
                phoneClause = ` OR regexp_replace(o.phone_number, '[^0-9]', '', 'g') LIKE $${queryParams.length}`;
            }
            whereClause += ` AND (
                v.vin ILIKE $${sIdx} OR
                v.make ILIKE $${sIdx} OR
                v.model ILIKE $${sIdx} OR
                v.license_plate ILIKE $${sIdx} OR
                o.full_name ILIKE $${sIdx} OR
                o.phone_number ILIKE $${sIdx}${phoneClause}
            )`;
        }

        const settings = await getWorkshopFinancialSettings(pool);
        const taxMultiplier = 1 + settings.tax_percentage / 100;
        const currencyDecimals = settings.currency_decimals;
        queryParams.push(taxMultiplier, currencyDecimals);
        const taxMultParam = `$${queryParams.length - 1}`;
        const decimalsParam = `$${queryParams.length}`;

        const query = `
            SELECT 
                v.vehicle_id,
                v.vin,
                v.make,
                v.model,
                v.year,
                v.license_plate,
                v.vehicle_type,
                v.created_at,
                o.owner_id,
                o.full_name AS owner_name,
                o.phone_number AS owner_phone,
                o.email_address AS owner_email,
                o.is_vip,
                (
                    SELECT w.work_order_id 
                    FROM work_order_data w 
                    WHERE w.vehicle_id = v.vehicle_id 
                      AND w.status NOT IN ('completed', 'cancelled')
                    ORDER BY w.created_at DESC 
                    LIMIT 1
                ) AS active_work_order_id,
                (
                    SELECT w.status 
                    FROM work_order_data w 
                    WHERE w.vehicle_id = v.vehicle_id 
                      AND w.status NOT IN ('completed', 'cancelled')
                    ORDER BY w.created_at DESC 
                    LIMIT 1
                ) AS active_status,
                (
                    SELECT COUNT(*) 
                    FROM work_order_data w 
                    WHERE w.vehicle_id = v.vehicle_id
                      AND w.status != 'cancelled'
                ) AS total_services_count,
                (
                    SELECT COALESCE(SUM(
                        CASE 
                            WHEN w.status = 'cancelled' OR i.status = 'cancelled' THEN 0
                            WHEN i.subtotal IS NOT NULL THEN (i.subtotal + COALESCE(i.tax_amount, 0))
                            ELSE ROUND((COALESCE(w.total_cost, 0) * ${taxMultParam}::numeric), ${decimalsParam}::int)
                        END
                    ), 0.00) 
                    FROM work_order_data w 
                    LEFT JOIN invoice_data i ON w.work_order_id = i.work_order_id
                    WHERE w.vehicle_id = v.vehicle_id
                      AND w.status != 'cancelled'
                ) AS total_spent,
                (
                    SELECT json_build_object(
                        'appointment_id', a.appointment_id,
                        'bay_id', a.bay_id,
                        'bay_name', wb.bay_name,
                        'appointment_date', TO_CHAR(a.appointment_date, 'YYYY-MM-DD'),
                        'start_time', TO_CHAR(a.start_time, 'HH24:MI'),
                        'end_time', TO_CHAR(a.end_time, 'HH24:MI'),
                        'service_type', a.service_type,
                        'status', a.status,
                        'work_order_id', a.work_order_id
                    )
                    FROM appointments a
                    LEFT JOIN workshop_bays wb ON a.bay_id = wb.bay_id
                    WHERE a.vehicle_id = v.vehicle_id
                      AND a.status NOT IN ('cancelled', 'completed', 'no_show')
                      AND (a.appointment_date > CURRENT_DATE OR (a.appointment_date = CURRENT_DATE AND a.end_time > CURRENT_TIME))
                    ORDER BY a.appointment_date ASC, a.start_time ASC
                    LIMIT 1
                ) AS upcoming_appointment,
                (
                    SELECT TO_CHAR(MAX(w.created_at), 'YYYY-MM-DD') 
                    FROM work_order_data w 
                    WHERE w.vehicle_id = v.vehicle_id
                      AND w.status != 'cancelled'
                ) AS last_service_date
            FROM vehicles v
            JOIN car_owners o ON v.owner_id = o.owner_id
            WHERE ${whereClause}
            ORDER BY v.created_at DESC, v.make ASC;
        `;
        const result = await pool.query(query, queryParams);

        const formatted = result.rows.map((row) => ({
            ...row,
            total_services_count: parseInt(row.total_services_count, 10) || 0,
            total_spent: fromCents(toCents(row.total_spent, currencyDecimals), currencyDecimals),
            has_active_order: Boolean(row.active_work_order_id),
            has_active_booking: Boolean(row.upcoming_appointment),
        }));

        await setCache(cacheKey, formatted, 180);

        res.json({ success: true, source: "postgres", count: formatted.length, data: formatted });
    } catch (err) {
        console.error("Error fetching owner vehicles:", err);
        res.status(500).json({ error: "Failed to fetch vehicles", details: err.message });
    }
});
// GET /api/vehicles/vin/:vin - Fast Lookup existing vehicle & owner by VIN for intake auto-fill (Admin and Staff only)
router.get("/vin/:vin", requireRole(["admin", "staff"]), async (req, res) => {
    const { vin } = req.params;
    const cleanVin = (vin || "").trim().toUpperCase();

    if (!cleanVin) {
        return res.status(400).json({ error: "VIN parameter is required." });
    }

    const cacheKey = `garage:cache:vehicle:vin:lookup:${cleanVin}`;

    try {
        const cached = await getCache(cacheKey);
        if (cached) {
            return res.json({ success: true, source: "redis", ...cached });
        }

        const query = `
            SELECT 
                v.vehicle_id,
                v.vin,
                v.make,
                v.model,
                v.year,
                v.license_plate,
                v.vehicle_type,
                v.created_at,
                o.owner_id,
                o.full_name AS owner_name,
                o.phone_number AS owner_phone,
                o.email_address AS owner_email,
                o.billing_address AS owner_address,
                o.is_vip
            FROM vehicles v
            JOIN car_owners o ON v.owner_id = o.owner_id
            WHERE UPPER(TRIM(v.vin)) = $1
            LIMIT 1;
        `;
        const result = await pool.query(query, [cleanVin]);

        if (result.rows.length === 0) {
            return res.json({ success: true, found: false, data: null });
        }

        const payload = { found: true, data: result.rows[0] };
        await setCache(cacheKey, payload, 600);
        return res.json({ success: true, source: "postgres", ...payload });
    } catch (err) {
        console.error("Error looking up vehicle by VIN:", err);
        return res.status(500).json({ error: "Database error during VIN lookup", details: err.message });
    }
});

// GET /api/vehicles/vin/:vin/history - Complete service history matched with VIN number
router.get("/vin/:vin/history", async (req, res) => {
    const { vin } = req.params;
    const cleanVin = (vin || "").trim().toUpperCase();
    const role = (req.user?.role || "").toLowerCase();
    const isOwner = role === "owner" || role === "car_owner";

    const cacheKey = `garage:cache:vehicle:vin:history:${cleanVin}`;

    try {
        const cached = await getCache(cacheKey);
        if (cached) {
            if (isOwner && (!req.user?.owner_id || cached.vehicle?.owner_id !== req.user.owner_id)) {
                return res.status(403).json({ error: "Access denied. You do not own this vehicle." });
            }
            return res.json({ success: true, source: "redis", data: cached });
        }

        // 1. Fetch Vehicle & Owner Information
        const vehicleQuery = `
            SELECT 
                v.*,
                o.owner_id,
                o.full_name AS owner_name,
                o.phone_number AS owner_phone,
                o.email_address AS owner_email,
                o.billing_address AS owner_address,
                o.is_vip
            FROM vehicles v
            JOIN car_owners o ON v.owner_id = o.owner_id
            WHERE UPPER(TRIM(v.vin)) = $1;
        `;
        const vehicleResult = await pool.query(vehicleQuery, [cleanVin]);

        if (vehicleResult.rows.length === 0) {
            return res.status(404).json({ error: `Vehicle with VIN ${cleanVin} not found in precision database.` });
        }

        const vehicle = vehicleResult.rows[0];

        // Restrict car owners to only their own vehicle service histories
        if (isOwner && (!req.user?.owner_id || vehicle.owner_id !== req.user.owner_id)) {
            return res.status(403).json({ error: "Access denied. You do not own this vehicle." });
        }

        const settings = await getWorkshopFinancialSettings(pool);
        const taxMultiplier = 1 + settings.tax_percentage / 100;
        const currencyDecimals = settings.currency_decimals;

        // 2. Fetch all Work Orders for this vehicle with invoice & tax resolution
        const workOrdersQuery = `
            SELECT 
                w.*,
                s.full_name AS assigned_staff_name,
                s.role AS assigned_staff_role,
                s.full_name AS lead_technician_name,
                sa.full_name AS service_advisor_name,
                i.invoice_id,
                i.subtotal AS invoice_subtotal,
                i.tax_amount AS invoice_tax,
                i.status AS invoice_status,
                CASE 
                    WHEN w.status = 'cancelled' OR i.status = 'cancelled' THEN 0
                    WHEN i.subtotal IS NOT NULL THEN (i.subtotal + COALESCE(i.tax_amount, 0))
                    ELSE ROUND((COALESCE(w.total_cost, 0) * $2::numeric), $3::int)
                END AS total_with_tax
            FROM work_order_data w
            LEFT JOIN staff_data s ON w.assigned_staff_id = s.staff_id
            LEFT JOIN staff_data sa ON w.service_advisor_id = sa.staff_id
            LEFT JOIN invoice_data i ON w.work_order_id = i.work_order_id
            WHERE w.vehicle_id = $1
            ORDER BY w.created_at DESC;
        `;
        const workOrdersResult = await pool.query(workOrdersQuery, [
            vehicle.vehicle_id,
            taxMultiplier,
            currencyDecimals,
        ]);
        const workOrders = workOrdersResult.rows;
        const workOrderIds = workOrders.map((w) => w.work_order_id);

        // 3. Batch fetch Line Items, Media, and Tasks (including vehicle-level tasks when no WOs exist)
        let itemsByOrder = {};
        let mediaByOrder = {};
        let tasksByOrder = {};

        const [batchItemsRes, batchMediaRes, batchTasksRes] = await Promise.all([
            workOrderIds.length > 0
                ? pool.query(
                    `SELECT wi.*, i.part_name, i.sku, i.category AS part_category 
                     FROM work_order_items wi 
                     LEFT JOIN inventory_data i ON wi.part_id = i.part_id 
                     WHERE wi.work_order_id = ANY($1) 
                     ORDER BY wi.item_id ASC;`,
                    [workOrderIds]
                )
                : Promise.resolve({ rows: [] }),
            workOrderIds.length > 0
                ? pool.query(
                    `SELECT * FROM work_order_media 
                     WHERE work_order_id = ANY($1) 
                     ORDER BY uploaded_at DESC;`,
                    [workOrderIds]
                )
                : Promise.resolve({ rows: [] }),
            pool
                .query(
                    `SELECT t.*, s.full_name AS assigned_staff_name 
                     FROM scheduled_tasks t 
                     LEFT JOIN staff_data s ON t.assigned_staff_id = s.staff_id 
                     WHERE t.work_order_id = ANY($1::text[]) OR t.vehicle_id = $2 
                     ORDER BY t.scheduled_date DESC;`,
                    [workOrderIds, vehicle.vehicle_id]
                )
                .catch(() => ({ rows: [] })),
        ]);

        for (const item of batchItemsRes.rows) {
            if (!itemsByOrder[item.work_order_id]) itemsByOrder[item.work_order_id] = [];
            itemsByOrder[item.work_order_id].push(item);
        }

        for (const media of batchMediaRes.rows) {
            if (!mediaByOrder[media.work_order_id]) mediaByOrder[media.work_order_id] = [];
            mediaByOrder[media.work_order_id].push(media);
        }

        for (const task of batchTasksRes.rows) {
            const targetKey = task.work_order_id || "vehicle_level";
            if (!tasksByOrder[targetKey]) tasksByOrder[targetKey] = [];
            tasksByOrder[targetKey].push(task);
        }

        // 4. Assemble enhanced work orders in-memory
        const enhancedWorkOrders = workOrders.map((wo) => {
            const items = itemsByOrder[wo.work_order_id] || [];
            const media = mediaByOrder[wo.work_order_id] || [];
            const tasks = tasksByOrder[wo.work_order_id] || [];

            const partsTotal = sumMonetary(
                items.filter((i) => i.item_type === "part").map((i) => i.total_price),
                currencyDecimals
            );

            const laborTotal = sumMonetary(
                items.filter((i) => i.item_type === "labor").map((i) => i.total_price),
                currencyDecimals
            );

            const resolvedTotalWithTax =
                wo.status === "cancelled" || wo.invoice_status === "cancelled"
                    ? 0
                    : fromCents(
                          wo.total_with_tax !== null && wo.total_with_tax !== undefined
                              ? toCents(wo.total_with_tax, currencyDecimals)
                              : Math.round(toCents(wo.total_cost || 0, currencyDecimals) * taxMultiplier),
                          currencyDecimals
                      );

            return {
                ...wo,
                total_with_tax: resolvedTotalWithTax,
                items,
                media,
                scheduled_tasks: tasks,
                partsTotal,
                laborTotal,
            };
        });

        // 5. Compute High-Level Metrics excluding cancelled work orders
        const nonCancelledOrders = enhancedWorkOrders.filter((wo) => wo.status !== "cancelled");
        const totalSpent = sumMonetary(
            nonCancelledOrders.map((wo) => wo.total_with_tax),
            currencyDecimals
        );
        const totalPartsReplaced = nonCancelledOrders.reduce(
            (sum, wo) => sum + wo.items.filter((i) => i.item_type === "part").length,
            0
        );
        const activeOrder = enhancedWorkOrders.find(
            (wo) => !["completed", "cancelled"].includes(wo.status)
        );

        const historyPayload = {
            vehicle,
            totalVisits: nonCancelledOrders.length,
            totalSpent,
            totalPartsReplaced,
            hasActiveOrder: Boolean(activeOrder),
            activeStatus: activeOrder ? activeOrder.status : "completed",
            lastServiceDate: nonCancelledOrders[0]?.created_at || vehicle.created_at,
            workOrders: enhancedWorkOrders,
            vehicleTasks: tasksByOrder.vehicle_level || [],
        };

        await setCache(cacheKey, historyPayload, 300);

        res.json({ success: true, source: "postgres", data: historyPayload });
    } catch (err) {
        console.error("Error fetching VIN service history:", err);
        res.status(500).json({ error: "Failed to fetch vehicle history", details: err.message });
    }
});

export default router;
