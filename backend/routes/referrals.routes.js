import express from "express";
import crypto from "node:crypto";
import pool from "../db.js";
import { authenticateToken, requireRole } from "../middleware/auth.js";

const router = express.Router();
const rewardTypes = new Set(["next_service_free", "percentage_off", "fixed_service_credit", "free_labor", "parts_credit", "plan_credit", "extra_access"]);
router.use(authenticateToken);

const makeCode = () => crypto.randomBytes(5).toString("hex").toUpperCase();
const snapshotFor = (program) => ({
    reward_type: program.reward_type,
    reward_value: Number(program.reward_value),
    reward_currency: program.reward_currency,
    reward_description: program.reward_description,
    minimum_invoice: Number(program.minimum_invoice),
    maximum_reward: program.maximum_reward == null ? null : Number(program.maximum_reward),
    expires_after_days: Number(program.expires_after_days),
    reward_referrer: program.reward_referrer,
    reward_referred: program.reward_referred,
});

async function issueSnapshotRewards(client, companyId, referralId, referrerUserId, referredUserId, snapshot, actorId) {
    for (const [isRecipient, userId] of [[snapshot.reward_referrer, referrerUserId], [snapshot.reward_referred, referredUserId]]) {
        if (!isRecipient) continue;
        await client.query(
            `INSERT INTO referral_reward_ledger(company_id,referral_id,recipient_user_id,reward_type,reward_snapshot,expires_at,approved_by)
             VALUES($1,$2,$3,$4,$5::jsonb,CURRENT_TIMESTAMP + make_interval(days => $6),$7)
             ON CONFLICT(referral_id,recipient_user_id) DO NOTHING`,
            [companyId, referralId, userId, snapshot.reward_type, JSON.stringify(snapshot), Number(snapshot.expires_after_days) || 180, actorId]
        );
    }
}

router.get("/program", requireRole(["admin"]), async (req, res) => {
    try {
        const result = await pool.query("SELECT program_id,name,is_active,qualification_rule,reward_type,reward_value,reward_currency,reward_description,minimum_invoice,maximum_reward,expires_after_days,reward_referrer,reward_referred,updated_at FROM referral_programs WHERE company_id=$1", [req.user.company_id]);
        return res.json({ success: true, program: result.rows[0] || null });
    } catch (error) {
        console.error("Referral program read failed:", error.message);
        return res.status(500).json({ error: "Referral settings could not be loaded." });
    }
});

