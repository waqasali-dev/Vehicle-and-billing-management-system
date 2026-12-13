import express from "express";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { checkPortalSlug, findCompanyByPortalSlug, PORTAL_SLUG_RULES } from "../utils/portalSlug.js";

// Unauthenticated endpoints that a company's portal sign-in page needs.
// They expose only what is printed on the sign-in page anyway: name, colour, logo.
const router = express.Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const isOpen = (company) => company && company.status !== "closed";

router.get("/portals/:slug", async (req, res) => {
    try {
        const company = await findCompanyByPortalSlug(req.params.slug);
        if (!isOpen(company)) return res.status(404).json({ error: "There is no garage at this address.", code: "PORTAL_NOT_FOUND" });
        return res.json({
            success: true,
            portal: {
                slug: company.portal_slug,
                display_name: company.display_name,
                brand_color: company.brand_color,
                has_logo: Boolean(company.logo_path),
                is_suspended: company.status === "suspended",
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
        const image = await readFile(absolutePath);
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
