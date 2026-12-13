import pool from "../db.js";

const email = String(process.argv[2] || "").trim().toLowerCase();
if (!email || !email.includes("@")) {
    console.error("Usage: node scripts/grant-platform-admin.js existing-user@email.com");
    process.exitCode = 2;
} else {
    try {
        const result = await pool.query(
            `INSERT INTO platform_admins(user_id)
             SELECT user_id FROM users WHERE LOWER(email)=LOWER($1)
             ON CONFLICT(user_id) DO UPDATE SET is_active=TRUE
             RETURNING user_id`, [email]
        );
        if (!result.rowCount) {
            console.error("No existing account matches that email. Create and verify the account first.");
            process.exitCode = 1;
        } else {
            console.log(`Platform admin enabled for existing user ID ${result.rows[0].user_id}.`);
        }
    } catch (error) {
        console.error("Platform admin grant failed:", error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}
