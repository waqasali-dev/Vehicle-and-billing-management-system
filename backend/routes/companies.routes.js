import express from "express";
import bcrypt from "bcrypt";
import crypto from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pool from "../db.js";
import { saveLogoForPortfolio } from "../utils/portfolioLogo.js";
import { checkPortalSlug, forgetPortalSlug, portalSlugDbError } from "../utils/portalSlug.js";
import { normalizePhone, normalizeEmail } from "../utils/loginIdentity.js";
import { readCompanyNumbers } from "../utils/companyNumbers.js";
import { authenticateToken, requireRole, requireSuperAdmin } from "../middleware/auth.js";
import { runWithTenant } from "../tenantContext.js";
import { deleteCachePattern } from "../redis.js";
import { readCompanyLogo } from "../utils/portfolioLogo.js";

const router = express.Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const slugify = (value) => String(value || "garage").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120) || "garage";

// Public garage onboarding for the local testing phase. New local accounts are
// immediately usable; email verification can be added later when delivery is ready.
router.post("/signup", async (req, res) => {
    const { owner_name, email, password, company_name, country_code, location_name, address, phone, timezone, currency_code, currency_symbol, tax_percentage, terms_accepted } = req.body || {};
    if (![owner_name, password, company_name].every((v) => typeof v === "string" && v.trim())) {
        return res.status(400).json({ error: "Your name, mobile number, email, password and company name are required." });
    }
    if (typeof email !== "string" || !email.trim()) return res.status(400).json({ error: "Enter your email address.", field: "email" });
    const ownerPhone = normalizePhone(typeof req.body?.owner_phone === "string" ? req.body.owner_phone : "", country_code);
    if (!ownerPhone) return res.status(400).json({ error: "Enter your mobile number. Add the country code if it is not a local number.", field: "owner_phone" });
    const cleanEmail = normalizeEmail(email);
    if (!cleanEmail) return res.status(400).json({ error: "That email address does not look right.", field: "email" });
    const numbers = readCompanyNumbers(req.body, { required: true });
    if (numbers.error) return res.status(400).json({ error: numbers.error, field: numbers.field });
    if (password.length < 10 || password.length > 72) return res.status(400).json({ error: "Password must contain 10 to 72 characters." });
    if (terms_accepted !== true) return res.status(400).json({ error: "Accept the service terms to create a garage account." });
    const tax = Number(tax_percentage ?? 5);
    if (!Number.isFinite(tax) || tax < 0 || tax > 100) return res.status(400).json({ error: "Tax rate must be between 0 and 100." });
    const portal = await checkPortalSlug(req.body?.portal_slug);
    if (portal.error) return res.status(portal.status).json({ error: portal.error, field: "portal_slug" });

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const existing = await client.query("SELECT phone FROM users WHERE phone=$1 OR LOWER(email)=$2", [ownerPhone, cleanEmail]);
        if (existing.rowCount) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: existing.rows[0].phone === ownerPhone ? "An account with this phone number already exists. Sign in instead." : "An account with this email already exists." });
        }
        const passwordHash = await bcrypt.hash(password, 12);
        const userRes = await client.query(
            `INSERT INTO users(email,phone,password,role,is_active,email_verified_at)
             VALUES($1,$2,$3,'admin',TRUE,CURRENT_TIMESTAMP) RETURNING user_id,email,phone`,
            [cleanEmail, ownerPhone, passwordHash]
        );
        const owner = userRes.rows[0];
        const companySlug = `${slugify(company_name)}-${crypto.randomBytes(3).toString("hex")}`;
        const companyRes = await client.query(
            `INSERT INTO companies(display_name,legal_name,slug,country_code,status,created_by,owner_user_id,terms_accepted_at,portal_slug,portal_slug_set_at,vat_number,cr_number,tax_identifier)
             VALUES($1,$1,$2,$3,'active',$4,$4,CURRENT_TIMESTAMP,$5,CURRENT_TIMESTAMP,$6,$7,$6) RETURNING company_id`,
            [company_name.trim(), companySlug, country_code ? String(country_code).slice(0, 2).toUpperCase() : null, owner.user_id, portal.slug, numbers.vat_number, numbers.cr_number]
        );
        const companyId = companyRes.rows[0].company_id;
        const locationRes = await client.query(
            `INSERT INTO workshop_locations(company_id,location_name,slug,address,phone,timezone,booking_email)
             VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING location_id`,
            [companyId, String(location_name || company_name).trim(), slugify(location_name || company_name), address || null, phone || null, timezone || "UTC", cleanEmail]
        );
        const locationId = locationRes.rows[0].location_id;
        await client.query("SELECT set_config('app.company_id',$1,true), set_config('app.location_id',$2,true), set_config('app.user_id',$3,true)", [String(companyId), String(locationId), String(owner.user_id)]);
        await client.query(
            `INSERT INTO company_memberships(company_id,location_id,user_id,role,is_default)
             VALUES($1,NULL,$2,'owner',TRUE)`, [companyId, owner.user_id]
        );
        await client.query(
            `INSERT INTO workshop_settings(company_id,location_id,tax_percentage,currency_code,currency_symbol,currency_decimals,workshop_name)
             VALUES($1,$2,$3,$4,$5,2,$6)`,
            [companyId, locationId, tax, String(currency_code || "USD").toUpperCase(), String(currency_symbol || "$"), String(location_name || company_name).trim()]
        );
        await client.query(
            `INSERT INTO workshop_bays(company_id,location_id,bay_id,bay_name)
             VALUES($1,$2,'B1','Bay 1'),($1,$2,'B2','Bay 2'),($1,$2,'B3','Bay 3')
             ON CONFLICT(company_id,location_id,bay_id) DO NOTHING`, [companyId,locationId]
        );
        await client.query("INSERT INTO referral_programs(company_id) VALUES($1) ON CONFLICT(company_id) DO NOTHING", [companyId]);
        await client.query("COMMIT");
        return res.status(201).json({
            success: true,
            message: "Garage account created successfully.",
            company_id: companyId,
            location_id: locationId,
            portal_slug: portal.slug,
            login_phone: ownerPhone,
        });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        const slugError = portalSlugDbError(error);
        if (slugError) return res.status(slugError.status).json({ error: slugError.error, field: "portal_slug" });
        console.error("Company signup failed:", error.message);
        return res.status(500).json({ error: "Garage account could not be created." });
    } finally {
        client.release();
    }
});

