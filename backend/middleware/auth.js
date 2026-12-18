import jwt from "jsonwebtoken";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import pool from "../db.js";
import { getCache, setCache } from "../redis.js";
import { extractToken } from "./cookies.js";
import { runWithTenant } from "../tenantContext.js";
import { findCompanyByPortalSlug } from "../utils/portalSlug.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "../.env") });

const envSecret = process.env.JWT_SECRET && process.env.JWT_SECRET.trim();
if (!envSecret) {
    if (process.env.REQUIRE_STRICT_JWT_SECRET === "true" || process.env.NODE_ENV === "production" || process.env.RENDER) {
        throw new Error("FATAL SECURITY ERROR: JWT_SECRET environment variable must be set when REQUIRE_STRICT_JWT_SECRET=true.");
    }
    console.warn("⚠️ SECURITY WARNING: JWT_SECRET is not set in environment. Falling back to runtime secret.");
}

export const JWT_SECRET = envSecret || (process.env.RENDER ? "precision_garage_render_runtime_secret_2026" : "precision_garage_jwt_secret_key_2026_production");
export const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "7d";

/**
 * Generate a signed JWT token for an authenticated user
 */
export const generateToken = (user) => {
    return jwt.sign(
        {
            user_id: user.user_id,
            email: user.email,
            role: user.role,
            staff_id: user.staff_id || null,
            owner_id: user.owner_id || null,
            issuedAtMs: Date.now(),
        },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRES_IN }
    );
};

/**
 * Authenticate JWT Token Middleware with cookie extraction, resilient bearer fallback,
 * real-time active status verification, and password-change revocation.
 */
