import express from "express";
import bcrypt from "bcrypt";
import crypto from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pool from "../db.js";
import { authenticateToken, requireSuperAdmin } from "../middleware/auth.js";
import { runWithTenant } from "../tenantContext.js";
import { saveLogoForPortfolio, inheritPortfolioLogo } from "../utils/portfolioLogo.js";
import { deleteCache, deleteCachePattern, setCache } from "../redis.js";
import { authLimiter } from "../middleware/rateLimiter.js";
import { checkPortalSlug, forgetPortalSlug, portalSlugDbError } from "../utils/portalSlug.js";
import { normalizePhone, normalizeEmail, companyCountry } from "../utils/loginIdentity.js";
import { readCompanyNumbers } from "../utils/companyNumbers.js";
import { readCompanyLogo } from "../utils/portfolioLogo.js";

const router = express.Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const slugify = (value) => String(value || "garage").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120) || "garage";

router.use(authenticateToken, requireSuperAdmin);

// A portfolio owner owns a company (portal address, logo, customers). Each
// garage is a workshop location inside that company with its own admin, team,
// work orders, stock and settings. Routes below that take :garageId use the
// location id; routes that take :companyId act on the company itself.
const ownedCompanies = async (ownerUserId) => (await pool.query(
    `SELECT company_id,display_name,legal_name,country_code,status,plan_code,created_at,portal_slug
     FROM companies WHERE owner_user_id=$1
     ORDER BY (portal_slug IS NULL), created_at, company_id`, [ownerUserId]
)).rows;

const getOwnedGarages = async (ownerUserId, garageId) => {
    const result = await pool.query(
        `SELECT l.location_id AS garage_id,l.location_id,l.location_name,l.address,l.phone,l.timezone,l.status AS location_status,l.created_at,
                c.company_id,c.display_name AS company_name,c.country_code,c.status,c.plan_code,c.portal_slug,
                admin.user_id AS admin_user_id,admin.login AS admin_email,admin.full_name AS admin_name,COALESCE(admin.active_admins,0)::int AS active_admins
         FROM workshop_locations l
         JOIN companies c ON c.company_id=l.company_id
         LEFT JOIN LATERAL (
            SELECT u.user_id,COALESCE(u.phone,u.email) AS login,COALESCE(u.full_name,'') AS full_name,
                   COUNT(*) OVER () AS active_admins
            FROM company_memberships m JOIN users u ON u.user_id=m.user_id
            WHERE m.company_id=l.company_id AND m.role='company_admin' AND m.is_active=TRUE AND m.location_id=l.location_id
            ORDER BY m.membership_id LIMIT 1
         ) admin ON TRUE
         WHERE c.owner_user_id=$1 AND l.status<>'closed' AND ($2::bigint IS NULL OR l.location_id=$2)
         ORDER BY l.location_id`,
        [ownerUserId, garageId || null]
    );
    return result.rows.map((row) => ({ ...row, display_name: row.location_name }));
};

// Garage figures: work orders, stock, team and invoices are counted for this
// garage only; customers and vehicles belong to the whole company.
const getGarageMetrics = async (companyId, locationId) => runWithTenant({ companyId, locationId, locationScope: "location", userId: null }, async () => {
    const [metrics, orders, parts] = await Promise.all([
        pool.query(`SELECT
            (SELECT COUNT(*)::int FROM work_order_data) AS work_orders,
            (SELECT COUNT(*)::int FROM work_order_data WHERE status::text NOT IN ('completed','cancelled')) AS active_work_orders,
            (SELECT COUNT(*)::int FROM inventory_data) AS part_types,
            (SELECT COALESCE(SUM(stock_quantity),0)::int FROM inventory_data) AS parts_in_stock,
            (SELECT COUNT(*)::int FROM inventory_data WHERE stock_quantity<=reorder_threshold) AS low_stock_parts,
            (SELECT COUNT(DISTINCT w.vehicle_id)::int FROM work_order_data w) AS vehicles,
            (SELECT COUNT(DISTINCT v.owner_id)::int FROM work_order_data w JOIN vehicles v ON v.vehicle_id=w.vehicle_id) AS customers,
            (SELECT COUNT(*)::int FROM company_memberships WHERE is_active=TRUE AND role IN ('staff','manager') AND location_id=$1) AS employees,
            (SELECT COUNT(*)::int FROM invoice_data WHERE status::text='paid') AS paid_invoices,
            (SELECT COALESCE(SUM(total_amount),0)::numeric(14,2) FROM invoice_data WHERE status::text='paid') AS paid_revenue,
            (SELECT currency_symbol FROM workshop_settings WHERE location_id=$1 LIMIT 1) AS currency_symbol`, [locationId]),
        pool.query(`SELECT w.work_order_id,w.status::text AS status,w.created_at,w.estimated_cost,w.total_cost,
                           v.make,v.model,v.license_plate
                    FROM work_order_data w LEFT JOIN vehicles v ON v.vehicle_id=w.vehicle_id
                    ORDER BY w.created_at DESC LIMIT 12`),
        pool.query(`SELECT part_id,sku,part_name,category,stock_quantity,reorder_threshold,unit_cost,selling_price
                    FROM inventory_data ORDER BY (stock_quantity<=reorder_threshold) DESC,stock_quantity ASC,part_name LIMIT 20`),
    ]);
    return { metrics: metrics.rows[0], recent_work_orders: orders.rows, inventory: parts.rows };
});

