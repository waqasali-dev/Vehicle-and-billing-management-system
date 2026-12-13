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

const router = express.Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const slugify = (value) => String(value || "garage").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120) || "garage";

router.use(authenticateToken, requireSuperAdmin);

const getOwnedCompany = async (ownerUserId, companyId) => {
    const result = await pool.query(
        `SELECT c.company_id,c.display_name,c.legal_name,c.country_code,c.status,c.plan_code,c.created_at,c.portal_slug,
                l.location_id,l.location_name,l.address,l.phone,l.timezone,
                admin.user_id AS admin_user_id,admin.email AS admin_email
         FROM companies c
         LEFT JOIN LATERAL (
            SELECT location_id,location_name,address,phone,timezone
            FROM workshop_locations WHERE company_id=c.company_id ORDER BY location_id LIMIT 1
         ) l ON TRUE
         LEFT JOIN LATERAL (
            SELECT u.user_id,COALESCE(u.email,u.phone) AS email FROM company_memberships m JOIN users u ON u.user_id=m.user_id
            WHERE m.company_id=c.company_id AND m.role='company_admin' AND m.is_active=TRUE
            ORDER BY m.membership_id LIMIT 1
         ) admin ON TRUE
         WHERE c.owner_user_id=$1 AND ($2::bigint IS NULL OR c.company_id=$2)
         ORDER BY c.created_at DESC`,
        [ownerUserId, companyId || null]
    );
    return result.rows;
};

const getGarageMetrics = async (companyId) => runWithTenant({ companyId, locationId: null, userId: null }, async () => {
    const [metrics, orders, parts] = await Promise.all([
        pool.query(`SELECT
            (SELECT COUNT(*)::int FROM work_order_data) AS work_orders,
            (SELECT COUNT(*)::int FROM work_order_data WHERE status::text NOT IN ('completed','cancelled')) AS active_work_orders,
            (SELECT COUNT(*)::int FROM inventory_data) AS part_types,
            (SELECT COALESCE(SUM(stock_quantity),0)::int FROM inventory_data) AS parts_in_stock,
            (SELECT COUNT(*)::int FROM inventory_data WHERE stock_quantity<=reorder_threshold) AS low_stock_parts,
            (SELECT COUNT(*)::int FROM vehicles) AS vehicles,
            (SELECT COUNT(*)::int FROM car_owners) AS customers,
            (SELECT COUNT(*)::int FROM company_memberships WHERE is_active=TRUE AND role IN ('staff','manager')) AS employees,
            (SELECT COUNT(*)::int FROM invoice_data WHERE status::text='paid') AS paid_invoices,
            (SELECT COALESCE(SUM(total_amount),0)::numeric(14,2) FROM invoice_data WHERE status::text='paid') AS paid_revenue`),
        pool.query(`SELECT w.work_order_id,w.status::text AS status,w.created_at,w.estimated_cost,w.total_cost,
                           v.make,v.model,v.license_plate
                    FROM work_order_data w LEFT JOIN vehicles v ON v.vehicle_id=w.vehicle_id
                    ORDER BY w.created_at DESC LIMIT 12`),
        pool.query(`SELECT part_id,sku,part_name,category,stock_quantity,reorder_threshold,unit_cost,selling_price
                    FROM inventory_data ORDER BY (stock_quantity<=reorder_threshold) DESC,stock_quantity ASC,part_name LIMIT 20`),
    ]);
    return { metrics: metrics.rows[0], recent_work_orders: orders.rows, inventory: parts.rows };
});

router.get("/garages", async (req, res) => {
    try {
        const garages = await getOwnedCompany(req.user.user_id, null);
        const rows = await Promise.all(garages.map(async (garage) => ({
            ...garage,
            ...(await getGarageMetrics(garage.company_id)).metrics,
        })));
        return res.json({ success: true, portfolio: { user_id: req.user.user_id, garages: rows } });
    } catch (error) {
        console.error("Garage owner portfolio load failed:", error.message);
        return res.status(500).json({ error: "Garage portfolio could not be loaded." });
    }
});

