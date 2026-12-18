import express from "express";
import bcrypt from "bcrypt";
import pool from "../db.js";
import { getCache, setCache, deleteCache, deleteCachePattern } from "../redis.js";
import { authenticateToken, requireRole } from "../middleware/auth.js";
import { normalizePhone, normalizeEmail, companyCountry } from "../utils/loginIdentity.js";

const router = express.Router();

// GET /api/users - Get all users (Admin only)
router.get("/", authenticateToken, requireRole(["admin"]), async (req, res) => {
    const cacheKey = `garage:cache:users:${req.user.company_id}`;

    try {
        const cachedUsers = await getCache(cacheKey);
        if (cachedUsers) {
            return res.json({ success: true, source: "redis", data: cachedUsers });
        }

        const query = `
            SELECT 
                u.user_id,
                u.email,
                u.phone,
                CASE WHEN m.role='company_admin' THEN 'admin' ELSE m.role END AS role,
                m.staff_id,
                m.owner_id,
                u.is_active,
                u.last_login,
                u.created_at,
                u.updated_at,
                s.full_name AS staff_name,
                s.role AS staff_role,
                s.phone_number AS staff_phone,
                s.hourly_rate AS staff_hourly_rate,
                o.full_name AS owner_name,
                o.phone_number AS owner_phone,
                o.is_vip AS owner_is_vip
            FROM users u
            JOIN company_memberships m ON m.user_id=u.user_id AND m.company_id=$1 AND m.is_active=TRUE
            LEFT JOIN staff_data s ON s.staff_id=m.staff_id AND s.company_id=m.company_id
            LEFT JOIN car_owners o ON o.owner_id=m.owner_id AND o.company_id=m.company_id
            WHERE m.role NOT IN ('owner','company_admin')
              -- a garage admin sees their own garage's team plus the company's customers
              AND ($2::bigint IS NULL OR m.location_id IS NULL OR m.location_id = $2)
            ORDER BY u.user_id DESC;
        `;
        const result = await pool.query(query, [req.user.company_id, req.user.location_scope === "location" ? req.user.location_id : null]);

        const formattedUsers = result.rows.map((row) => {
            let linkedName = "Admin Superuser";
            let details = "";
            if (row.role === "staff") {
                linkedName = row.staff_name
                    ? `${row.staff_name} (${row.staff_role || "Staff"})`
                    : `Staff ID #${row.staff_id}`;
                if (row.staff_phone) details = `Phone: ${row.staff_phone}`;
            } else if (row.role === "car_owner") {
                linkedName = row.owner_name
                    ? `${row.owner_name} (Car Owner${row.owner_is_vip ? " - VIP" : ""})`
                    : `Owner ID #${row.owner_id}`;
                if (row.owner_phone) details = `Phone: ${row.owner_phone}`;
            } else if (row.role === "admin") {
                linkedName = "System Administrator (Root)";
            }

            return {
                ...row,
                linkedName,
                details,
            };
        });

        await setCache(cacheKey, formattedUsers, 600);

        res.json({ success: true, source: "postgres", data: formattedUsers });
    } catch (err) {
        console.error("Error fetching users from database:", err);
        res.status(500).json({ error: "Failed to fetch users from database", details: err.message });
    }
});