const parseId = (value) => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

router.get("/garages", async (req, res) => {
    try {
        const [companies, garages] = await Promise.all([ownedCompanies(req.user.user_id), getOwnedGarages(req.user.user_id, null)]);
        const rows = await Promise.all(garages.map(async (garage) => ({
            ...garage,
            ...(await getGarageMetrics(garage.company_id, garage.location_id)).metrics,
        })));
        return res.json({ success: true, portfolio: { user_id: req.user.user_id, company: companies[0] || null, companies, garages: rows } });
    } catch (error) {
        console.error("Garage owner portfolio load failed:", error.message);
        return res.status(500).json({ error: "Garage portfolio could not be loaded." });
    }
});

router.get("/garages/:garageId", async (req, res) => {
    const garageId = parseId(req.params.garageId);
    if (!garageId) return res.status(400).json({ error: "A valid garage ID is required." });
    try {
        const [garage] = await getOwnedGarages(req.user.user_id, garageId);
        if (!garage) return res.status(404).json({ error: "This garage is not part of your company." });
        const data = await getGarageMetrics(garage.company_id, garage.location_id);
        return res.json({ success: true, garage, ...data });
    } catch (error) {
        console.error("Garage owner detail load failed:", error.message);
        return res.status(500).json({ error: "Garage details could not be loaded." });
    }
});

const validateAdmin = (body, country) => {
    const name = typeof body?.admin_name === "string" ? body.admin_name.trim() : "";
    const password = typeof body?.admin_password === "string" ? body.admin_password : "";
    const phone = normalizePhone(typeof body?.admin_phone === "string" ? body.admin_phone : "", country);
    const rawEmail = typeof body?.admin_email === "string" ? body.admin_email.trim() : "";
    const email = rawEmail ? normalizeEmail(rawEmail) : null;
    if (name.length < 2 || name.length > 150) return { error: "Enter the administrator's name (2 to 150 characters)." };
    if (!phone) return { error: "Enter the administrator's phone number. Add the country code if it is not a local number." };
    if (!rawEmail) return { error: "Enter the administrator's email address." };
    if (!email) return { error: "That email address does not look right." };
    if (password.length < 10 || password.length > 72) return { error: "The password must be 10 to 72 characters." };
    return { name, phone, email, password };
};

const MAX_ADMINS_PER_GARAGE = 2;

// Creates the administrator's login, or brings back a person who was removed
// from this company before (same phone or email) with the new details.
const insertGarageAdmin = async (client, companyId, locationId, admin) => {
    const existing = await client.query(
        "SELECT user_id,phone,email FROM users WHERE phone=$1 OR LOWER(email)=$2", [admin.phone, admin.email]
    );
    if (existing.rowCount > 1) throw Object.assign(new Error("That phone number and that email belong to two different accounts."), { status: 409 });
    const passwordHash = await bcrypt.hash(admin.password, 12);
    if (existing.rowCount) {
        const person = existing.rows[0];
        const membership = await client.query(
            "SELECT membership_id,role,is_active,removed_at,location_id FROM company_memberships WHERE company_id=$1 AND user_id=$2", [companyId, person.user_id]
        );
        const row = membership.rows[0];
        if (!row || row.role !== "company_admin" || !row.removed_at) {
            const what = person.phone === admin.phone ? "phone number" : "email";
            if (row?.role === "owner") {
                throw Object.assign(new Error(`This ${what} is already used by the company owner's login. Enter a different ${what} for the administrator.`), { status: 409 });
            }
            const hint = row && row.role === "company_admin" && !row.is_active ? " They are a disabled administrator: enable them instead." : "";
            throw Object.assign(new Error(`An account with this ${what} already exists.${hint}`), { status: 409 });
        }
        await client.query(
            `UPDATE users SET phone=$1,email=$2,full_name=$3,password=$4,is_active=TRUE,updated_at=CURRENT_TIMESTAMP WHERE user_id=$5`,
            [admin.phone, admin.email, admin.name, passwordHash, person.user_id]
        );
        await client.query(
            "UPDATE company_memberships SET location_id=$1,is_active=TRUE,removed_at=NULL WHERE membership_id=$2", [locationId, row.membership_id]
        );
        return { user_id: person.user_id, email: admin.email, phone: admin.phone, restored: true };
    }
    const account = await client.query(
        `INSERT INTO users(email,phone,full_name,password,role,is_active,email_verified_at)
         VALUES($1,$2,$3,$4,'admin',TRUE,CURRENT_TIMESTAMP) RETURNING user_id,email,phone`, [admin.email,admin.phone,admin.name,passwordHash]
    );
    await client.query(
        `INSERT INTO company_memberships(company_id,location_id,user_id,role,is_default)
         VALUES($1,$2,$3,'company_admin',TRUE)`, [companyId,locationId,account.rows[0].user_id]
    );
    return account.rows[0];
};

