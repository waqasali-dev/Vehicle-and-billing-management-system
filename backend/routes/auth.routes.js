import express from "express";
import bcrypt from "bcrypt";
import pool from "../db.js";
import { deleteCache, deleteCachePattern, setCache } from "../redis.js";
import { generateToken, authenticateToken } from "../middleware/auth.js";
import { authLimiter } from "../middleware/rateLimiter.js";
import { setAuthCookie, clearAuthCookie } from "../middleware/cookies.js";
import { runWithTenant } from "../tenantContext.js";
import { findCompanyByPortalSlug } from "../utils/portalSlug.js";
import { parseLoginIdentifier } from "../utils/loginIdentity.js";

const router = express.Router();

// Standard valid 60-char bcrypt dummy hash to mitigate timing attacks against user enumeration
const DUMMY_HASH = "$2b$10$7KROr2LHLE61caOlvY95Rezv3bg9Yaik/g/oDLCeb/uF25fvNvR6W";

// POST /api/auth/login (Rate-limited against brute force)
router.post("/login", authLimiter, async (req, res) => {
    try {
        const { password } = req.body || {};
        // "identifier" is a phone number or an email; "email" is the older field name.
        const rawIdentifier = req.body?.identifier ?? req.body?.email;
        const portalSlug = req.body?.portal_slug || req.headers["x-portal-slug"] || null;
        const portalCompany = portalSlug ? await findCompanyByPortalSlug(portalSlug) : null;
        if (portalSlug && !portalCompany) {
            return res.status(404).json({ error: "There is no garage at this address.", code: "PORTAL_NOT_FOUND" });
        }
        if (typeof rawIdentifier !== "string" || typeof password !== "string" || !password) {
            return res.status(400).json({ error: "Enter your phone number or email address and your password." });
        }
        const identifier = parseLoginIdentifier(rawIdentifier, portalCompany?.country_code);
        if (identifier.error) return res.status(400).json({ error: identifier.error, code: "LOGIN_IDENTIFIER_INVALID" });
        if (password.length > 72) {
            return res.status(401).json({ error: "Invalid credentials." });
        }

        const result = await pool.query(
            identifier.type === "email"
                ? "SELECT user_id, email, phone, password, role, staff_id, owner_id, is_active FROM users WHERE LOWER(email) = $1;"
                : "SELECT user_id, email, phone, password, role, staff_id, owner_id, is_active FROM users WHERE phone = $1;",
            [identifier.value]
        );

        const user = result.rows[0];
        const hashToCompare = user ? user.password : DUMMY_HASH;
        const isMatch = await bcrypt.compare(password, hashToCompare);

        // Constant response for invalid user, wrong password, or suspended account (CWE-204 / SEC-14)
        if (!user || !isMatch || !user.is_active) {
            if (user && !user.is_active && isMatch) {
                console.warn(`[AUTH] Login attempt for deactivated account #${user.user_id}`);
            }
            return res.status(401).json({ error: "Invalid credentials." });
        }
        await pool.query(
            "UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE user_id = $1;",
            [user.user_id]
        );

        await deleteCachePattern("garage:cache:users:*");

        const memberships = await pool.query(
            `SELECT company_id,location_id,role,is_default,staff_id,owner_id FROM company_memberships
             WHERE user_id=$1 AND is_active=TRUE ORDER BY is_default DESC,membership_id ASC`, [user.user_id]
        );
        const platformAdmin = await pool.query("SELECT 1 FROM platform_admins WHERE user_id=$1 AND is_active=TRUE", [user.user_id]);
        if (!memberships.rowCount && !platformAdmin.rowCount) return res.status(403).json({ error: "This account is not attached to an active garage.", code: "COMPANY_MEMBERSHIP_REQUIRED" });
        let activeMembership = memberships.rows[0] || null;
        if (portalCompany) {
            const portalMembership = memberships.rows.find((m) => String(m.company_id) === String(portalCompany.company_id));
            const ownsPortal = String(portalCompany.owner_user_id || "") === String(user.user_id);
            if (!portalMembership && !ownsPortal) {
                return res.status(403).json({ error: `This account does not have access to ${portalCompany.display_name}.`, code: "PORTAL_ACCESS_DENIED" });
            }
            if (portalMembership) activeMembership = portalMembership;
        }
        let effectiveLocationId = activeMembership?.location_id || null;
        if (activeMembership && !effectiveLocationId) {
            const locationRes = await pool.query("SELECT location_id FROM workshop_locations WHERE company_id=$1 AND status='active' ORDER BY location_id LIMIT 1", [activeMembership.company_id]);
            effectiveLocationId = locationRes.rows[0]?.location_id || null;
        }

        const detailsResult = await runWithTenant({
            companyId: activeMembership?.company_id || null,
            locationId: effectiveLocationId,
            locationScope: activeMembership?.location_id ? "location" : "company",
            userId: user.user_id,
            isPlatformAdmin: platformAdmin.rowCount > 0,
        }, () => pool.query(
            `SELECT 
                u.user_id,
                u.email,
                u.role,
                m.staff_id,
                m.owner_id,
                u.is_active,
                u.created_at,
                u.last_login,
                COALESCE(s.full_name, o.full_name, 'System Administrator') AS full_name
             FROM users u
             LEFT JOIN company_memberships m ON m.user_id=u.user_id AND m.company_id=$2 AND m.is_active=TRUE
             LEFT JOIN staff_data s ON s.staff_id=m.staff_id AND s.company_id=m.company_id
             LEFT JOIN car_owners o ON o.owner_id=m.owner_id AND o.company_id=m.company_id
             WHERE u.user_id = $1;`,
            [user.user_id, activeMembership?.company_id || null]
        ));

        const safeUser = detailsResult.rows[0] || {
            user_id: user.user_id,
            email: user.email,
            role: user.role,
            staff_id: activeMembership?.staff_id || null,
            owner_id: activeMembership?.owner_id || null,
            is_active: user.is_active,
            full_name: user.email,
        };
        safeUser.company_id = activeMembership?.company_id || null;
        safeUser.location_id = effectiveLocationId;
        safeUser.membership_role = activeMembership?.role || null;
        safeUser.is_platform_admin = platformAdmin.rowCount > 0;
        safeUser.is_super_admin = activeMembership?.role === "owner" || Boolean((await pool.query("SELECT 1 FROM companies WHERE owner_user_id=$1 LIMIT 1", [user.user_id])).rowCount);
        safeUser.memberships = memberships.rows;

        const token = generateToken(safeUser);
        setAuthCookie(res, token);

        return res.json({
            success: true,
            message: "Login successful.",
            token,
            user: safeUser,
        });
    } catch (err) {
        console.error("Login database error:", err);
        res.status(500).json({ error: "Internal authentication error.", details: err.message });
    }
});

