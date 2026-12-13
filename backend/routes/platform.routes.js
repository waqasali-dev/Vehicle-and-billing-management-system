import express from "express";
import pool from "../db.js";
import { authenticateToken, requirePlatformAdmin } from "../middleware/auth.js";

const router = express.Router();
router.use(authenticateToken, requirePlatformAdmin);

router.get("/overview", async (_req, res) => {
    try {
        const [counts, trends, state] = await Promise.all([
            pool.query(`SELECT
                (SELECT COUNT(*)::int FROM companies) AS total_companies,
                (SELECT COUNT(*)::int FROM companies WHERE status='active') AS active_companies,
                (SELECT COUNT(*)::int FROM companies WHERE status='trial') AS trial_companies,
                (SELECT COUNT(*)::int FROM companies WHERE status='suspended') AS suspended_companies,
                (SELECT COUNT(*)::int FROM workshop_locations WHERE status='active') AS active_locations,
                (SELECT COUNT(*)::int FROM company_memberships WHERE is_active=TRUE) AS active_members,
                (SELECT COUNT(*)::int FROM users WHERE is_active=TRUE) AS active_login_accounts,
                (SELECT COUNT(*)::int FROM vehicles) AS vehicles,
                (SELECT COUNT(*)::int FROM work_order_data) AS work_orders,
                (SELECT COUNT(*)::int FROM referrals WHERE status IN ('qualified','rewarded')) AS qualified_referrals`),
            pool.query(`SELECT DATE_TRUNC('month',created_at)::date AS month, COUNT(*)::int AS companies
                FROM companies WHERE created_at >= CURRENT_DATE - INTERVAL '11 months'
                GROUP BY 1 ORDER BY 1`),
            pool.query("SELECT is_enabled,maintenance_message,changed_at,planned_resume_at FROM platform_state WHERE singleton_id=1"),
        ]);
        return res.json({ success: true, counts: counts.rows[0], signup_trend: trends.rows, platform: state.rows[0] });
    } catch (error) {
        console.error("Platform overview failed:", error.message);
        return res.status(500).json({ error: "Platform overview could not be loaded." });
    }
});

router.get("/companies", async (req, res) => {
    const search = String(req.query.search || "").trim().slice(0, 120);
    try {
        const result = await pool.query(
            `SELECT c.company_id,c.display_name,c.legal_name,c.status,c.plan_code,c.created_at,
                    (SELECT COUNT(*)::int FROM workshop_locations l WHERE l.company_id=c.company_id) AS locations,
                    (SELECT COUNT(*)::int FROM company_memberships m WHERE m.company_id=c.company_id AND m.is_active) AS members,
                    (SELECT u.email FROM company_memberships m JOIN users u ON u.user_id=m.user_id
                     WHERE m.company_id=c.company_id AND m.role='owner' ORDER BY m.membership_id LIMIT 1) AS owner_email
             FROM companies c
             WHERE $1='' OR c.display_name ILIKE '%'||$1||'%' OR c.legal_name ILIKE '%'||$1||'%'
                OR EXISTS (SELECT 1 FROM company_memberships m JOIN users u ON u.user_id=m.user_id
                           WHERE m.company_id=c.company_id AND m.role='owner' AND u.email ILIKE '%'||$1||'%')
             ORDER BY c.created_at DESC LIMIT 250`, [search]
        );
        return res.json({ success: true, companies: result.rows });
    } catch (error) {
        console.error("Platform company search failed:", error.message);
        return res.status(500).json({ error: "Garage accounts could not be loaded." });
    }
});

router.patch("/companies/:id/status", async (req, res) => {
    const companyId = Number(req.params.id);
    const status = String(req.body?.status || "");
    const reason = String(req.body?.reason || "").trim();
    if (!Number.isSafeInteger(companyId) || companyId < 1) return res.status(400).json({ error: "A valid garage account ID is required." });
    if (!["active", "trial", "suspended", "closed"].includes(status)) return res.status(400).json({ error: "Status must be active, trial, suspended, or closed." });
    if (reason.length < 5 || reason.length > 500) return res.status(400).json({ error: "Provide a reason between 5 and 500 characters." });
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await client.query("UPDATE companies SET status=$1,updated_at=CURRENT_TIMESTAMP WHERE company_id=$2 RETURNING company_id,display_name,status", [status, companyId]);
        if (!result.rowCount) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Garage account not found." });
        }
        await client.query("INSERT INTO platform_audit_logs(actor_user_id,action,company_id,reason) VALUES($1,$2,$3,$4)", [req.user.user_id, `company_${status}`, companyId, reason]);
        await client.query("COMMIT");
        return res.json({ success: true, company: result.rows[0] });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Company status update failed:", error.message);
        return res.status(500).json({ error: "Garage account status could not be changed." });
    } finally {
        client.release();
    }
});