router.put("/program", requireRole(["admin"]), async (req, res) => {
    const b = req.body || {};
    const rewardType = String(b.reward_type || "");
    const qualificationRule = String(b.qualification_rule || "admin_confirmation");
    const value = Number(b.reward_value);
    const expiry = Number(b.expires_after_days || 180);
    if (!rewardTypes.has(rewardType)) return res.status(400).json({ error: "Choose a supported referral reward." });
    if (!new Set(["admin_confirmation", "first_paid_invoice"]).has(qualificationRule)) return res.status(400).json({ error: "Choose a supported reward qualification rule." });
    if (!Number.isFinite(value) || value <= 0 || value > 1000000) return res.status(400).json({ error: "Reward value must be greater than zero and within the supported limit." });
    if (!Number.isInteger(expiry) || expiry < 1 || expiry > 3650) return res.status(400).json({ error: "Reward expiry must be between 1 and 3650 days." });
    const companyId = req.user.company_id;
    try {
        const result = await pool.query(
            `INSERT INTO referral_programs(company_id,name,is_active,qualification_rule,reward_type,reward_value,reward_currency,reward_description,minimum_invoice,maximum_reward,expires_after_days,reward_referrer,reward_referred,updated_by,updated_at)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,CURRENT_TIMESTAMP)
             ON CONFLICT(company_id) DO UPDATE SET name=EXCLUDED.name,is_active=EXCLUDED.is_active,
               qualification_rule=EXCLUDED.qualification_rule,reward_type=EXCLUDED.reward_type,
               reward_value=EXCLUDED.reward_value,reward_currency=EXCLUDED.reward_currency,
               reward_description=EXCLUDED.reward_description,minimum_invoice=EXCLUDED.minimum_invoice,
               maximum_reward=EXCLUDED.maximum_reward,expires_after_days=EXCLUDED.expires_after_days,
               reward_referrer=EXCLUDED.reward_referrer,reward_referred=EXCLUDED.reward_referred,
               updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP
             RETURNING program_id,name,is_active,qualification_rule,reward_type,reward_value,reward_currency,reward_description,minimum_invoice,maximum_reward,expires_after_days,reward_referrer,reward_referred,updated_at`,
            [companyId, String(b.name || "Garage referral program").trim().slice(0,120), b.is_active !== false, qualificationRule, rewardType, value,
                String(b.reward_currency || "USD").toUpperCase().slice(0,3), String(b.reward_description || "Referral benefit").trim().slice(0,500),
                Math.max(0, Number(b.minimum_invoice) || 0), b.maximum_reward == null || b.maximum_reward === "" ? null : Math.max(0, Number(b.maximum_reward)),
                expiry, b.reward_referrer !== false, Boolean(b.reward_referred), req.user.user_id]
        );
        await pool.query("INSERT INTO audit_logs(event_type,description,payload_json) VALUES('REFERRAL_PROGRAM_UPDATED','Garage referral reward settings updated',$1::jsonb)", [JSON.stringify({ reward_type: rewardType, qualification_rule: qualificationRule })]);
        return res.json({ success: true, program: result.rows[0] });
    } catch (error) {
        console.error("Referral program update failed:", error.message);
        return res.status(500).json({ error: "Referral settings could not be saved." });
    }
});

router.get("/me", async (req, res) => {
    const companyId = req.user.company_id;
    const userId = req.user.user_id;
    try {
        let referralCode = null;
        if (req.user.membership_role === "car_owner") {
            let codeResult = await pool.query("SELECT code FROM referral_codes WHERE company_id=$1 AND user_id=$2 AND is_active=TRUE", [companyId, userId]);
            if (!codeResult.rowCount) {
                codeResult = await pool.query("INSERT INTO referral_codes(company_id,user_id,code) VALUES($1,$2,$3) ON CONFLICT(company_id,user_id) DO UPDATE SET is_active=TRUE RETURNING code", [companyId, userId, makeCode()]);
            }
            referralCode = codeResult.rows[0]?.code || null;
        }
        const referrals = await pool.query(
            `SELECT r.referral_id,r.status,r.attribution_source,r.created_at,r.confirmed_at,r.note,
                    ru.email AS referred_email, COALESCE(ro.full_name,ru.email) AS referred_name,
                    COALESCE(p.full_name,pu.email) AS referrer_name
             FROM referrals r
             JOIN users ru ON ru.user_id=r.referred_user_id
             LEFT JOIN car_owners ro ON ro.owner_id=ru.owner_id
             JOIN users pu ON pu.user_id=r.referrer_user_id
             LEFT JOIN car_owners p ON p.owner_id=pu.owner_id
             WHERE r.company_id=$1 AND (r.referrer_user_id=$2 OR r.referred_user_id=$2)
             ORDER BY r.created_at DESC LIMIT 100`, [companyId,userId]
        );
        const rewards = await pool.query("SELECT reward_id,reward_type,reward_snapshot,status,expires_at,redeemed_at FROM referral_reward_ledger WHERE company_id=$1 AND recipient_user_id=$2 ORDER BY created_at DESC", [companyId,userId]);
        return res.json({ success: true, user_id: userId, referral_code: referralCode, referrals: referrals.rows, rewards: rewards.rows });
    } catch (error) {
        console.error("Personal referrals could not be loaded:", error.message);
        return res.status(500).json({ error: "Your referral details could not be loaded." });
    }
});