// POST /api/admin/create-user
export const handleCreateUser = async (req, res) => {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const {
            role,
            email,
            password,
            is_active = true,
            staff_name,
            staff_role,
            staff_phone,
            staff_address,
            staff_hourly_rate,
            existing_owner_id,
            owner_name,
            owner_phone,
            owner_address,
            owner_is_vip,
            vat_number,
            owner_vat,
        } = req.body;
        const cleanOwnerVat = vat_number !== undefined ? vat_number : owner_vat;

        if (!password || !role) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                error: "Role and Password are required fields.",
            });
        }

        // Garage administrators may add operational users only. A garage admin
        // account can be provisioned only by the owner-only portfolio endpoint.
        const validRoles = ["staff", "car_owner"];
        if (!validRoles.includes(role)) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                error: `Invalid role '${role}'. Must be one of: ${validRoles.join(", ")}`,
            });
        }

        // Logins are identified by phone number. Email is optional.
        if (email !== undefined && email !== null && typeof email !== "string") {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "Email must be text." });
        }
        let targetEmail = null;
        if (typeof email === "string" && email.trim()) {
            targetEmail = normalizeEmail(email);
            if (!targetEmail) {
                await client.query("ROLLBACK");
                return res.status(400).json({ error: "That email address does not look right.", field: "email" });
            }
        }
        if (typeof password !== "string" || password.length < 6 || password.length > 72) {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "The password must be 6 to 72 characters." , field: "password" });
        }
        const country = await companyCountry(req.user.company_id, client);
        const rawPhone = role === "staff" ? staff_phone : owner_phone;
        let loginPhone = null;
        if (rawPhone !== undefined && rawPhone !== null && rawPhone !== "") {
            if (typeof rawPhone !== "string") {
                await client.query("ROLLBACK");
                return res.status(400).json({ error: "Phone number must be text." , field: "phone" });
            }
            loginPhone = normalizePhone(rawPhone, country);
            if (!loginPhone) {
                await client.query("ROLLBACK");
                return res.status(400).json({ error: "That phone number does not look right. Check the digits, or add the country code (e.g. +92).", field: "phone" });
            }
        }
        let targetStaffId = null;
        let targetOwnerId = null;

        if (role === "staff") {
            if (!staff_name || !staff_role || !loginPhone) {
                await client.query("ROLLBACK");
                return res.status(400).json({
                    error: "Full name, job role and phone number are required to add a staff member.",
                });
            }

            if (targetEmail) {
                const checkStaff = await client.query(
                    "SELECT staff_id FROM staff_data WHERE LOWER(email) = LOWER($1);",
                    [targetEmail]
                );
                if (checkStaff.rows.length > 0) {
                    await client.query("ROLLBACK");
                    return res.status(409).json({
                        error: `A staff member in this garage already uses the email ${targetEmail}.`,
                    });
                }
            }

            const insertStaffQuery = `
                INSERT INTO staff_data (
                    full_name,
                    role,
                    email,
                    phone_number,
                    residential_address,
                    hourly_rate,
                    is_active
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7)
                RETURNING staff_id, full_name, email;
            `;
            const staffResult = await client.query(insertStaffQuery, [
                staff_name.trim(),
                staff_role.trim(),
                targetEmail,
                loginPhone,
                staff_address ? staff_address.trim() : null,
                staff_hourly_rate ? parseFloat(staff_hourly_rate) : 0.0,
                Boolean(is_active),
            ]);

            targetStaffId = staffResult.rows[0].staff_id;
        } else if (role === "car_owner") {
            if (existing_owner_id) {
                const checkExisting = await client.query(
                    "SELECT * FROM car_owners WHERE owner_id = $1;",
                    [existing_owner_id]
                );

                if (checkExisting.rows.length === 0) {
                    await client.query("ROLLBACK");
                    return res.status(404).json({
                        error: `Car owner profile '${existing_owner_id}' not found in database.`,
                    });
                }

                const checkExistingUser = await client.query(
                    "SELECT user_id FROM users WHERE owner_id = $1;",
                    [existing_owner_id]
                );
                if (checkExistingUser.rows.length > 0) {
                    await client.query("ROLLBACK");
                    return res.status(409).json({
                        error: `A user portal account is already linked to car owner '${existing_owner_id}'.`,
                    });
                }

                if (owner_name || owner_phone || targetEmail || owner_address || owner_is_vip !== undefined || cleanOwnerVat !== undefined) {
                    await client.query(
                        `UPDATE car_owners
                         SET
                            full_name = COALESCE($1, full_name),
                            phone_number = COALESCE($2, phone_number),
                            email_address = COALESCE($3, email_address),
                            billing_address = COALESCE($4, billing_address),
                            is_vip = COALESCE($5, is_vip),
                            vat_number = COALESCE($6, vat_number)
                         WHERE owner_id = $7;`,
                        [
                            owner_name ? owner_name.trim() : null,
                            owner_phone ? loginPhone : null,
                            targetEmail || null,
                            owner_address ? owner_address.trim() : null,
                            owner_is_vip !== undefined ? Boolean(owner_is_vip) : null,
                            cleanOwnerVat !== undefined ? (cleanOwnerVat ? cleanOwnerVat.trim() : "") : null,
                            existing_owner_id,
                        ]
                    );
                }

                targetOwnerId = existing_owner_id;
                if (!loginPhone) {
                    loginPhone = normalizePhone(checkExisting.rows[0].phone_number || "", country);
                    if (!loginPhone) {
                        await client.query("ROLLBACK");
                        return res.status(400).json({ error: "This customer's saved phone number is not valid. Enter their phone number.", field: "phone" });
                    }
                }
            } else {
                if (!owner_name || !loginPhone) {
                    await client.query("ROLLBACK");
                    return res.status(400).json({
                        error: "Full name and phone number are required to add a customer.",
                    });
                }

                const insertOwnerQuery = `
                    INSERT INTO car_owners (
                        full_name,
                        phone_number,
                        email_address,
                        billing_address,
                        is_vip,
                        vat_number
                    )
                    VALUES ($1, $2, $3, $4, $5, $6)
                    RETURNING owner_id, full_name, email_address, vat_number;
                `;
                const ownerResult = await client.query(insertOwnerQuery, [
                    owner_name.trim(),
                    loginPhone,
                    targetEmail,
                    owner_address ? owner_address.trim() : null,
                    Boolean(owner_is_vip),
                    cleanOwnerVat ? cleanOwnerVat.trim() : null,
                ]);

                targetOwnerId = ownerResult.rows[0].owner_id;
            }
        }

        // One login per person across the platform. If this phone number already
        // has a login (for example at another garage), attach this garage's
        // profile to it instead of creating a second account.
        const existingByPhone = await client.query("SELECT user_id, email, phone, role, staff_id, owner_id, is_active, created_at, updated_at FROM users WHERE phone = $1", [loginPhone]);
        const existingByEmail = targetEmail ? await client.query("SELECT user_id FROM users WHERE LOWER(email) = $1", [targetEmail]) : { rows: [] };
        const phoneUser = existingByPhone.rows[0] || null;
        if (existingByEmail.rows[0] && (!phoneUser || existingByEmail.rows[0].user_id !== phoneUser.user_id)) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: `The email ${targetEmail} already belongs to a different account. Leave email empty or use another one.`, field: "email" });
        }

        let userRow;
        let linkedExisting = false;
        if (phoneUser) {
            const alreadyHere = await client.query(
                "SELECT 1 FROM company_memberships WHERE company_id=$1 AND user_id=$2 AND is_active=TRUE", [req.user.company_id, phoneUser.user_id]);
            if (alreadyHere.rowCount) {
                await client.query("ROLLBACK");
                return res.status(409).json({ error: `${loginPhone} already has an account in this garage.`, field: "phone" });
            }
            if (targetEmail && !phoneUser.email) {
                await client.query("UPDATE users SET email=$1, updated_at=CURRENT_TIMESTAMP WHERE user_id=$2", [targetEmail, phoneUser.user_id]);
            }
            userRow = { ...phoneUser, email: phoneUser.email || targetEmail };
            // Someone who worked here before and has no access anywhere now (their
            // garage was deleted, or they left) starts again with the new password.
            if (!phoneUser.is_active) {
                const history = (await client.query(
                    `SELECT COUNT(*) FILTER (WHERE company_id=$1)::int AS here, COUNT(*) FILTER (WHERE is_active)::int AS active
                     FROM company_memberships WHERE user_id=$2`, [req.user.company_id, phoneUser.user_id])).rows[0];
                if (history.here > 0 && history.active === 0) {
                    await client.query("UPDATE users SET is_active=TRUE, password=$1, updated_at=CURRENT_TIMESTAMP WHERE user_id=$2",
                        [await bcrypt.hash(password, 10), phoneUser.user_id]);
                    await deleteCache(`garage:user_active:${phoneUser.user_id}`);
                    userRow.is_active = true;
                }
            }
            linkedExisting = true;
        } else {
            const password_hash = await bcrypt.hash(password, 10);
            const userResult = await client.query(
                `INSERT INTO users (email, phone, password, role, staff_id, owner_id, is_active)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)
                 RETURNING user_id, email, phone, role, staff_id, owner_id, is_active, created_at, updated_at;`,
                [targetEmail, loginPhone, password_hash, role, targetStaffId, targetOwnerId, Boolean(is_active)]
            );
            userRow = userResult.rows[0];
        }
        const userResult = { rows: [userRow] };

        const membershipRole = role;
        await client.query(
            `INSERT INTO company_memberships(company_id,location_id,user_id,role,is_default,staff_id,owner_id)
             VALUES($1,$2,$3,$4,FALSE,$5,$6)
             ON CONFLICT(company_id,user_id) DO UPDATE SET role=EXCLUDED.role,is_active=TRUE,location_id=EXCLUDED.location_id,removed_at=NULL,
               staff_id=EXCLUDED.staff_id,owner_id=EXCLUDED.owner_id`,
            // Staff belong to the garage that hired them; customers belong to the whole company.
            [req.user.company_id, membershipRole === "car_owner" ? null : (req.user.location_id || null), userResult.rows[0].user_id, membershipRole, targetStaffId, targetOwnerId]
        );

        await client.query("COMMIT");

        await deleteCachePattern("garage:cache:users:*");
        await deleteCachePattern("garage:cache:owners:*");
        await deleteCachePattern("garage:cache:owner:details:*");
        await deleteCachePattern("garage:cache:staff:*");

        return res.status(201).json({
            success: true,
            linked_existing: linkedExisting,
            message: linkedExisting
                ? `${loginPhone} already had a login, so it now also opens this garage. They keep their existing password.`
                : `Login created for ${loginPhone}.`,
            user: userResult.rows[0],
        });
    } catch (err) {
        await client.query("ROLLBACK");
        console.error("Database error while creating user:", err);
        return res.status(500).json({
            error: "Database error during user account creation.",
            details: err.message,
        });
    } finally {
        client.release();
    }
};