router.get("/state", async (_req, res) => {
    try {
        const result = await pool.query("SELECT is_enabled,maintenance_message,changed_by,changed_at,planned_resume_at FROM platform_state WHERE singleton_id=1");
        return res.json({ success: true, state: result.rows[0] });
    } catch (error) {
        return res.status(500).json({ error: "Platform state could not be loaded." });
    }
});

router.put("/state", async (req, res) => {
    const isEnabled = req.body?.is_enabled;
    const reason = String(req.body?.reason || "").trim();
    const message = String(req.body?.maintenance_message || "The service is temporarily paused. Please try again soon.").trim().slice(0, 500);
    if (typeof isEnabled !== "boolean") return res.status(400).json({ error: "is_enabled must be true or false." });
    if (reason.length < 5 || reason.length > 500) return res.status(400).json({ error: "Provide a reason between 5 and 500 characters." });
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await client.query(
            `UPDATE platform_state SET is_enabled=$1,maintenance_message=$2,changed_by=$3,changed_at=CURRENT_TIMESTAMP
             WHERE singleton_id=1 RETURNING is_enabled,maintenance_message,changed_at,planned_resume_at`,
            [isEnabled, message || "The service is temporarily paused. Please try again soon.", req.user.user_id]
        );
        await client.query("INSERT INTO platform_audit_logs(actor_user_id,action,reason,details) VALUES($1,$2,$3,$4::jsonb)", [req.user.user_id, isEnabled ? "platform_resumed" : "platform_paused", reason, JSON.stringify({ maintenance_message: message })]);
        await client.query("COMMIT");
        return res.json({ success: true, state: result.rows[0] });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Platform state update failed:", error.message);
        return res.status(500).json({ error: "Platform availability could not be changed." });
    } finally {
        client.release();
    }
});

router.get("/audit", async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    try {
        const result = await pool.query(
            `SELECT a.log_id,a.action,a.company_id,c.display_name AS company_name,a.reason,a.details,a.created_at,u.email AS actor_email
             FROM platform_audit_logs a LEFT JOIN companies c USING(company_id) LEFT JOIN users u ON u.user_id=a.actor_user_id
             ORDER BY a.created_at DESC LIMIT $1`, [limit]
        );
        return res.json({ success: true, audit: result.rows });
    } catch (error) {
        return res.status(500).json({ error: "Platform audit history could not be loaded." });
    }
});

router.post("/admins", async (req, res) => {
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!email || !email.includes("@")) return res.status(400).json({ error: "An existing account email is required." });
    try {
        const result = await pool.query(
            `INSERT INTO platform_admins(user_id,granted_by,is_active)
             SELECT user_id,$2,TRUE FROM users WHERE LOWER(email)=LOWER($1)
             ON CONFLICT(user_id) DO UPDATE SET granted_by=EXCLUDED.granted_by,granted_at=CURRENT_TIMESTAMP,is_active=TRUE
             RETURNING user_id`, [email,req.user.user_id]
        );
        if (!result.rowCount) return res.status(404).json({ error: "No existing user has that email." });
        await pool.query("INSERT INTO platform_audit_logs(actor_user_id,action,reason,details) VALUES($1,'platform_admin_granted','Existing user granted platform access',$2::jsonb)", [req.user.user_id,JSON.stringify({ user_id: result.rows[0].user_id })]);
        return res.status(201).json({ success: true, user_id: result.rows[0].user_id });
    } catch (error) {
        console.error("Platform admin grant failed:", error.message);
        return res.status(500).json({ error: "Platform administrator could not be added." });
    }
});

export default router;
