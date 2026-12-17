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
        // Cars the customer removed from their account stay on the garage's side only.
        if (isOwner) whereClause += " AND v.owner_removed_at IS NULL";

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
// Same body types the intake form offers (frontend utils/vehicleVisuals.js).
const VEHICLE_TYPES = ["Sedan", "SUV", "Sports car", "Pickup truck", "Van", "Micro car"];

// POST /api/owner/vehicles - a customer adds their own car (same details the
// garage asks for at intake). It is linked to their account, so when the garage
// types its VIN at intake the customer's details fill in by themselves.
router.post("/vehicles", requireRole(["owner"]), async (req, res) => {
    const ownerId = req.user?.owner_id;
    if (!ownerId) return res.status(403).json({ error: "This login is not linked to a customer profile." });
    const body = req.body || {};
    const text = (value) => (typeof value === "string" ? value.trim() : "");
    const vin = text(body.vin).toUpperCase().replace(/\s+/g, "");
    const make = text(body.make);
    const model = text(body.model);
    const plate = text(body.license_plate ?? body.licensePlate).toUpperCase();
    const year = Number(body.year);
    const rawType = text(body.vehicle_type ?? body.vehicleType);
    const vehicleType = VEHICLE_TYPES.find((t) => t.toLowerCase() === rawType.toLowerCase()) || "Sedan";
    if (!/^[A-Z0-9]{5,17}$/.test(vin)) return res.status(400).json({ error: "Enter the VIN (chassis number): 5 to 17 letters and digits.", field: "vin" });
    if (!make || make.length > 60) return res.status(400).json({ error: "Enter the make, for example Toyota.", field: "make" });
    if (!model || model.length > 60) return res.status(400).json({ error: "Enter the model, for example Corolla.", field: "model" });
    if (!Number.isInteger(year) || year < 1900 || year > new Date().getFullYear() + 1) return res.status(400).json({ error: "Enter the year the car was made.", field: "year" });
    if (!plate || plate.length > 20) return res.status(400).json({ error: "Enter the number plate.", field: "license_plate" });

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const existing = await client.query("SELECT vehicle_id, owner_id, owner_removed_at FROM vehicles WHERE UPPER(vin)=$1 FOR UPDATE", [vin]);
        let vehicle;
        if (existing.rowCount) {
            const row = existing.rows[0];
            if (row.owner_id !== ownerId) {
                await client.query("ROLLBACK");
                // Do not reveal who the car belongs to.
                return res.status(409).json({ error: "This VIN is already registered with the garage under another customer. Ask the garage to transfer it to you.", field: "vin" });
            }
            if (!row.owner_removed_at) {
                await client.query("ROLLBACK");
                return res.status(409).json({ error: "This car is already on your account.", field: "vin" });
            }
            // A car the customer removed earlier comes back with its history.
            vehicle = (await client.query(
                `UPDATE vehicles SET make=$1, model=$2, year=$3, license_plate=$4, vehicle_type=$5, owner_removed_at=NULL
                 WHERE vehicle_id=$6 RETURNING vehicle_id, vin, make, model, year, license_plate, vehicle_type`,
                [make, model, year, plate, vehicleType, row.vehicle_id]
            )).rows[0];
        } else {
            vehicle = (await client.query(
                // No garage yet: the customer added it themselves (location_id stays empty).
                `INSERT INTO vehicles (owner_id, vin, make, model, year, license_plate, vehicle_type, location_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,NULL) RETURNING vehicle_id, vin, make, model, year, license_plate, vehicle_type`,
                [ownerId, vin, make, model, year, plate, vehicleType]
            )).rows[0];
        }
        await client.query("COMMIT");
        await Promise.all([
            deleteCachePattern("garage:cache:owner:vehicles:*"),
            deleteCachePattern("garage:cache:vehicle:*"),
            deleteCachePattern("garage:cache:owner:details:*"),
            deleteCachePattern("garage:cache:owners:*"),
        ]);
        return res.status(201).json({ success: true, message: `${vehicle.year} ${vehicle.make} ${vehicle.model} added to your cars.`, data: vehicle });
    } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        if (err.code === "23505") return res.status(409).json({ error: "This VIN is already registered with the garage.", field: "vin" });
        console.error("Customer vehicle add failed:", err.message);
        return res.status(500).json({ error: "The car could not be added." });
    } finally {
        client.release();
    }
});

// DELETE /api/owner/vehicles/:vehicleId - a customer removes a car from their
// account. A car with no history is deleted; one with service history is
// hidden from the customer but kept on the garage's records.
router.delete("/vehicles/:vehicleId", requireRole(["owner"]), async (req, res) => {
    const ownerId = req.user?.owner_id;
    if (!ownerId) return res.status(403).json({ error: "This login is not linked to a customer profile." });
    const vehicleId = String(req.params.vehicleId || "").trim();
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const found = await client.query(
            "SELECT vehicle_id, make, model, year FROM vehicles WHERE vehicle_id=$1 AND owner_id=$2 AND owner_removed_at IS NULL FOR UPDATE",
            [vehicleId, ownerId]
        );
        if (!found.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "That car is not on your account." }); }
        const openJob = await client.query(
            "SELECT 1 FROM work_order_data WHERE vehicle_id=$1 AND status::text NOT IN ('completed','cancelled','delivered') LIMIT 1", [vehicleId]
        );
        if (openJob.rowCount) { await client.query("ROLLBACK"); return res.status(409).json({ error: "This car is in the workshop right now. You can remove it after the job is finished." }); }
        const upcoming = await client.query(
            `SELECT 1 FROM appointments WHERE vehicle_id=$1 AND status::text NOT IN ('cancelled','completed','no_show')
             AND appointment_date >= CURRENT_DATE LIMIT 1`, [vehicleId]
        );
        if (upcoming.rowCount) { await client.query("ROLLBACK"); return res.status(409).json({ error: "This car has an upcoming booking. Cancel the booking first, then remove the car." }); }
        const history = await client.query("SELECT 1 FROM work_order_data WHERE vehicle_id=$1 LIMIT 1", [vehicleId]);
        let mode;
        if (history.rowCount) {
            await client.query("UPDATE vehicles SET owner_removed_at=CURRENT_TIMESTAMP WHERE vehicle_id=$1", [vehicleId]);
            mode = "hidden";
        } else {
            await client.query("DELETE FROM vehicles WHERE vehicle_id=$1", [vehicleId]);
            mode = "deleted";
        }
        await client.query("COMMIT");
        await Promise.all([
            deleteCachePattern("garage:cache:owner:vehicles:*"),
            deleteCachePattern("garage:cache:vehicle:*"),
            deleteCachePattern("garage:cache:owner:details:*"),
            deleteCachePattern("garage:cache:owners:*"),
        ]);
        const car = found.rows[0];
        return res.json({ success: true, mode, message: `${car.year} ${car.make} ${car.model} removed from your cars.` });
    } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Customer vehicle removal failed:", err.message);
        return res.status(500).json({ error: "The car could not be removed." });
    } finally {
        client.release();
    }
});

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