const activeAdminCount = async (client, companyId, locationId) => (await client.query(
    "SELECT COUNT(*)::int AS n FROM company_memberships WHERE company_id=$1 AND location_id=$2 AND role='company_admin' AND is_active=TRUE",
    [companyId, locationId]
)).rows[0].n;

const adminAudit = (companyId, locationId, actorId, event, description, payload) =>
    runWithTenant({ companyId, locationId, userId: actorId }, () => pool.query(
        "INSERT INTO audit_logs(event_type,description,payload_json) VALUES($1,$2,$3::jsonb)",
        [event, description, JSON.stringify(payload)]
    )).catch((error) => console.error("Admin audit log failed:", error.message));

// Add a garage to the owner's company. It shares the company's name, logo,
// portal address and customers; it gets its own settings and bays.
router.post("/garages", async (req, res) => {
    const name = String(req.body?.location_name || "").trim();
    const tax = Number(req.body?.tax_percentage ?? 5);
    const currencyCode = String(req.body?.currency_code || "PKR").trim().toUpperCase();
    const currencySymbol = String(req.body?.currency_symbol || "Rs").trim();
    if (name.length < 2 || name.length > 180) return res.status(400).json({ error: "The garage name must be 2 to 180 characters.", field: "location_name" });
    if (!Number.isFinite(tax) || tax < 0 || tax > 100) return res.status(400).json({ error: "Tax rate must be between 0 and 100.", field: "tax_percentage" });
    if (!/^[A-Z]{3}$/.test(currencyCode)) return res.status(400).json({ error: "Currency code must be three letters, like PKR.", field: "currency_code" });
    if (!currencySymbol || currencySymbol.length > 8) return res.status(400).json({ error: "Enter a currency symbol, like Rs.", field: "currency_symbol" });
    const companies = await ownedCompanies(req.user.user_id);
    const requestedCompany = req.body?.company_id ? companies.find((c) => String(c.company_id) === String(req.body.company_id)) : companies[0];
    if (!requestedCompany) return res.status(404).json({ error: "Create your company first." });
    const companyId = requestedCompany.company_id;

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const duplicate = await client.query("SELECT 1 FROM workshop_locations WHERE company_id=$1 AND status<>'closed' AND LOWER(location_name)=LOWER($2)", [companyId, name]);
        if (duplicate.rowCount) { await client.query("ROLLBACK"); return res.status(409).json({ error: `You already have a garage called ${name}.`, field: "location_name" }); }
        const location = await client.query(
            `INSERT INTO workshop_locations(company_id,location_name,slug,address,phone,timezone,booking_email)
             VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING location_id`,
            [companyId,name,`${slugify(name)}-${crypto.randomBytes(2).toString("hex")}`,req.body?.address || null,req.body?.phone || null,req.body?.timezone || "Asia/Karachi",req.body?.booking_email || null]
        );
        const locationId = location.rows[0].location_id;
        await client.query("SELECT set_config('app.company_id',$1,true),set_config('app.location_id',$2,true),set_config('app.user_id',$3,true),set_config('app.location_scope','location',true)",[String(companyId),String(locationId),String(req.user.user_id)]);
        await client.query(
            `INSERT INTO workshop_settings(company_id,location_id,tax_percentage,currency_code,currency_symbol,currency_decimals,workshop_name)
             VALUES($1,$2,$3,$4,$5,2,$6)`,
            [companyId,locationId,tax,currencyCode,currencySymbol,name]
        );
        await client.query(
            `INSERT INTO workshop_bays(company_id,location_id,bay_id,bay_name)
             VALUES($1,$2,'B1','Bay 1'),($1,$2,'B2','Bay 2'),($1,$2,'B3','Bay 3')
             ON CONFLICT(company_id,location_id,bay_id) DO NOTHING`, [companyId,locationId]
        );
        await client.query("COMMIT");
        return res.status(201).json({ success: true, garage: { garage_id: locationId, location_id: locationId, company_id: companyId, display_name: name, portal_slug: requestedCompany.portal_slug, admin_email: null } });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Garage creation failed:", error.message);
        return res.status(error.status || 500).json({ error: error.status ? error.message : "The garage could not be created." });
    } finally {
        client.release();
    }
});

// Garage administrators: up to two active at a time. The owner can add,
// disable (blocks sign-in at once, keeps the account), enable, replace (new
// admin in, old one disabled, in one step), reset a password, or remove.
// Removed admins keep their history in the records but are no longer listed.
const loadGarageForAdmin = async (req, res) => {
    const garageId = parseId(req.params.garageId);
    if (!garageId) { res.status(400).json({ error: "A valid garage ID is required." }); return null; }
    const [garage] = await getOwnedGarages(req.user.user_id, garageId);
    if (!garage) { res.status(404).json({ error: "This garage is not part of your company." }); return null; }
    return garage;
};