router.post("/create", authenticateToken, requireRole(["admin"]), handleCreateUser);

// PATCH /api/users/:id/status
router.patch("/:id/status", authenticateToken, requireRole(["admin"]), async (req, res) => {
    try {
        const userId = parseInt(req.params.id, 10);
        const { is_active } = req.body;

        if (isNaN(userId)) {
            return res.status(400).json({ error: "Invalid user ID" });
        }

        if (typeof is_active !== "boolean") {
            return res.status(400).json({ error: "Boolean field 'is_active' is required." });
        }

        const result = await pool.query(
            `UPDATE company_memberships SET is_active=$1
             WHERE user_id=$2 AND company_id=$3 AND role NOT IN ('owner','company_admin')
             RETURNING user_id, role, staff_id, owner_id, is_active`,
            [is_active, userId, req.user.company_id]
        );

        if (result.rows.length === 0) {
            const target = await pool.query("SELECT role FROM company_memberships WHERE user_id=$1 AND company_id=$2", [userId, req.user.company_id]);
            if (target.rows.length && ["owner", "company_admin"].includes(target.rows[0].role)) return res.status(403).json({ error: "Garage admins cannot change an owner or garage administrator's status." });
            return res.status(404).json({ error: "User is not a member of this garage." });
        }
        const user = result.rows[0];

        if (user.staff_id) {
            await pool.query(
                "UPDATE staff_data SET is_active = $1 WHERE staff_id = $2 AND company_id=$3;",
                [Boolean(is_active), user.staff_id, req.user.company_id]
            );
        }

        await deleteCache(`garage:user_active:${userId}`);
        await deleteCachePattern("garage:cache:users:*");
        await deleteCachePattern("garage:cache:staff:*");
        await deleteCachePattern("garage:cache:owners:*");
        await deleteCachePattern("garage:cache:owner:details:*");
        await deleteCachePattern("garage:cache:schedules:*");

        return res.json({
            success: true,
            message: `User status updated to ${is_active ? "ACTIVE" : "SUSPENDED"}`,
            user: result.rows[0],
        });
    } catch (err) {
        console.error("Error updating user status in database:", err);
        res.status(500).json({ error: "Failed to update status in database", details: err.message });
    }
});