export const authenticateToken = async (req, res, next) => {
    const token = extractToken(req);

    if (!token) {
        return res.status(401).json({
            error: "Authentication required. Please provide a valid session cookie or Authorization Bearer token.",
            code: "AUTH_TOKEN_MISSING",
        });
    }

    let decoded;
    try {
        decoded = jwt.verify(token, JWT_SECRET);
    } catch (err) {
        return res.status(401).json({
            error: "Invalid or expired authorization token. Please log in again.",
            code: "AUTH_TOKEN_INVALID",
        });
    }

    req.user = decoded;

    // Verify user active status & session revocation without misclassifying DB outages as 401
    if (decoded.user_id) {
        try {
            const pwChangedAtMs = await getCache(`garage:user_pw_changed:${decoded.user_id}`);
            const tokenIssuedMs = Number(decoded.issuedAtMs || (decoded.iat ? decoded.iat * 1000 : 0));
            if (pwChangedAtMs && tokenIssuedMs < Number(pwChangedAtMs)) {
                return res.status(401).json({
                    error: "Session expired due to password change. Please log in again.",
                    code: "AUTH_SESSION_REVOKED",
                });
            }

            const activeCacheKey = `garage:user_active:${decoded.user_id}`;
            let isActive = await getCache(activeCacheKey);

            if (isActive === null) {
                const statusRes = await pool.query(
                    "SELECT is_active FROM users WHERE user_id = $1;",
                    [decoded.user_id]
                );
                if (statusRes.rows.length === 0) {
                    return res.status(401).json({
                        error: "User account no longer exists. Please log in again.",
                        code: "AUTH_USER_NOT_FOUND",
                    });
                }
                isActive = Boolean(statusRes.rows[0].is_active);
                await setCache(activeCacheKey, isActive, 60); // 60s cache with active invalidation
            }

            if (!isActive) {
                return res.status(401).json({
                    error: "Account has been deactivated or suspended.",
                    code: "AUTH_ACCOUNT_DEACTIVATED",
                });
            }

            const [membershipRes, platformRes] = await Promise.all([
                pool.query(
                    `SELECT company_id, location_id, role, is_default, staff_id, owner_id
                     FROM company_memberships
                     WHERE user_id = $1 AND is_active = TRUE
                     ORDER BY is_default DESC, membership_id ASC`,
                    [decoded.user_id]
                ),
                pool.query("SELECT 1 FROM platform_admins WHERE user_id=$1 AND is_active=TRUE", [decoded.user_id]),
            ]);
            const memberships = membershipRes.rows;
            let requestedCompanyId = req.headers["x-company-id"];
            const portalSlug = req.headers["x-portal-slug"];
            if (portalSlug) {
                // On a company portal the session can only act inside that company,
                // whatever company the browser asks for.
                const portalCompany = await findCompanyByPortalSlug(portalSlug);
                if (!portalCompany) {
                    return res.status(404).json({ error: "There is no garage at this address.", code: "PORTAL_NOT_FOUND" });
                }
                const isMember = memberships.some((item) => String(item.company_id) === String(portalCompany.company_id));
                const ownsPortal = String(portalCompany.owner_user_id || "") === String(decoded.user_id);
                if (!isMember && !ownsPortal && platformRes.rowCount === 0) {
                    return res.status(403).json({ error: `This account does not have access to ${portalCompany.display_name}.`, code: "PORTAL_ACCESS_DENIED" });
                }
                if (isMember) requestedCompanyId = String(portalCompany.company_id);
            }
            let membership = requestedCompanyId
                ? memberships.find((item) => String(item.company_id) === String(requestedCompanyId))
                : memberships.find((item) => item.is_default) || memberships[0];
            const isPlatformAdmin = platformRes.rowCount > 0;
            let effectiveLocationId = membership?.location_id || null;

            if (requestedCompanyId && !membership) {
                return res.status(403).json({ error: "You do not belong to the selected garage company.", code: "COMPANY_ACCESS_DENIED" });
            }
            if (!membership && !isPlatformAdmin) {
                return res.status(403).json({ error: "This account has no active garage membership.", code: "COMPANY_MEMBERSHIP_REQUIRED" });
            }
            if (membership) {
                const companyRes = await pool.query("SELECT status FROM companies WHERE company_id=$1", [membership.company_id]);
                if (!isPlatformAdmin && membership.role !== "owner" && companyRes.rows[0]?.status !== "active" && companyRes.rows[0]?.status !== "trial") {
                    return res.status(403).json({ error: "This garage account is suspended.", code: "COMPANY_SUSPENDED" });
                }
                const requestedLocationId = req.headers["x-location-id"];
                if (requestedLocationId) {
                    if (membership.location_id && String(membership.location_id) !== String(requestedLocationId)) {
                        return res.status(403).json({ error: "You do not have access to the selected workshop location.", code: "LOCATION_ACCESS_DENIED" });
                    }
                    const locationRes = await pool.query("SELECT location_id FROM workshop_locations WHERE company_id=$1 AND location_id=$2 AND status='active'", [membership.company_id, requestedLocationId]);
                    if (locationRes.rowCount) {
                        effectiveLocationId = locationRes.rows[0].location_id;
                    } else {
                        // The browser may still remember a garage the owner has deleted. Owners and
                        // customers move to another garage of the company; its own team is refused.
                        const deleted = !membership.location_id && (await pool.query(
                            "SELECT 1 FROM workshop_locations WHERE company_id=$1 AND location_id::text=$2 AND status='closed'", [membership.company_id, String(requestedLocationId)]
                        )).rowCount > 0;
                        if (!deleted) return res.status(403).json({ error: "The selected workshop location is unavailable.", code: "LOCATION_NOT_FOUND" });
                    }
                }
                if (!effectiveLocationId) {
                    const locationRes = await pool.query("SELECT location_id FROM workshop_locations WHERE company_id=$1 AND status='active' ORDER BY location_id LIMIT 1", [membership.company_id]);
                    effectiveLocationId = locationRes.rows[0]?.location_id || null;
                }
            }
            req.user.company_id = membership?.company_id || null;
            req.user.location_id = effectiveLocationId;
            // A garage admin or staff member belongs to one garage (location) and only
            // sees that garage's data; owners and customers see the whole company.
            const locationScope = membership?.location_id ? "location" : "company";
            req.user.location_scope = locationScope;
            req.user.membership_role = membership?.role || null;
            req.user.staff_id = membership?.staff_id || null;
            req.user.owner_id = membership?.owner_id || null;
            req.user.is_platform_admin = isPlatformAdmin;
            const ownedCompanyRes = await pool.query("SELECT 1 FROM companies WHERE owner_user_id=$1 LIMIT 1", [decoded.user_id]);
            req.user.is_super_admin = membership?.role === "owner" || ownedCompanyRes.rowCount > 0;
            return runWithTenant({
                companyId: membership?.company_id || null,
                locationId: effectiveLocationId,
                locationScope,
                userId: decoded.user_id,
                isPlatformAdmin,
            }, next);
        } catch (dbErr) {
            console.error("Auth status verification database error:", dbErr);
            return res.status(503).json({
                error: "Authentication service temporarily unavailable.",
                code: "AUTH_SERVICE_UNAVAILABLE",
            });
        }
    }

    return next();
};

/**
 * Garage role authorization. Platform authority is checked separately.
 */
export const requireRole = (allowedRoles = []) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ error: "Authentication required.", code: "AUTH_REQUIRED" });
        }

        const userRole = (req.user.membership_role || "").toLowerCase();

        const normalizedAllowed = allowedRoles.map((r) => {
            const low = r.toLowerCase();
            if (low === "admin") return ["company_admin"];
            if (low === "owner") return ["car_owner"];
            if (low === "company_owner") return ["owner"]; // the portfolio owner of the company
            return [low];
        });
        const normalizedAllowedRoles = normalizedAllowed.flat();
        const normalizedUserRole = userRole;

        if (!normalizedAllowedRoles.includes(normalizedUserRole)) {
            return res.status(403).json({
                error: `Access denied. Role '${req.user.role}' is not authorized for this resource.`,
                code: "FORBIDDEN_ROLE",
            });
        }

        next();
    };
};

export const requirePlatformAdmin = (req, res, next) => {
    if (!req.user?.is_platform_admin) {
        return res.status(403).json({ error: "Platform administrator access is required.", code: "PLATFORM_ADMIN_REQUIRED" });
    }
    return next();
};

export const requireSuperAdmin = (req, res, next) => {
    if (!req.user?.is_super_admin) {
        return res.status(403).json({ error: "Garage portfolio owner access is required.", code: "SUPER_ADMIN_REQUIRED" });
    }
    return next();
};

export default {
    generateToken,
    authenticateToken,
    requireRole,
};