router.get("/garages/:garageId/admins", async (req, res) => {
    try {
        const garage = await loadGarageForAdmin(req, res);
        if (!garage) return;
        const admins = await pool.query(
            `SELECT u.user_id,COALESCE(u.full_name,'') AS full_name,u.phone,u.email,u.last_login,m.is_active,m.created_at
             FROM company_memberships m JOIN users u ON u.user_id=m.user_id
             WHERE m.company_id=$1 AND m.location_id=$2 AND m.role='company_admin' AND m.removed_at IS NULL
             ORDER BY m.is_active DESC,m.membership_id`, [garage.company_id, garage.location_id]
        );
        return res.json({ success: true, max_admins: MAX_ADMINS_PER_GARAGE, admins: admins.rows });
    } catch (error) {
        console.error("Garage admins load failed:", error.message);
        return res.status(500).json({ error: "The administrators could not be loaded." });
    }
});

router.post("/garages/:garageId/admin", async (req, res) => {
    const garage = await loadGarageForAdmin(req, res);
    if (!garage) return;
    const admin = validateAdmin(req.body, await companyCountry(garage.company_id));
    if (admin.error) return res.status(400).json({ error: admin.error });
    const replaceId = req.body?.replace_user_id ? Number(req.body.replace_user_id) : null;
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        // Serialise admin changes for this garage so the limit holds.
        await client.query("SELECT 1 FROM workshop_locations WHERE location_id=$1 FOR UPDATE", [garage.location_id]);
        if (replaceId) {
            const replaced = await client.query(
                `UPDATE company_memberships SET is_active=FALSE WHERE company_id=$1 AND location_id=$2 AND user_id=$3
                 AND role='company_admin' AND removed_at IS NULL RETURNING user_id`, [garage.company_id, garage.location_id, replaceId]
            );
            if (!replaced.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "The administrator to replace was not found in this garage." }); }
        }
        if (await activeAdminCount(client, garage.company_id, garage.location_id) >= MAX_ADMINS_PER_GARAGE) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: `A garage can have ${MAX_ADMINS_PER_GARAGE} active administrators. Disable, remove or replace one first.` });
        }
        const account = await insertGarageAdmin(client, garage.company_id, garage.location_id, admin);
        await client.query("COMMIT");
        adminAudit(garage.company_id, garage.location_id, req.user.user_id, replaceId ? "GARAGE_ADMIN_REPLACED" : "GARAGE_ADMIN_ADDED",
            replaceId ? "Owner replaced a garage administrator" : "Owner added a garage administrator",
            { garage_id: garage.location_id, user_id: account.user_id, replaced_user_id: replaceId });
        return res.status(201).json({ success: true, admin_email: account.email, admin_phone: account.phone, admin_login: account.phone || account.email, restored: Boolean(account.restored) });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        return res.status(error.status || 500).json({ error: error.status ? error.message : "Garage administrator could not be created." });
    } finally {
        client.release();
    }
});

router.patch("/garages/:garageId/admins/:userId", async (req, res) => {
    const garage = await loadGarageForAdmin(req, res);
    if (!garage) return;
    const userId = parseId(req.params.userId);
    if (!userId) return res.status(400).json({ error: "A valid administrator is required." });
    if (typeof req.body?.is_active !== "boolean") return res.status(400).json({ error: "Say whether the administrator should be active (true or false)." });
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await client.query("SELECT 1 FROM workshop_locations WHERE location_id=$1 FOR UPDATE", [garage.location_id]);
        if (req.body.is_active && await activeAdminCount(client, garage.company_id, garage.location_id) >= MAX_ADMINS_PER_GARAGE) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: `This garage already has ${MAX_ADMINS_PER_GARAGE} active administrators. Disable or remove one first.` });
        }
        const updated = await client.query(
            `UPDATE company_memberships SET is_active=$1 WHERE company_id=$2 AND location_id=$3 AND user_id=$4
             AND role='company_admin' AND removed_at IS NULL RETURNING user_id`, [req.body.is_active, garage.company_id, garage.location_id, userId]
        );
        if (!updated.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "That administrator is not in this garage." }); }
        if (req.body.is_active) await client.query("UPDATE users SET is_active=TRUE WHERE user_id=$1", [userId]);
        await client.query("COMMIT");
        adminAudit(garage.company_id, garage.location_id, req.user.user_id, req.body.is_active ? "GARAGE_ADMIN_ENABLED" : "GARAGE_ADMIN_DISABLED",
            req.body.is_active ? "Owner enabled a garage administrator" : "Owner disabled a garage administrator", { garage_id: garage.location_id, user_id: userId });
        return res.json({ success: true });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Garage admin update failed:", error.message);
        return res.status(500).json({ error: "The administrator could not be updated." });
    } finally {
        client.release();
    }
});