router.post("/logo", authenticateToken, requireSuperAdmin, async (req, res) => {
    const dataUrl = String(req.body?.image_data || "");
    const match = dataUrl.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return res.status(400).json({ error: "Choose a PNG, JPEG, or WebP logo image." });
    const bytes = Buffer.from(match[2], "base64");
    if (!bytes.length || bytes.length > 2 * 1024 * 1024) return res.status(400).json({ error: "Logo files must be smaller than 2 MB." });
    const mime = match[1];
    const signatureOk = mime === "png" ? bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
        : mime === "jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
        : bytes.subarray(0,4).toString("ascii") === "RIFF" && bytes.subarray(8,12).toString("ascii") === "WEBP";
    if (!signatureOk) return res.status(400).json({ error: "The selected file content does not match its image type." });
    const extension = match[1] === "jpeg" ? "jpg" : match[1];
    try {
        const owned = await pool.query("SELECT 1 FROM companies WHERE company_id=$1 AND owner_user_id=$2", [req.user.company_id, req.user.user_id]);
        if (!owned.rowCount) return res.status(403).json({ error: "Only this garage's super-admin can change its company logo." });
        const saved = await saveLogoForPortfolio(req.user.user_id, bytes, extension);
        await deleteCachePattern("garage:cache:settings:*");
        return res.json({ success: true, logo_path: `uploads/companies/${req.user.company_id}/${saved.fileName}`, applied_to: saved.companyIds });
    } catch (error) {
        console.error("Company logo upload failed:", error.message);
        return res.status(500).json({ error: "Logo could not be saved." });
    }
});