router.post("/claim", async (req, res) => {
    const code = String(req.body?.referral_code || "").trim().toUpperCase();
    if (!code || code.length > 24) return res.status(400).json({ error: "Enter a valid referral code." });
    if (req.user.membership_role !== "car_owner") return res.status(403).json({ error: "Only a garage customer can claim a customer referral." });
    try {
        const match = await pool.query(
            `SELECT c.user_id AS referrer_user_id,p.*
             FROM referral_codes c JOIN referral_programs p ON p.company_id=c.company_id
             JOIN company_memberships m ON m.company_id=c.company_id AND m.user_id=c.user_id AND m.is_active=TRUE AND m.role='car_owner'
             WHERE c.company_id=$1 AND c.code=$2 AND c.is_active=TRUE AND p.is_active=TRUE`,
            [req.user.company_id,code]
        );
        if (!match.rowCount) return res.status(404).json({ error: "This referral code is not active for this garage." });
        const referrerUserId = match.rows[0].referrer_user_id;
        if (referrerUserId === req.user.user_id) return res.status(400).json({ error: "You cannot claim your own referral code." });
        const snapshot = snapshotFor(match.rows[0]);
        const result = await pool.query(
            `INSERT INTO referrals(company_id,referrer_user_id,referred_user_id,referral_code_id,status,attribution_source,qualification_rule_snapshot,reward_snapshot,note)
             SELECT $1,$2,$3,c.referral_code_id,'pending','code',$4,$5::jsonb,'Customer entered a referral code'
             FROM referral_codes c WHERE c.company_id=$1 AND c.code=$6 AND c.user_id=$2
             ON CONFLICT(company_id,referred_user_id) DO NOTHING RETURNING referral_id,status,created_at`,
            [req.user.company_id,referrerUserId,req.user.user_id,match.rows[0].qualification_rule,JSON.stringify(snapshot),code]
        );
        if (!result.rowCount) return res.status(409).json({ error: "A referral has already been recorded for your account." });
        return res.status(201).json({ success: true, referral: result.rows[0], message: "Referral recorded. The garage admin will confirm it." });
    } catch (error) {
        console.error("Referral claim failed:", error.message);
        return res.status(500).json({ error: "Referral code could not be recorded." });
    }
});