router.post("/garages/:garageId/admins/:userId/password", async (req, res) => {
    const garage = await loadGarageForAdmin(req, res);
    if (!garage) return;
    const userId = parseId(req.params.userId);
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!userId) return res.status(400).json({ error: "A valid administrator is required." });
    if (password.length < 10 || password.length > 72) return res.status(400).json({ error: "The password must be 10 to 72 characters." });
    try {
        const member = await pool.query(
            `SELECT 1 FROM company_memberships WHERE company_id=$1 AND location_id=$2 AND user_id=$3 AND role='company_admin' AND removed_at IS NULL`,
            [garage.company_id, garage.location_id, userId]
        );
        if (!member.rowCount) return res.status(404).json({ error: "That administrator is not in this garage." });
        await pool.query("UPDATE users SET password=$1,updated_at=CURRENT_TIMESTAMP WHERE user_id=$2", [await bcrypt.hash(password, 12), userId]);
        // Signs the admin out of sessions opened with the old password.
        await setCache(`garage:user_pw_changed:${userId}`, Date.now(), 7 * 24 * 60 * 60);
        adminAudit(garage.company_id, garage.location_id, req.user.user_id, "GARAGE_ADMIN_PASSWORD_RESET", "Owner reset a garage administrator's password", { garage_id: garage.location_id, user_id: userId });
        return res.json({ success: true });
    } catch (error) {
        console.error("Garage admin password reset failed:", error.message);
        return res.status(500).json({ error: "The password could not be changed." });
    }
});

router.delete("/garages/:garageId/admins/:userId", async (req, res) => {
    const garage = await loadGarageForAdmin(req, res);
    if (!garage) return;
    const userId = parseId(req.params.userId);
    if (!userId) return res.status(400).json({ error: "A valid administrator is required." });
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const removed = await client.query(
            `UPDATE company_memberships SET is_active=FALSE,removed_at=CURRENT_TIMESTAMP WHERE company_id=$1 AND location_id=$2 AND user_id=$3
             AND role='company_admin' AND removed_at IS NULL RETURNING user_id`, [garage.company_id, garage.location_id, userId]
        );
        if (!removed.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "That administrator is not in this garage." }); }
        // No other active access anywhere: the login itself is switched off.
        const elsewhere = await client.query("SELECT 1 FROM company_memberships WHERE user_id=$1 AND is_active=TRUE LIMIT 1", [userId]);
        if (!elsewhere.rowCount) await client.query("UPDATE users SET is_active=FALSE,updated_at=CURRENT_TIMESTAMP WHERE user_id=$1", [userId]);
        await client.query("COMMIT");
        adminAudit(garage.company_id, garage.location_id, req.user.user_id, "GARAGE_ADMIN_REMOVED", "Owner removed a garage administrator", { garage_id: garage.location_id, user_id: userId });
        return res.json({ success: true });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Garage admin removal failed:", error.message);
        return res.status(500).json({ error: "The administrator could not be removed." });
    } finally {
        client.release();
    }
});

// Deleting a garage. It is closed rather than erased: gone from the app, its
// admins and staff signed out, but invoices, customers' history and past
// reports keep its records. It must have no work in progress, and a company
// always keeps at least one garage.
const garageDeletionCheck = async (db, garage) => {
    const row = (await db.query(
        `SELECT
            (SELECT COUNT(*)::int FROM workshop_locations WHERE company_id=$1 AND status<>'closed') AS garages,
            (SELECT COUNT(*)::int FROM work_order_data WHERE location_id=$2 AND status::text NOT IN ('completed','cancelled')) AS open_work_orders,
            (SELECT COUNT(*)::int FROM appointments a JOIN workshop_locations l ON l.location_id=a.location_id
              WHERE a.location_id=$2 AND (a.status='in_bay' OR (a.status='confirmed' AND a.appointment_date >= (NOW() AT TIME ZONE l.timezone)::date))) AS upcoming_bookings,
            (SELECT COUNT(*)::int FROM invoice_data WHERE location_id=$2 AND status::text IN ('pending','overdue')) AS unpaid_invoices,
            (SELECT COALESCE(SUM(stock_quantity),0)::int FROM inventory_data WHERE location_id=$2) AS parts_in_stock,
            (SELECT COUNT(*)::int FROM company_memberships m JOIN users u ON u.user_id=m.user_id AND u.is_active WHERE m.company_id=$1 AND m.location_id=$2 AND m.is_active AND m.role='company_admin') AS admins,
            (SELECT COUNT(*)::int FROM company_memberships m JOIN users u ON u.user_id=m.user_id AND u.is_active WHERE m.company_id=$1 AND m.location_id=$2 AND m.is_active AND m.role IN ('staff','manager')) AS staff`,
        [garage.company_id, garage.location_id]
    )).rows[0];
    const blockers = [];
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    if (row.garages <= 1) blockers.push("This is your company's only garage. Add another garage before deleting it.");
    if (row.open_work_orders) blockers.push(`${count(row.open_work_orders, "work order is", "work orders are")} still open. Complete or cancel ${row.open_work_orders === 1 ? "it" : "them"} first.`);
    if (row.upcoming_bookings) blockers.push(`${count(row.upcoming_bookings, "booking is", "bookings are")} still coming up. Complete or cancel ${row.upcoming_bookings === 1 ? "it" : "them"} first.`);
    return { ...row, blockers, can_delete: blockers.length === 0 };
};
const asOwnerOf = (garage, userId, fn) => runWithTenant({ companyId: garage.company_id, locationId: garage.location_id, locationScope: "company", userId }, fn);