router.get("/logo", authenticateToken, async (req, res) => {
    try {
        const result = await pool.query("SELECT logo_path FROM companies WHERE company_id=$1", [req.user.company_id]);
        const logoPath = result.rows[0]?.logo_path;
        if (!logoPath || !logoPath.startsWith(`uploads/companies/${req.user.company_id}/`)) return res.status(404).json({ error: "No company logo has been uploaded." });
        const absolutePath = path.resolve(__dirname, "..", logoPath);
        const allowedRoot = path.resolve(__dirname, "..", "uploads", "companies", String(req.user.company_id)) + path.sep;
        if (!absolutePath.startsWith(allowedRoot)) return res.status(404).json({ error: "Company logo not found." });
        const image = await readCompanyLogo(req.user.company_id, logoPath);
        if (!image) return res.status(404).json({ error: "Logo not found." });
        const ext = path.extname(absolutePath).toLowerCase();
        res.setHeader("Content-Type", ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-cache");
        return res.send(image);
    } catch (error) {
        if (error.code === "ENOENT") return res.status(404).json({ error: "Company logo not found." });
        console.error("Company logo read failed:", error.message);
        return res.status(500).json({ error: "Logo could not be loaded." });
    }
});

router.get("/portal", authenticateToken, async (req, res) => {
    try {
        const result = await pool.query("SELECT display_name,portal_slug FROM companies WHERE company_id=$1", [req.user.company_id]);
        if (!result.rowCount) return res.status(404).json({ error: "Garage account not found." });
        const role = req.user.membership_role;
        return res.json({ success: true, portal: { ...result.rows[0], can_set: !result.rows[0].portal_slug && (role === "owner" || role === "company_admin" || req.user.is_super_admin) } });
    } catch (error) {
        console.error("Portal read failed:", error.message);
        return res.status(500).json({ error: "The portal address could not be loaded." });
    }
});

router.put("/portal", authenticateToken, async (req, res) => {
    const role = req.user.membership_role;
    if (!(role === "owner" || role === "company_admin")) return res.status(403).json({ error: "Only the garage owner or an administrator can set the portal address." });
    try {
        const portal = await checkPortalSlug(req.body?.portal_slug);
        if (portal.error) return res.status(portal.status).json({ error: portal.error });
        const result = await pool.query(
            "UPDATE companies SET portal_slug=$1,updated_at=CURRENT_TIMESTAMP WHERE company_id=$2 AND portal_slug IS NULL RETURNING portal_slug",
            [portal.slug, req.user.company_id]
        );
        if (!result.rowCount) return res.status(409).json({ error: "This garage's portal address is already set and cannot be changed." });
        forgetPortalSlug(portal.slug);
        await pool.query("INSERT INTO audit_logs(event_type,description,payload_json) VALUES('COMPANY_PORTAL_SET','Garage portal address was set',$1::jsonb)", [JSON.stringify({ company_id: req.user.company_id, portal_slug: portal.slug })]).catch(() => {});
        return res.json({ success: true, portal_slug: result.rows[0].portal_slug });
    } catch (error) {
        const slugError = portalSlugDbError(error);
        if (slugError) return res.status(slugError.status).json({ error: slugError.error });
        console.error("Portal address update failed:", error.message);
        return res.status(500).json({ error: "The portal address could not be saved." });
    }
});

router.get("/me", authenticateToken, requireSuperAdmin, async (req, res) => {
    try {
        const companyId = req.user.company_id;
        const [company, locations] = await Promise.all([
            pool.query(`SELECT company_id,legal_name,display_name,slug,portal_slug,country_code,status,plan_code,trial_ends_at,logo_path,brand_color,support_email,support_phone,website,tax_identifier,vat_number,cr_number,created_at FROM companies WHERE company_id=$1 AND owner_user_id=$2`, [companyId, req.user.user_id]),
            pool.query(`SELECT location_id,location_name,slug,address,phone,timezone,booking_email,status,created_at FROM workshop_locations WHERE company_id=$1 AND status<>'closed' ORDER BY location_id`, [companyId]),
        ]);
        if (!company.rowCount) return res.status(404).json({ error: "Garage account not found." });
        return res.json({ success: true, company: company.rows[0], locations: locations.rows });
    } catch (error) {
        console.error("Company profile read failed:", error.message);
        return res.status(500).json({ error: "Garage profile could not be loaded." });
    }
});

router.patch("/me", authenticateToken, requireSuperAdmin, async (req, res) => {
    const { display_name, legal_name, country_code, support_email, support_phone, website, brand_color } = req.body || {};
    if (typeof display_name !== "string" || display_name.trim().length < 2 || display_name.trim().length > 180) {
        return res.status(400).json({ error: "A garage display name between 2 and 180 characters is required." });
    }
    const numbers = readCompanyNumbers(req.body);
    if (numbers.error) return res.status(400).json({ error: numbers.error, field: numbers.field });
    try {
        const result = await pool.query(
            `UPDATE companies SET display_name=$1, legal_name=$2, country_code=$3, support_email=$4,
             support_phone=$5, website=$6, tax_identifier=$7, vat_number=$7, cr_number=$11, brand_color=$8, updated_at=CURRENT_TIMESTAMP
             WHERE company_id=$9 AND owner_user_id=$10 RETURNING company_id,display_name,legal_name,country_code,status,plan_code,support_email,support_phone,website,tax_identifier,vat_number,cr_number,brand_color,logo_path`,
            [display_name.trim(), legal_name || display_name.trim(), country_code || null, support_email || null, support_phone || null, website || null, numbers.vat_number, brand_color || null, req.user.company_id, req.user.user_id, numbers.cr_number]
        );
        if (!result.rowCount) return res.status(403).json({ error: "Only this garage's super-admin can change its company profile." });
        await pool.query("INSERT INTO audit_logs(event_type,description,payload_json) VALUES('COMPANY_PROFILE_UPDATED','Garage owner updated company settings',$1::jsonb)", [JSON.stringify({ company_id: req.user.company_id, fields: Object.keys(req.body || {}) })]);
        await deleteCachePattern("garage:cache:settings:*");
        await deleteCachePattern("garage:cache:invoice*");
        return res.json({ success: true, company: result.rows[0] });
    } catch (error) {
        console.error("Company profile update failed:", error.message);
        return res.status(500).json({ error: "Garage profile could not be updated." });
    }
});

router.post("/locations", authenticateToken, requireSuperAdmin, async (req, res) => {
    const name = String(req.body?.location_name || "").trim();
    if (name.length < 2 || name.length > 180) return res.status(400).json({ error: "Location name must contain 2 to 180 characters." });
    const companyId = req.user.company_id;
    try {
        const owned = await pool.query("SELECT 1 FROM companies WHERE company_id=$1 AND owner_user_id=$2", [companyId, req.user.user_id]);
        if (!owned.rowCount) return res.status(403).json({ error: "Only this garage's super-admin can add workshop locations." });
        const location = await pool.query(
            `INSERT INTO workshop_locations(company_id,location_name,slug,address,phone,timezone,booking_email)
             VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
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
        console.error("Location creation failed:", error.message);
        return res.status(500).json({ error: "Workshop location could not be created." });
    }
});

export default router;
