import pool from "../db.js";

// Names that would clash with platform hosts or confuse customers.
const RESERVED = new Set([
    "www", "api", "app", "admin", "administrator", "platform", "portal", "portals", "login", "signin", "signup",
    "register", "auth", "account", "accounts", "mail", "email", "smtp", "ftp", "static", "assets", "cdn", "media",
    "files", "uploads", "img", "images", "help", "support", "status", "docs", "blog", "news", "dev", "test", "staging",
    "demo", "beta", "localhost", "root", "system", "owner", "owners", "staff", "billing", "pay", "payments", "gms",
]);

export const PORTAL_SLUG_RULES = "3 to 40 lowercase letters, numbers or hyphens, starting and ending with a letter or number.";

export const normalizePortalSlug = (value) => String(value ?? "").trim().toLowerCase();

// Returns an error message, or null when the slug is well formed.
export const portalSlugFormatError = (slug) => {
    if (!slug) return "Choose a portal address.";
    if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) return `A portal address must be ${PORTAL_SLUG_RULES}`;
    if (slug.includes("--")) return "A portal address cannot contain two hyphens in a row.";
    if (RESERVED.has(slug)) return "That address is reserved. Please choose another.";
    return null;
};

export const isPortalSlugTaken = async (slug, db = pool) => {
    const result = await db.query("SELECT 1 FROM companies WHERE portal_slug=$1", [slug]);
    return result.rowCount > 0;
};

// Validate and check availability in one step. Returns { slug } or { error, status }.
export const checkPortalSlug = async (raw, db = pool) => {
    const slug = normalizePortalSlug(raw);
    const formatError = portalSlugFormatError(slug);
    if (formatError) return { error: formatError, status: 400 };
    if (await isPortalSlugTaken(slug, db)) return { error: "That portal address is already taken.", status: 409 };
    return { slug };
};

// Small in-process cache: every authenticated request on a portal resolves its slug.
const cache = new Map();
const TTL_MS = 60 * 1000;

export const findCompanyByPortalSlug = async (raw) => {
    const slug = normalizePortalSlug(raw);
    if (portalSlugFormatError(slug)) return null;
    const hit = cache.get(slug);
    if (hit && hit.expires > Date.now()) return hit.company;
    const result = await pool.query(
        "SELECT company_id,display_name,brand_color,logo_path,status,owner_user_id,portal_slug,country_code FROM companies WHERE portal_slug=$1",
        [slug]
    );
    const company = result.rows[0] || null;
    cache.set(slug, { company, expires: Date.now() + TTL_MS });
    return company;
};

export const forgetPortalSlug = (raw) => cache.delete(normalizePortalSlug(raw));

// Translate the database guard's errors into friendly API responses.
export const portalSlugDbError = (error) => {
    if (error?.code === "23505") return { status: 409, error: "That portal address is already taken." };
    if (error?.code === "23514") return { status: 409, error: "This company's portal address is already set and cannot be changed." };
    return null;
};