router.get("/garages/:garageId/deletion", async (req, res) => {
    try {
        const garage = await loadGarageForAdmin(req, res);
        if (!garage) return undefined;
        const check = await asOwnerOf(garage, req.user.user_id, () => garageDeletionCheck(pool, garage));
        return res.json({ success: true, garage_id: garage.location_id, garage_name: garage.location_name, ...check });
    } catch (error) {
        console.error("Garage deletion check failed:", error.message);
        return res.status(500).json({ error: "This garage could not be checked. Try again." });
    }
});

router.delete("/garages/:garageId", authLimiter, async (req, res) => {
    try {
        const garage = await loadGarageForAdmin(req, res);
        if (!garage) return undefined;
        if (String(req.body?.confirm_name || "").trim() !== garage.location_name.trim()) {
            return res.status(400).json({ error: "The name does not match. Type the garage's name exactly as shown.", field: "confirm_name" });
        }
        const password = typeof req.body?.password === "string" ? req.body.password : "";
        const account = (await pool.query("SELECT password FROM users WHERE user_id=$1", [req.user.user_id])).rows[0];
        if (!password || password.length > 72 || !account || !await bcrypt.compare(password, account.password)) {
            return res.status(403).json({ error: "That password is not right. Enter the password you sign in with.", field: "password" });
        }
        const result = await asOwnerOf(garage, req.user.user_id, async () => {
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                // Lock the company's garages: no new work can be added to this one while it
                // is checked, and two garages cannot be deleted at once down to none.
                await client.query("SELECT 1 FROM workshop_locations WHERE company_id=$1 ORDER BY location_id FOR UPDATE", [garage.company_id]);
                const check = await garageDeletionCheck(client, garage);
                const closed = check.can_delete ? await client.query(
                    "UPDATE workshop_locations SET status='closed',closed_at=CURRENT_TIMESTAMP,closed_by=$3,updated_at=CURRENT_TIMESTAMP WHERE company_id=$1 AND location_id=$2 AND status<>'closed' RETURNING 1",
                    [garage.company_id, garage.location_id, req.user.user_id]
                ) : { rowCount: 0 };
                if (!closed.rowCount) { await client.query("ROLLBACK"); return { check }; }
                const team = (await client.query(
                    `UPDATE company_memberships SET is_active=FALSE,removed_at=CASE WHEN role='company_admin' THEN COALESCE(removed_at,CURRENT_TIMESTAMP) ELSE removed_at END
                     WHERE company_id=$1 AND location_id=$2 AND role IN ('company_admin','staff','manager') RETURNING user_id`, [garage.company_id, garage.location_id]
                )).rows.map((m) => m.user_id);
                // People with no access anywhere else cannot sign in any more.
                const off = (await client.query(
                    `UPDATE users u SET is_active=FALSE,updated_at=CURRENT_TIMESTAMP WHERE u.user_id=ANY($1::int[])
                     AND NOT EXISTS (SELECT 1 FROM company_memberships m WHERE m.user_id=u.user_id AND m.is_active)
                     AND NOT EXISTS (SELECT 1 FROM platform_admins p WHERE p.user_id=u.user_id AND p.is_active) RETURNING u.user_id`, [team]
                )).rows.map((u) => u.user_id);
                await client.query(
                    `UPDATE staff_data s SET is_active=FALSE WHERE s.location_id=$1 AND s.is_active
                     AND NOT EXISTS (SELECT 1 FROM users u WHERE u.staff_id=s.staff_id AND u.is_active)`, [garage.location_id]
                );
                await client.query("COMMIT");
                return { check, done: true, off };
            } catch (error) {
                await client.query("ROLLBACK").catch(() => {});
                throw error;
            } finally {
                client.release();
            }
        });
        if (!result.done) return res.status(409).json({ error: result.check.blockers.join(" ") || "This garage is already deleted.", ...result.check });
        await Promise.all(result.off.map((id) => deleteCache(`garage:user_active:${id}`))).catch(() => {});
        await runWithTenant({ companyId: garage.company_id, locationId: garage.location_id, userId: req.user.user_id }, () => deleteCachePattern("garage:cache:*")).catch(() => {});
        if (garage.portal_slug) forgetPortalSlug(garage.portal_slug);
        adminAudit(garage.company_id, garage.location_id, req.user.user_id, "GARAGE_DELETED", `Owner deleted the garage ${garage.location_name}`,
            { garage_id: garage.location_id, signed_out: result.off, unpaid_invoices: result.check.unpaid_invoices });
        return res.json({ success: true, garage_id: garage.location_id });
    } catch (error) {
        console.error("Garage deletion failed:", error.message);
        return res.status(500).json({ error: "The garage could not be deleted. Nothing was changed." });
    }
});