router.get("/garages/:companyId", async (req, res) => {
    const companyId = Number(req.params.companyId);
    if (!Number.isSafeInteger(companyId) || companyId < 1) return res.status(400).json({ error: "A valid garage ID is required." });
    try {
        const [garage] = await getOwnedCompany(req.user.user_id, companyId);
        if (!garage) return res.status(404).json({ error: "This garage is not part of your portfolio." });
        const data = await getGarageMetrics(companyId);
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
    if (rawEmail && !email) return { error: "That email address does not look right." };
    if (password.length < 10 || password.length > 72) return { error: "The password must be 10 to 72 characters." };
    return { name, phone, email, password };
};

const insertGarageAdmin = async (client, companyId, admin) => {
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
         VALUES($1,NULL,$2,'company_admin',TRUE)`, [companyId,account.rows[0].user_id]
    );
    return account.rows[0];
};

router.post("/garages", async (req, res) => {
    const name = String(req.body?.company_name || "").trim();
    const locationName = String(req.body?.location_name || name).trim();
    const tax = Number(req.body?.tax_percentage ?? 5);
    if (name.length < 2 || name.length > 180) return res.status(400).json({ error: "Garage name must contain 2 to 180 characters." });
    if (locationName.length < 2 || locationName.length > 180) return res.status(400).json({ error: "Workshop name must contain 2 to 180 characters." });
    if (!Number.isFinite(tax) || tax < 0 || tax > 100) return res.status(400).json({ error: "Tax rate must be between 0 and 100." });
    const portal = await checkPortalSlug(req.body?.portal_slug);
    if (portal.error) return res.status(portal.status).json({ error: portal.error, field: "portal_slug" });

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const company = await client.query(
            `INSERT INTO companies(display_name,legal_name,slug,country_code,status,created_by,owner_user_id,terms_accepted_at,portal_slug,portal_slug_set_at)
             VALUES($1,$1,$2,$3,'trial',$4,$4,CURRENT_TIMESTAMP,$5,CURRENT_TIMESTAMP) RETURNING company_id`,
            [name,`${slugify(name)}-${crypto.randomBytes(3).toString("hex")}`,req.body?.country_code ? String(req.body.country_code).slice(0,2).toUpperCase() : null,req.user.user_id,portal.slug]
        );
        const companyId = company.rows[0].company_id;
        const location = await client.query(
            `INSERT INTO workshop_locations(company_id,location_name,slug,address,phone,timezone,booking_email)
             VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING location_id`,
            [companyId,locationName,`${slugify(locationName)}-${crypto.randomBytes(2).toString("hex")}`,req.body?.address || null,req.body?.phone || null,req.body?.timezone || "Asia/Karachi",req.body?.booking_email || null]
        );
        const locationId = location.rows[0].location_id;
        await client.query("SELECT set_config('app.company_id',$1,true),set_config('app.location_id',$2,true),set_config('app.user_id',$3,true)",[String(companyId),String(locationId),String(req.user.user_id)]);
        await client.query(
            `INSERT INTO workshop_settings(company_id,location_id,tax_percentage,currency_code,currency_symbol,currency_decimals,workshop_name)
             VALUES($1,$2,$3,$4,$5,2,$6)`,
            [companyId,locationId,tax,String(req.body?.currency_code || "PKR").toUpperCase(),String(req.body?.currency_symbol || "Rs"),locationName]
        );
        await client.query(
            `INSERT INTO workshop_bays(company_id,location_id,bay_id,bay_name)
             VALUES($1,$2,'B1','Bay 1'),($1,$2,'B2','Bay 2'),($1,$2,'B3','Bay 3')
             ON CONFLICT(company_id,bay_id) DO NOTHING`, [companyId,locationId]
        );
        await client.query("INSERT INTO referral_programs(company_id) VALUES($1) ON CONFLICT(company_id) DO NOTHING", [companyId]);
        await client.query("COMMIT");
        await inheritPortfolioLogo(req.user.user_id, companyId).catch((error) => console.error("Logo inherit failed:", error.message));
        return res.status(201).json({ success: true, garage: { company_id: companyId, display_name: name, portal_slug: portal.slug, location_id: locationId, admin_email: null } });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        const slugError = portalSlugDbError(error);
        if (slugError) return res.status(slugError.status).json({ error: slugError.error, field: "portal_slug" });
        console.error("Garage creation failed:", error.message);
        return res.status(error.status || 500).json({ error: error.status ? error.message : "Garage could not be created." });
    } finally {
        client.release();
    }
});

router.post("/garages/:companyId/admin", async (req, res) => {
    const companyId = Number(req.params.companyId);
    if (!Number.isSafeInteger(companyId) || companyId < 1) return res.status(400).json({ error: "A valid garage ID is required." });
    const admin = validateAdmin(req.body, await companyCountry(companyId));
    if (admin.error) return res.status(400).json({ error: admin.error });
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const company = await client.query("SELECT company_id FROM companies WHERE company_id=$1 AND owner_user_id=$2 FOR UPDATE",[companyId,req.user.user_id]);
        if (!company.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "This garage is not part of your portfolio." }); }
        const adminExists = await client.query("SELECT 1 FROM company_memberships WHERE company_id=$1 AND role='company_admin' AND is_active=TRUE",[companyId]);
        if (adminExists.rowCount) { await client.query("ROLLBACK"); return res.status(409).json({ error: "This garage already has an active administrator." }); }
        const account = await insertGarageAdmin(client,companyId,admin);
        await client.query("COMMIT");
        return res.status(201).json({ success: true, admin_email: account.email, admin_phone: account.phone, admin_login: account.phone || account.email });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        return res.status(error.status || 500).json({ error: error.status ? error.message : "Garage administrator could not be created." });
    } finally {
        client.release();
    }
});

const getOwnedCompanyProfile = async (ownerUserId, companyId) => {
    const result = await pool.query(
        `SELECT company_id,display_name,legal_name,country_code,support_email,support_phone,website,
                tax_identifier,brand_color,logo_path,status,plan_code,created_at,portal_slug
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
    const { display_name, legal_name, country_code, support_email, support_phone, website, tax_identifier, brand_color } = req.body || {};
    if (typeof display_name !== "string" || display_name.trim().length < 2 || display_name.trim().length > 180) {
        return res.status(400).json({ error: "A garage display name between 2 and 180 characters is required." });
    }
    if (brand_color != null && !/^#[0-9a-fA-F]{6}$/.test(brand_color)) return res.status(400).json({ error: "Brand color must be a six digit hex color." });
    try {
        const result = await pool.query(
            `UPDATE companies SET display_name=$1,legal_name=$2,country_code=$3,support_email=$4,
             support_phone=$5,website=$6,tax_identifier=$7,brand_color=$8,updated_at=CURRENT_TIMESTAMP
             WHERE company_id=$9 AND owner_user_id=$10
             RETURNING company_id,display_name,legal_name,country_code,support_email,support_phone,website,tax_identifier,brand_color,logo_path,status,plan_code`,
            [display_name.trim(), typeof legal_name === "string" && legal_name.trim() ? legal_name.trim() : display_name.trim(), country_code || null, support_email || null, support_phone || null, website || null, tax_identifier || null, brand_color || null, companyId, req.user.user_id]
        );
        if (!result.rowCount) return res.status(404).json({ error: "This garage is not part of your portfolio." });
        await runWithTenant({ companyId, locationId: null, userId: req.user.user_id }, async () => {
            await pool.query("INSERT INTO audit_logs(event_type,description,payload_json) VALUES('COMPANY_PROFILE_UPDATED','Garage owner updated company settings',$1::jsonb)", [JSON.stringify({ company_id: companyId, fields: Object.keys(req.body || {}) })]);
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