// POST /api/auth/change-password (Rate-limited against brute force)
router.post("/change-password", authLimiter, authenticateToken, async (req, res) => {
    const { current_password, new_password } = req.body;
    const userId = req.user?.user_id;

    if (typeof current_password !== "string" || typeof new_password !== "string" || !current_password || !new_password) {
        return res.status(400).json({ error: "Current password and new password strings are required." });
    }

    if (new_password.length < 6 || new_password.length > 72) {
        return res.status(400).json({ error: "New password must be between 6 and 72 characters long." });
    }

    try {
        const userRes = await pool.query(
            "SELECT user_id, email, role, staff_id, owner_id, password FROM users WHERE user_id = $1;",
            [userId]
        );
        if (userRes.rows.length === 0) {
            return res.status(404).json({ error: "User not found." });
        }

        const isMatch = await bcrypt.compare(current_password, userRes.rows[0].password);
        if (!isMatch) {
            return res.status(401).json({ error: "Current password does not match." });
        }

        const newHash = await bcrypt.hash(new_password, 10);
        await pool.query("UPDATE users SET password = $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2;", [
            newHash,
            userId,
        ]);

        // Revoke all previously issued tokens, then mint a fresh token for the caller's active session
        await setCache(`garage:user_pw_changed:${userId}`, Date.now(), 7 * 24 * 60 * 60);
        await deleteCache(`garage:user_active:${userId}`);
        const freshToken = generateToken(userRes.rows[0]);
        setAuthCookie(res, freshToken);

        res.json({ success: true, message: "Password updated successfully.", token: freshToken });
    } catch (err) {
        console.error("Error changing password:", err);
        res.status(500).json({ error: "Failed to update password", details: err.message });
    }
});

// GET /api/auth/me - Verify current session and return fresh user details
router.get("/me", authenticateToken, async (req, res) => {
    try {
        const userId = req.user?.user_id;
        const detailsResult = await pool.query(
            `SELECT 
                u.user_id,
                u.email,
                u.role,
                $2::int AS staff_id,
                $3::varchar AS owner_id,
                u.is_active,
                u.created_at,
                u.last_login,
                COALESCE(s.full_name, o.full_name, 'System Administrator') AS full_name
             FROM users u
             LEFT JOIN staff_data s ON s.staff_id=$2 AND s.company_id=$4
             LEFT JOIN car_owners o ON o.owner_id=$3 AND o.company_id=$4
             WHERE u.user_id = $1;`,
            [userId, req.user.staff_id || null, req.user.owner_id || null, req.user.company_id || null]
        );

        if (detailsResult.rows.length === 0 || !detailsResult.rows[0].is_active) {
            clearAuthCookie(res);
            return res.status(401).json({ error: "Session invalid or account inactive.", code: "SESSION_EXPIRED" });
        }

        const membershipRes = await pool.query(
            `SELECT company_id, location_id, role, staff_id, owner_id FROM company_memberships
             WHERE user_id=$1 AND is_active=TRUE ORDER BY is_default DESC, membership_id ASC`,
            [userId]
        );
        res.json({
            success: true,
            user: { ...detailsResult.rows[0], memberships: membershipRes.rows, company_id: req.user.company_id, location_id: req.user.location_id, membership_role: req.user.membership_role, is_platform_admin: req.user.is_platform_admin, is_super_admin: req.user.is_super_admin },
        });
    } catch (err) {
        console.error("Session verification error:", err);
        res.status(500).json({ error: "Failed to verify session", details: err.message });
    }
});

// POST /api/auth/logout - Clear session cookie
router.post("/logout", (req, res) => {
    clearAuthCookie(res);
    res.json({ success: true, message: "Logged out successfully." });
});

export default router;