const getOwnedCompanyProfile = async (ownerUserId, companyId) => {
    const result = await pool.query(
        `SELECT company_id,display_name,legal_name,country_code,support_email,support_phone,website,
                tax_identifier,vat_number,cr_number,brand_color,logo_path,status,plan_code,created_at,portal_slug
         FROM companies WHERE company_id=$1 AND owner_user_id=$2`,
        [companyId, ownerUserId]
    );
    return result.rows[0] || null;
};

router.get("/garages/:companyId/profile", async (req, res) => {
    const companyId = Number(req.params.companyId);
    if (!Number.isSafeInteger(companyId) || companyId < 1) return res.status(400).json({ error: "A valid garage ID is required." });
    try {
        const company = await getOwnedCompanyProfile(req.user.user_id, companyId);
        if (!company) return res.status(404).json({ error: "This garage is not part of your portfolio." });
        const locations = await pool.query(
            `SELECT location_id,location_name,slug,address,phone,timezone,booking_email,status,created_at
             FROM workshop_locations WHERE company_id=$1 AND status<>'closed' ORDER BY location_id`, [companyId]
        );
        return res.json({ success: true, company, locations: locations.rows });
    } catch (error) {
        console.error("Garage company profile load failed:", error.message);
        return res.status(500).json({ error: "Garage profile could not be loaded." });
    }
});