// DELETE /api/users/:id - Soft deactivate user
router.delete("/:id", authenticateToken, requireRole(["admin"]), async (req, res) => {
    try {
        const userId = parseInt(req.params.id, 10);
        if (isNaN(userId)) {
            return res.status(400).json({ error: "Invalid user ID" });
        }

        const result = await pool.query(
            `UPDATE company_memberships SET is_active=FALSE
             WHERE user_id=$1 AND company_id=$2 AND role NOT IN ('owner','company_admin')
             RETURNING user_id, role, staff_id, owner_id, is_active`,
            [userId, req.user.company_id]
        );

        if (result.rows.length === 0) {
            const target = await pool.query("SELECT role FROM company_memberships WHERE user_id=$1 AND company_id=$2", [userId, req.user.company_id]);
            if (target.rows.length && ["owner", "company_admin"].includes(target.rows[0].role)) return res.status(403).json({ error: "Garage admins cannot disable an owner or garage administrator." });
            return res.status(404).json({ error: "User is not a member of this garage." });
        }
        const user = result.rows[0];

        if (user.staff_id) {
            await pool.query(
                "UPDATE staff_data SET is_active = FALSE WHERE staff_id = $1 AND company_id=$2;",
                [user.staff_id, req.user.company_id]
            );
        }

        await deleteCache(`garage:user_active:${userId}`);
        await deleteCachePattern("garage:cache:users:*");
        await deleteCachePattern("garage:cache:staff:*");
        await deleteCachePattern("garage:cache:owners:*");
        await deleteCachePattern("garage:cache:owner:details:*");
        await deleteCachePattern("garage:cache:schedules:*");

        return res.json({
            success: true,
            message: "Garage membership disabled.",
            user: { ...user, email: (await pool.query("SELECT email FROM users WHERE user_id=$1", [userId])).rows[0]?.email },
        });
    } catch (err) {
        console.error("Error disabling user in database:", err);
        res.status(500).json({ error: "Failed to disable user", details: err.message });
    }
});

