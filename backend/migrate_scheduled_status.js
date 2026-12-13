import pool from './db.js';

export async function migrateScheduledStatus() {
    console.log("Checking work_order_status enum and existing scheduled work orders...");
    const client = await pool.connect();
    try {
        await client.query("ALTER TYPE work_order_status ADD VALUE IF NOT EXISTS 'scheduled' AFTER 'received';");

        // Update only 'received' work orders with scheduled slots/appointments (never regress diagnosed/in_progress)
        const updateRes = await client.query(`
            UPDATE work_order_data
            SET status = 'scheduled'
            WHERE (
                scheduled_start IS NOT NULL 
                OR EXISTS (
                    SELECT 1 FROM appointments a 
                    WHERE a.work_order_id = work_order_data.work_order_id 
                      AND a.status NOT IN ('cancelled', 'completed', 'no_show')
                )
            )
            AND status = 'received'
            RETURNING work_order_id, vehicle_id, status;
        `);
        console.log(`✅ Updated ${updateRes.rowCount} received work orders to 'scheduled'.`);
    } catch (err) {
        console.error("Migration error:", err.message);
        throw err;
    } finally {
        client.release();
    }
}

if (process.argv[1] && process.argv[1].endsWith('migrate_scheduled_status.js')) {
    migrateScheduledStatus()
        .then(() => pool.end())
        .catch(() => pool.end().finally(() => process.exit(1)));
}