router.patch("/garages/:companyId/profile", async (req, res) => {
    const companyId = Number(req.params.companyId);
    if (!Number.isSafeInteger(companyId) || companyId < 1) return res.status(400).json({ error: "A valid garage ID is required." });
    const { display_name, legal_name, country_code, support_email, support_phone, website, brand_color } = req.body || {};
    const numbers = readCompanyNumbers(req.body);
    if (numbers.error) return res.status(400).json({ error: numbers.error, field: numbers.field });
    if (typeof display_name !== "string" || display_name.trim().length < 2 || display_name.trim().length > 180) {
        return res.status(400).json({ error: "A garage display name between 2 and 180 characters is required." });
    }
    if (brand_color != null && !/^#[0-9a-fA-F]{6}$/.test(brand_color)) return res.status(400).json({ error: "Brand color must be a six digit hex color." });
    try {
        const result = await pool.query(
            `UPDATE companies SET display_name=$1,legal_name=$2,country_code=$3,support_email=$4,
             support_phone=$5,website=$6,tax_identifier=$7,vat_number=$7,cr_number=$11,brand_color=$8,updated_at=CURRENT_TIMESTAMP
             WHERE company_id=$9 AND owner_user_id=$10
             RETURNING company_id,display_name,legal_name,country_code,support_email,support_phone,website,tax_identifier,vat_number,cr_number,brand_color,logo_path,status,plan_code,portal_slug`,
            [display_name.trim(), typeof legal_name === "string" && legal_name.trim() ? legal_name.trim() : display_name.trim(), country_code ? String(country_code).trim().slice(0, 2).toUpperCase() : null, support_email || null, support_phone || null, website || null, numbers.vat_number, brand_color || null, companyId, req.user.user_id, numbers.cr_number]
        );
        if (!result.rowCount) return res.status(404).json({ error: "This garage is not part of your portfolio." });
        await runWithTenant({ companyId, locationId: null, userId: req.user.user_id }, async () => {
            await pool.query("INSERT INTO audit_logs(event_type,description,payload_json) VALUES('COMPANY_PROFILE_UPDATED','Garage owner updated company settings',$1::jsonb)", [JSON.stringify({ company_id: companyId, fields: Object.keys(req.body || {}) })]);
            // Invoices print the company's name and numbers.
            await deleteCachePattern("garage:cache:invoice*");
            await deleteCachePattern("garage:cache:settings:*");
        });
        return res.json({ success: true, company: result.rows[0] });
    } catch (error) {
        console.error("Garage company profile update failed:", error.message);
        return res.status(500).json({ error: "Garage profile could not be updated." });
    }
});

router.post("/garages/:companyId/locations", async (req, res) => {
    const companyId = Number(req.params.companyId);
    if (!Number.isSafeInteger(companyId) || companyId < 1) return res.status(400).json({ error: "A valid garage ID is required." });
    const name = String(req.body?.location_name || "").trim();
    if (name.length < 2 || name.length > 180) return res.status(400).json({ error: "Location name must contain 2 to 180 characters." });
    try {
        if (!await getOwnedCompanyProfile(req.user.user_id, companyId)) return res.status(404).json({ error: "This garage is not part of your portfolio." });
        const location = await pool.query(
            `INSERT INTO workshop_locations(company_id,location_name,slug,address,phone,timezone,booking_email)
             VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING location_id,location_name,slug,address,phone,timezone,booking_email,status,created_at`,
            [companyId, name, `${slugify(name)}-${crypto.randomBytes(2).toString("hex")}`, req.body.address || null, req.body.phone || null, req.body.timezone || "UTC", req.body.booking_email || null]
        );
        await runWithTenant({ companyId, locationId: location.rows[0].location_id, userId: req.user.user_id }, async () => {
            await pool.query(
                `INSERT INTO workshop_settings(company_id,location_id,tax_percentage,currency_code,currency_symbol,currency_decimals,workshop_name)
                 SELECT $1,$2,tax_percentage,currency_code,currency_symbol,currency_decimals,$3
                 FROM workshop_settings WHERE company_id=$1 ORDER BY location_id LIMIT 1`,
                [companyId, location.rows[0].location_id, name]
            );
        });
        return res.status(201).json({ success: true, location: location.rows[0] });
    } catch (error) {
        console.error("Garage location creation failed:", error.message);
        return res.status(500).json({ error: "Workshop location could not be added." });
    }
});

router.put("/garages/:companyId/portal-slug", async (req, res) => {
    const companyId = Number(req.params.companyId);
    if (!Number.isSafeInteger(companyId) || companyId < 1) return res.status(400).json({ error: "A valid garage ID is required." });
    try {
        const company = await getOwnedCompanyProfile(req.user.user_id, companyId);
        if (!company) return res.status(404).json({ error: "This garage is not part of your portfolio." });
        if (company.portal_slug) return res.status(409).json({ error: "This garage's portal address is already set and cannot be changed." });
        const portal = await checkPortalSlug(req.body?.portal_slug);
        if (portal.error) return res.status(portal.status).json({ error: portal.error });
        const result = await pool.query(
            "UPDATE companies SET portal_slug=$1,updated_at=CURRENT_TIMESTAMP WHERE company_id=$2 AND owner_user_id=$3 AND portal_slug IS NULL RETURNING portal_slug",
            [portal.slug, companyId, req.user.user_id]
        );
        if (!result.rowCount) return res.status(409).json({ error: "This garage's portal address is already set and cannot be changed." });
        forgetPortalSlug(portal.slug);
        return res.json({ success: true, portal_slug: result.rows[0].portal_slug });
    } catch (error) {
        const slugError = portalSlugDbError(error);
        if (slugError) return res.status(slugError.status).json({ error: slugError.error });
        console.error("Portal address update failed:", error.message);
        return res.status(500).json({ error: "The portal address could not be saved." });
    }
});

router.post("/garages/:companyId/logo", async (req, res) => {
    const companyId = Number(req.params.companyId);
    if (!Number.isSafeInteger(companyId) || companyId < 1) return res.status(400).json({ error: "A valid garage ID is required." });
    const dataUrl = String(req.body?.image_data || "");
    const match = dataUrl.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return res.status(400).json({ error: "Choose a PNG, JPEG, or WebP image." });
    const bytes = Buffer.from(match[2], "base64");
    if (!bytes.length || bytes.length > 2 * 1024 * 1024) return res.status(400).json({ error: "Logo files must be smaller than 2 MB." });
    const valid = match[1] === "png" ? bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
        : match[1] === "jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
        : bytes.subarray(0,4).toString("ascii") === "RIFF" && bytes.subarray(8,12).toString("ascii") === "WEBP";
    if (!valid) return res.status(400).json({ error: "The image content does not match its file type." });
    const extension = match[1] === "jpeg" ? "jpg" : match[1];
    try {
        if (!await getOwnedCompanyProfile(req.user.user_id, companyId)) return res.status(404).json({ error: "This garage is not part of your portfolio." });
        const saved = await saveLogoForPortfolio(req.user.user_id, bytes, extension);
        await deleteCachePattern("garage:cache:settings:*").catch(() => {});
        return res.json({ success: true, logo_path: `uploads/companies/${companyId}/${saved.fileName}`, applied_to: saved.companyIds });
    } catch (error) {
        console.error("Garage logo upload failed:", error.message);
        return res.status(500).json({ error: "Garage logo could not be saved." });
    }
});

router.get("/garages/:companyId/logo", async (req, res) => {
    const companyId = Number(req.params.companyId);
    if (!Number.isSafeInteger(companyId) || companyId < 1) return res.status(400).json({ error: "A valid garage ID is required." });
    try {
        const company = await getOwnedCompanyProfile(req.user.user_id, companyId);
        if (!company?.logo_path || !company.logo_path.startsWith(`uploads/companies/${companyId}/`)) return res.status(404).json({ error: "No logo is available for this garage." });
        const absolutePath = path.resolve(__dirname, "..", company.logo_path);
        const allowedRoot = path.resolve(__dirname, "..", "uploads", "companies", String(companyId)) + path.sep;
        if (!absolutePath.startsWith(allowedRoot)) return res.status(404).json({ error: "Garage logo not found." });
        const image = await readCompanyLogo(companyId, company.logo_path);
        if (!image) return res.status(404).json({ error: "Logo not found." });
        const extension = path.extname(absolutePath).toLowerCase();
        res.setHeader("Content-Type", extension === ".png" ? "image/png" : extension === ".webp" ? "image/webp" : "image/jpeg");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-cache");
        return res.send(image);
    } catch (error) {
        if (error.code === "ENOENT") return res.status(404).json({ error: "Garage logo not found." });
        console.error("Garage logo read failed:", error.message);
        return res.status(500).json({ error: "Garage logo could not be loaded." });
    }
});

export default router;