router.get("/", requireRole(["admin"]), async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT r.referral_id,r.referrer_user_id,r.referred_user_id,r.status,r.attribution_source,
                    r.created_at,r.confirmed_at,r.note,r.rejection_reason,
                    COALESCE(referrer.full_name,referrer.email) AS referrer_name,
                    COALESCE(referred.full_name,referred.email) AS referred_name,
                    (SELECT COUNT(*)::int FROM referral_reward_ledger l WHERE l.referral_id=r.referral_id) AS rewards_issued
             FROM referrals r
             JOIN (SELECT u.user_id,u.email,COALESCE(o.full_name,s.full_name) AS full_name FROM users u LEFT JOIN car_owners o ON o.owner_id=u.owner_id LEFT JOIN staff_data s ON s.staff_id=u.staff_id) referrer ON referrer.user_id=r.referrer_user_id
             JOIN (SELECT u.user_id,u.email,COALESCE(o.full_name,s.full_name) AS full_name FROM users u LEFT JOIN car_owners o ON o.owner_id=u.owner_id LEFT JOIN staff_data s ON s.staff_id=u.staff_id) referred ON referred.user_id=r.referred_user_id
             WHERE r.company_id=$1 ORDER BY r.created_at DESC LIMIT 500`, [req.user.company_id]
        );
        return res.json({ success: true, referrals: result.rows });
    } catch (error) {
        console.error("Referral list failed:", error.message);
        return res.status(500).json({ error: "Referrals could not be loaded." });
    }
});

router.post("/confirm", requireRole(["admin"]), async (req, res) => {
    const referrerUserId = Number(req.body?.referrer_user_id);
    const referredUserId = Number(req.body?.referred_user_id);
    const companyId = req.user.company_id;
    if (![referrerUserId,referredUserId].every((id) => Number.isSafeInteger(id) && id > 0) || referrerUserId === referredUserId) {
        return res.status(400).json({ error: "Enter two different valid user IDs for the referrer and referred customer." });
    }
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const people = await client.query(
            `SELECT m.user_id,m.role FROM company_memberships m JOIN users u ON u.user_id=m.user_id
             WHERE m.company_id=$1 AND m.user_id=ANY($2::int[]) AND m.is_active=TRUE AND u.is_active=TRUE`,
            [companyId,[referrerUserId,referredUserId]]
        );
        if (people.rowCount !== 2 || !people.rows.every((p) => p.role === "car_owner")) {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "Both people must be active car-owner customers in this garage." });
        }
        const priorRes = await client.query("SELECT * FROM referrals WHERE company_id=$1 AND referred_user_id=$2 FOR UPDATE", [companyId,referredUserId]);
        let program = null;
        let snapshot;
        let qualificationRule;
        if (priorRes.rowCount) {
            program = { qualification_rule: priorRes.rows[0].qualification_rule_snapshot };
            snapshot = priorRes.rows[0].reward_snapshot;
            qualificationRule = priorRes.rows[0].qualification_rule_snapshot;
        } else {
            const programRes = await client.query("SELECT * FROM referral_programs WHERE company_id=$1 AND is_active=TRUE", [companyId]);
            if (!programRes.rowCount) {
                await client.query("ROLLBACK");
                return res.status(409).json({ error: "Enable and configure the garage referral program first." });
            }
            program = programRes.rows[0];
            snapshot = snapshotFor(program);
            qualificationRule = program.qualification_rule;
        }
        const status = qualificationRule === "admin_confirmation" ? "rewarded" : "pending";
        let referralRes;
        if (priorRes.rowCount) {
            const prior = priorRes.rows[0];
            if (prior.referrer_user_id !== referrerUserId || prior.status !== "pending") {
                await client.query("ROLLBACK");
                return res.status(409).json({ error: "This customer's referral is already assigned to another user or was already resolved." });
            }
            referralRes = await client.query(
                `UPDATE referrals SET status=$1,confirmed_by=$2,confirmed_at=CURRENT_TIMESTAMP,
                 note=$3 WHERE referral_id=$4 RETURNING *`,
                [status,req.user.user_id,String(req.body?.note || prior.note || "Admin confirmed referral").slice(0,500),prior.referral_id]
            );
        } else {
            referralRes = await client.query(
                `INSERT INTO referrals(company_id,referrer_user_id,referred_user_id,status,attribution_source,confirmed_by,confirmed_at,qualification_rule_snapshot,reward_snapshot,note)
                 VALUES($1,$2,$3,$4,'admin',$5,CURRENT_TIMESTAMP,$6,$7::jsonb,$8) RETURNING *`,
                [companyId,referrerUserId,referredUserId,status,req.user.user_id,qualificationRule,JSON.stringify(snapshot),String(req.body?.note || "Admin confirmed referral").slice(0,500)]
            );
        }
        if (!referralRes.rowCount) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: "This customer already has a referral record in this garage." });
        }
        const referral = referralRes.rows[0];
        if (qualificationRule === "admin_confirmation") {
            await issueSnapshotRewards(client, companyId, referral.referral_id, referrerUserId, referredUserId, snapshot, req.user.user_id);
        }
        await client.query("INSERT INTO audit_logs(event_type,description,payload_json) VALUES('REFERRAL_CONFIRMED',$1,$2::jsonb)", [`Referral confirmed by admin for user ${referredUserId}`, JSON.stringify({ referral_id: referral.referral_id, referrer_user_id: referrerUserId, referred_user_id: referredUserId })]);
        await client.query("COMMIT");
        return res.status(201).json({ success: true, referral, rewards_issued: qualificationRule === "admin_confirmation" });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Referral confirmation failed:", error.message);
        return res.status(500).json({ error: "Referral could not be confirmed." });
    } finally {
        client.release();
    }
});

router.post("/rewards/:id/redeem", requireRole(["admin"]), async (req, res) => {
    const rewardId = Number(req.params.id);
    const invoiceId = String(req.body?.invoice_id || "").trim();
    if (!Number.isSafeInteger(rewardId) || rewardId < 1 || !invoiceId) return res.status(400).json({ error: "Reward ID and invoice ID are required." });
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const rewardRes = await client.query("SELECT * FROM referral_reward_ledger WHERE reward_id=$1 AND company_id=$2 FOR UPDATE", [rewardId,req.user.company_id]);
        const reward = rewardRes.rows[0];
        if (!reward || reward.status !== "available" || (reward.expires_at && new Date(reward.expires_at) <= new Date())) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: "This referral reward is unavailable, expired, or already used." });
        }
        const invoiceRes = await client.query(
            `SELECT i.invoice_id,i.work_order_id,i.owner_id,i.status,i.total_amount,i.referral_reward_id,i.currency_code_snapshot,
                    u.user_id AS customer_user_id
             FROM invoice_data i LEFT JOIN users u ON u.owner_id=i.owner_id
             WHERE i.invoice_id=$1 FOR UPDATE OF i`, [invoiceId]
        );
        const invoice = invoiceRes.rows[0];
        if (!invoice || invoice.status !== "pending" || invoice.referral_reward_id || invoice.customer_user_id !== reward.recipient_user_id) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: "Use this reward only on a pending invoice belonging to its recipient." });
        }
        const terms = reward.reward_snapshot || {};
        if (!["next_service_free", "percentage_off", "fixed_service_credit", "free_labor", "parts_credit"].includes(terms.reward_type)) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: "This reward is a plan or access benefit and cannot be applied to an invoice." });
        }
        if (terms.reward_currency && invoice.currency_code_snapshot && terms.reward_currency !== invoice.currency_code_snapshot) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: "This reward uses a different currency from the invoice." });
        }
        if (Number(invoice.total_amount) < Number(terms.minimum_invoice || 0)) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: "This invoice does not meet the reward minimum." });
        }
        const rate = Number(terms.reward_value || 0);
        let eligibleBase = Number(invoice.total_amount);
        if (["free_labor", "parts_credit"].includes(terms.reward_type)) {
            const itemType = terms.reward_type === "free_labor" ? "labor" : "part";
            const eligible = await client.query("SELECT COALESCE(SUM(total_price),0) AS amount FROM work_order_items WHERE work_order_id=$1 AND item_type::text=$2", [invoice.work_order_id,itemType]);
            eligibleBase = Number(eligible.rows[0]?.amount || 0);
        }
        let credit = terms.reward_type === "percentage_off" ? Number(invoice.total_amount) * rate / 100
            : terms.reward_type === "next_service_free" ? Math.min(eligibleBase, Number(terms.maximum_reward ?? rate))
            : Math.min(eligibleBase, rate);
        if (terms.maximum_reward != null) credit = Math.min(credit, Number(terms.maximum_reward));
        credit = Math.min(Number(invoice.total_amount), Math.max(0, Number(credit.toFixed(2))));
        if (credit <= 0) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: "The configured reward has no usable value." });
        }
        await client.query("UPDATE invoice_data SET referral_credit_amount=$1,referral_reward_id=$2 WHERE invoice_id=$3", [credit,rewardId,invoice.invoice_id]);
        await client.query("UPDATE referral_reward_ledger SET status='redeemed',redeemed_invoice_id=$1,redeemed_at=CURRENT_TIMESTAMP WHERE reward_id=$2", [invoice.invoice_id,rewardId]);
        await client.query("INSERT INTO audit_logs(event_type,description,payload_json) VALUES('REFERRAL_REWARD_REDEEMED',$1,$2::jsonb)", [`Referral credit ${credit} applied to invoice ${invoice.invoice_id}`, JSON.stringify({ reward_id: rewardId, invoice_id: invoice.invoice_id, credit })]);
        await client.query("COMMIT");
        return res.json({ success: true, invoice_id: invoice.invoice_id, credit_applied: credit });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Referral reward redemption failed:", error.message);
        return res.status(500).json({ error: "Referral reward could not be redeemed." });
    } finally {
        client.release();
    }
});

export default router;
