import express from "express";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pool from "../db.js";
import { runWithTenant } from "../tenantContext.js";
import { checkPortalSlug, findCompanyByPortalSlug, PORTAL_SLUG_RULES } from "../utils/portalSlug.js";
import { readCompanyLogo } from "../utils/portfolioLogo.js";

// Unauthenticated endpoints that a company's portal sign-in page needs.
// They expose only what is printed on the sign-in page anyway: name, colour, logo.
const router = express.Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const isOpen = (company) => company && company.status !== "closed";

router.get("/portals/:slug", async (req, res) => {
    try {
        const company = await findCompanyByPortalSlug(req.params.slug);
        if (!isOpen(company)) return res.status(404).json({ error: "There is no garage at this address.", code: "PORTAL_NOT_FOUND" });
        // Business details a customer would look for: how to reach the garage,
        // where it is, and when it is open. All of it is public-facing information.
        const details = await runWithTenant({ companyId: company.company_id, locationId: null, userId: null, isPlatformAdmin: false }, async () => {
            const [contact, locations, settings] = await Promise.all([
                pool.query("SELECT support_phone,support_email,website FROM companies WHERE company_id=$1", [company.company_id]),
                pool.query(
                    `SELECT location_id,location_name,address,phone,timezone FROM workshop_locations
                     WHERE company_id=$1 AND status='active' ORDER BY location_id LIMIT 5`, [company.company_id]),
                pool.query("SELECT location_id,working_hours FROM workshop_settings WHERE company_id=$1", [company.company_id]),
            ]);
            const hoursByLocation = new Map(settings.rows.map((row) => [String(row.location_id), row.working_hours]));
            return {
                contact: contact.rows[0] || {},
                locations: locations.rows.map((location) => {
                    const hours = hoursByLocation.get(String(location.location_id)) || null;
                    return {
                        name: location.location_name,
                        address: location.address,
                        phone: location.phone,
                        timezone: location.timezone,
                        hours: hours ? {
                            operating_days: Array.isArray(hours.operating_days) ? hours.operating_days : [1, 2, 3, 4, 5, 6],
                            shifts: Array.isArray(hours.shifts) ? hours.shifts.map(({ start, end }) => ({ start, end })) : [],
                            daily_overrides: hours.daily_overrides || null,
                        } : null,
                    };
                }),
            };
        });
        return res.json({
            success: true,
            portal: {
                slug: company.portal_slug,
                display_name: company.display_name,
                brand_color: company.brand_color,
                has_logo: Boolean(company.logo_path),
                is_suspended: company.status === "suspended",
                phone: details.contact.support_phone || details.locations[0]?.phone || null,
                email: details.contact.support_email || null,
                website: details.contact.website || null,
                locations: details.locations,
            },
        });
    } catch (error) {
        console.error("Portal lookup failed:", error.message);
        return res.status(500).json({ error: "This garage could not be loaded." });
    }
});

router.get("/portals/:slug/logo", async (req, res) => {
    try {
        const company = await findCompanyByPortalSlug(req.params.slug);
        if (!isOpen(company) || !company.logo_path) return res.status(404).end();
        const root = path.resolve(__dirname, "..", "uploads", "companies", String(company.company_id)) + path.sep;
        const absolutePath = path.resolve(__dirname, "..", company.logo_path);
        if (!company.logo_path.startsWith(`uploads/companies/${company.company_id}/`) || !absolutePath.startsWith(root)) return res.status(404).end();
        const image = await readCompanyLogo(company.company_id, company.logo_path);
        if (!image) return res.status(404).end();
        const ext = path.extname(absolutePath).toLowerCase();
        res.setHeader("Content-Type", ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "public, max-age=60");
        return res.send(image);
    } catch (error) {
        if (error.code === "ENOENT") return res.status(404).end();
        console.error("Portal logo read failed:", error.message);
        return res.status(500).end();
    }
});

router.get("/portal-slugs/check", async (req, res) => {
    try {
        const result = await checkPortalSlug(req.query.slug);
        return res.json({ success: true, available: !result.error, slug: result.slug || null, message: result.error || null, rules: PORTAL_SLUG_RULES });
    } catch (error) {
        console.error("Portal slug check failed:", error.message);
        return res.status(500).json({ error: "The address could not be checked." });
    }
});

export default router;