// PATCH /api/users/:id/reset-password
router.patch("/:id/reset-password", authenticateToken, requireRole(["admin"]), async (req, res) => {
    const { id } = req.params;
    const { new_password } = req.body;
    const targetUserId = parseInt(id, 10);

    if (isNaN(targetUserId)) {
        return res.status(400).json({ error: "Invalid user ID." });
    }

    if (typeof new_password !== "string" || new_password.length < 6 || new_password.length > 72) {
        return res.status(400).json({ error: "New password must be a string between 6 and 72 characters long." });
    }

    try {
        const membership = await pool.query(
            "SELECT role FROM company_memberships WHERE user_id=$1 AND company_id=$2 AND is_active=TRUE",
            [targetUserId, req.user.company_id]
        );
        if (!membership.rowCount) return res.status(404).json({ error: "User is not an active member of this garage." });
        if (["owner", "company_admin"].includes(membership.rows[0].role)) {
            return res.status(403).json({ error: "Garage admins cannot reset an owner or garage administrator's password." });
        }
        const sharedAccount = await pool.query(
            "SELECT 1 FROM company_memberships WHERE user_id=$1 AND is_active=TRUE AND company_id<>$2 LIMIT 1",
            [targetUserId, req.user.company_id]
        );
        if (sharedAccount.rowCount) {
            return res.status(403).json({ error: "This account is linked to another garage; its shared password can only be changed by its account owner." });
        }

        const newHash = await bcrypt.hash(new_password, 10);
        const result = await pool.query(
            "UPDATE users SET password = $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2 RETURNING user_id, email, role;",
            [newHash, targetUserId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: "User not found." });
        }

        await setCache(`garage:user_pw_changed:${targetUserId}`, Date.now(), 7 * 24 * 60 * 60);
        await deleteCache(`garage:user_active:${targetUserId}`);

        res.json({
            success: true,
            message: `Password reset successfully for user [${result.rows[0].email}].`,
            user: result.rows[0],
        });
    } catch (err) {
        console.error("Error resetting user password:", err);
        res.status(500).json({ error: "Failed to reset password", details: err.message });
    }
});

export default router;
