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
import { deleteCachePattern } from "../redis.js";
import { checkPortalSlug, forgetPortalSlug, portalSlugDbError } from "../utils/portalSlug.js";
import { normalizePhone, normalizeEmail, companyCountry } from "../utils/loginIdentity.js";
import { readCompanyNumbers } from "../utils/companyNumbers.js";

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
                admin.user_id AS admin_user_id,admin.login AS admin_email,admin.full_name AS admin_name
         FROM workshop_locations l
         JOIN companies c ON c.company_id=l.company_id
         LEFT JOIN LATERAL (
            SELECT u.user_id,COALESCE(u.phone,u.email) AS login,COALESCE(s.full_name,'') AS full_name
            FROM company_memberships m JOIN users u ON u.user_id=m.user_id
            LEFT JOIN staff_data s ON s.company_id=m.company_id AND s.staff_id=m.staff_id
            WHERE m.company_id=l.company_id AND m.role='company_admin' AND m.is_active=TRUE AND m.location_id=l.location_id
            ORDER BY m.membership_id LIMIT 1
         ) admin ON TRUE
         WHERE c.owner_user_id=$1 AND ($2::bigint IS NULL OR l.location_id=$2)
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
            (SELECT COALESCE(SUM(total_amount),0)::numeric(14,2) FROM invoice_data WHERE status::text='paid') AS paid_revenue`, [locationId]),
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

const insertGarageAdmin = async (client, companyId, locationId, admin) => {
    const byPhone = await client.query("SELECT 1 FROM users WHERE phone=$1", [admin.phone]);
    if (byPhone.rowCount) throw Object.assign(new Error("An account with this phone number already exists."), { status: 409 });
    if (admin.email) {
        const byEmail = await client.query("SELECT 1 FROM users WHERE LOWER(email)=$1", [admin.email]);
        if (byEmail.rowCount) throw Object.assign(new Error("An account with this email already exists."), { status: 409 });
    }
    const passwordHash = await bcrypt.hash(admin.password, 12);
    const account = await client.query(
        `INSERT INTO users(email,phone,password,role,is_active,email_verified_at)
         VALUES($1,$2,$3,'admin',TRUE,CURRENT_TIMESTAMP) RETURNING user_id,email,phone`, [admin.email,admin.phone,passwordHash]
    );
    await client.query(
        `INSERT INTO company_memberships(company_id,location_id,user_id,role,is_default)
         VALUES($1,$2,$3,'company_admin',TRUE)`, [companyId,locationId,account.rows[0].user_id]
    );
    return account.rows[0];
};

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
        const duplicate = await client.query("SELECT 1 FROM workshop_locations WHERE company_id=$1 AND LOWER(location_name)=LOWER($2)", [companyId, name]);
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

router.post("/garages/:garageId/admin", async (req, res) => {
    const garageId = parseId(req.params.garageId);
    if (!garageId) return res.status(400).json({ error: "A valid garage ID is required." });
    const [garage] = await getOwnedGarages(req.user.user_id, garageId);
    if (!garage) return res.status(404).json({ error: "This garage is not part of your company." });
    const admin = validateAdmin(req.body, await companyCountry(garage.company_id));
    if (admin.error) return res.status(400).json({ error: admin.error });
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await client.query("SELECT 1 FROM workshop_locations WHERE location_id=$1 FOR UPDATE", [garageId]);
        const adminExists = await client.query("SELECT 1 FROM company_memberships WHERE company_id=$1 AND location_id=$2 AND role='company_admin' AND is_active=TRUE",[garage.company_id, garageId]);
        if (adminExists.rowCount) { await client.query("ROLLBACK"); return res.status(409).json({ error: "This garage already has an administrator." }); }
        const account = await insertGarageAdmin(client, garage.company_id, garageId, admin);
        await client.query("COMMIT");
        return res.status(201).json({ success: true, admin_email: account.email, admin_phone: account.phone, admin_login: account.phone || account.email });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        if (error.code === "23505") return res.status(409).json({ error: "This garage already has an administrator." });
        return res.status(error.status || 500).json({ error: error.status ? error.message : "Garage administrator could not be created." });
    } finally {
        client.release();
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
             FROM workshop_locations WHERE company_id=$1 ORDER BY location_id`, [companyId]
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
        const image = await readFile(absolutePath);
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
