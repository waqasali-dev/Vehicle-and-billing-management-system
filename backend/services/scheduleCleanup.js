import pool from "../db.js";
import { deleteCachePattern } from "../redis.js";
import { runWithTenant } from "../tenantContext.js";

const DEFAULT_GRACE_HOURS = 24;
const CLEANUP_COOLDOWN_MS = 60 * 1000;
const JOB_INTERVAL_MS = 15 * 60 * 1000;

let lastCleanupAt = 0;
let inFlightCleanup = null;
let cleanupTimer = null;

/**
 * Flush all schedule, appointment, bay, and work order caches after cleanup mutations.
 */
async function invalidateScheduleCaches() {
    await Promise.all([
        deleteCachePattern("garage:cache:schedules:*"),
        deleteCachePattern("garage:cache:appointments:*"),
        deleteCachePattern("garage:cache:workorder:*"),
        deleteCachePattern("garage:cache:workorders:*"),
        deleteCachePattern("garage:cache:bays:*"),
        deleteCachePattern("garage:cache:owner:*"),
        deleteCachePattern("garage:cache:vehicles:*"),
        deleteCachePattern("garage:cache:dashboard:*"),
        deleteCachePattern("garage:cache:staff:*"),
    ]);
}

/**
 * Synchronizes stale scheduled_tasks with their linked work orders/appointments,
 * deletes scheduled tasks & unreceived bookings past the 24-hour grace period,
 * and cleanly resolves linked 'scheduled' work orders that never arrived in the garage.
 */
export async function cleanupExpiredScheduledTasks({
    force = false,
    graceHours = DEFAULT_GRACE_HOURS,
    timezone = process.env.WORKSHOP_TIMEZONE || "UTC",
} = {}) {
    const now = Date.now();
    if (!force && lastCleanupAt && now - lastCleanupAt < CLEANUP_COOLDOWN_MS) {
        return { skipped: true, reason: "cooldown", syncedCount: 0, deletedTasksCount: 0, deletedAppointmentsCount: 0, cleanedWorkOrdersCount: 0 };
    }

    if (inFlightCleanup) {
        return inFlightCleanup;
    }

    inFlightCleanup = (async () => {
        const client = await pool.connect();
        try {
            await client.query("BEGIN");

            // 1. Sync tasks whose vehicles HAVE already been received/worked/completed in the garage
            const syncInProgressRes = await client.query(`
                UPDATE scheduled_tasks t
                SET status = 'in_progress', updated_at = CURRENT_TIMESTAMP
                FROM work_order_data w
                WHERE t.work_order_id = w.work_order_id
                  AND t.status = 'scheduled'
                  AND w.status IN ('in_progress', 'diagnosed', 'approved', 'quality_check')
                RETURNING t.task_id;
            `);

            const syncCompletedRes = await client.query(`
                UPDATE scheduled_tasks t
                SET status = 'completed', updated_at = CURRENT_TIMESTAMP
                FROM work_order_data w
                WHERE t.work_order_id = w.work_order_id
                  AND t.status IN ('scheduled', 'in_progress')
                  AND (
                      w.status IN ('ready', 'completed')
                      OR EXISTS (
                          SELECT 1 FROM appointments a
                          WHERE a.work_order_id = w.work_order_id
                            AND a.status = 'completed'
                      )
                  )
                RETURNING t.task_id;
            `);

            const syncCancelledRes = await client.query(`
                UPDATE scheduled_tasks t
                SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
                FROM work_order_data w
                WHERE t.work_order_id = w.work_order_id
                  AND t.status IN ('scheduled', 'in_progress')
                  AND w.status = 'cancelled'
                RETURNING t.task_id;
            `);

            // 2. Delete expired scheduled_tasks (> graceHours past scheduled window end)
            //    Only targets tasks NOT received in the garage (standalone or WO still in 'scheduled')
            const deleteTasksRes = await client.query(
                `DELETE FROM scheduled_tasks t
                 WHERE t.status = 'scheduled'
                   AND (t.scheduled_date::timestamp + COALESCE(t.end_time, t.start_time, '23:59:59'::time))
                       <= ((NOW() AT TIME ZONE $1) - ($2::int * INTERVAL '1 hour'))
                   AND (
                       t.work_order_id IS NULL
                       OR EXISTS (
                           SELECT 1 FROM work_order_data w
                           WHERE w.work_order_id = t.work_order_id
                             AND w.status = 'scheduled'
                       )
                   )
                   AND (
                       t.work_order_id IS NULL
                       OR NOT EXISTS (
                           SELECT 1 FROM appointments a
                           WHERE a.work_order_id = t.work_order_id
                             AND a.status IN ('in_bay', 'completed')
                       )
                   )
                 RETURNING t.task_id, t.work_order_id, t.vehicle_id, t.task_title,
                           TO_CHAR(t.scheduled_date, 'YYYY-MM-DD') AS scheduled_date,
                           TO_CHAR(t.start_time, 'HH24:MI') AS start_time,
                           TO_CHAR(t.end_time, 'HH24:MI') AS end_time;`,
                [timezone, graceHours]
            );

            // 3. Delete expired unreceived 'confirmed' appointments (> graceHours past scheduled window)
            const deleteAppointmentsRes = await client.query(
                `DELETE FROM appointments a
                 WHERE a.status = 'confirmed'
                   AND (a.appointment_date::timestamp + COALESCE(a.end_time, a.start_time, '23:59:59'::time))
                       <= ((NOW() AT TIME ZONE $1) - ($2::int * INTERVAL '1 hour'))
                   AND (
                       a.work_order_id IS NULL
                       OR EXISTS (
                           SELECT 1 FROM work_order_data w
                           WHERE w.work_order_id = a.work_order_id
                             AND w.status = 'scheduled'
                       )
                   )
                 RETURNING a.appointment_id, a.work_order_id, a.vehicle_id, a.bay_id,
                           TO_CHAR(a.appointment_date, 'YYYY-MM-DD') AS appointment_date;`,
                [timezone, graceHours]
            );

            // 4. Resolve linked 'scheduled' work orders that were never received in the garage
            const candidateWoIds = Array.from(
                new Set(
                    [
                        ...deleteTasksRes.rows.map((r) => r.work_order_id),
                        ...deleteAppointmentsRes.rows.map((r) => r.work_order_id),
                    ].filter(Boolean)
                )
            );

            const deletedWorkOrders = [];
            const revertedWorkOrders = [];

            for (const woId of candidateWoIds) {
                const woRes = await client.query(
                    `SELECT w.work_order_id, w.status, w.booked_by,
                            (SELECT COUNT(*)::int FROM appointments a WHERE a.work_order_id = w.work_order_id AND a.status IN ('confirmed', 'in_bay')) AS active_appts,
                            (SELECT COUNT(*)::int FROM work_order_items wi WHERE wi.work_order_id = w.work_order_id) AS items_count,
                            (SELECT COUNT(*)::int FROM work_order_media wm WHERE wm.work_order_id = w.work_order_id) AS media_count,
                            (SELECT COUNT(*)::int FROM invoice_data inv WHERE inv.work_order_id = w.work_order_id) AS invoices_count
                     FROM work_order_data w
                     WHERE w.work_order_id = $1
                     FOR UPDATE;`,
                    [woId]
                );

                if (woRes.rows.length === 0) continue;
                const wo = woRes.rows[0];

                if (wo.status !== "scheduled" || wo.active_appts > 0) {
                    continue;
                }

                const hasOperationalData = wo.items_count > 0 || wo.media_count > 0 || wo.invoices_count > 0;
                if (wo.booked_by === "customer" && !hasOperationalData) {
                    // Clean up leftover cancelled appointments/tasks tied to this unreceived customer booking
                    await client.query("DELETE FROM appointments WHERE work_order_id = $1;", [woId]);
                    await client.query("DELETE FROM scheduled_tasks WHERE work_order_id = $1;", [woId]);
                    await client.query("DELETE FROM work_order_data WHERE work_order_id = $1;", [woId]);
                    deletedWorkOrders.push(woId);
                } else {
                    await client.query(
                        `UPDATE work_order_data
                         SET status = 'received',
                             bay_assigned = NULL,
                             scheduled_start = NULL,
                             scheduled_end = NULL,
                             updated_at = CURRENT_TIMESTAMP
                         WHERE work_order_id = $1 AND status = 'scheduled';`,
                        [woId]
                    );
                    revertedWorkOrders.push(woId);
                }
            }

            const syncedCount =
                syncInProgressRes.rowCount + syncCompletedRes.rowCount + syncCancelledRes.rowCount;
            const deletedTasksCount = deleteTasksRes.rowCount;
            const deletedAppointmentsCount = deleteAppointmentsRes.rowCount;
            const cleanedWorkOrdersCount = deletedWorkOrders.length + revertedWorkOrders.length;

            if (deletedTasksCount > 0 || deletedAppointmentsCount > 0 || cleanedWorkOrdersCount > 0) {
                await client.query(
                    `INSERT INTO audit_logs (event_type, description, payload_json)
                     VALUES ('AUTO_EXPIRED_TASK_CLEANUP', $1, $2);`,
                    [
                        `Auto-cleaned ${deletedTasksCount} expired scheduled task(s) and ${deletedAppointmentsCount} unreceived appointment(s) past ${graceHours}h grace period.`,
                        JSON.stringify({
                            grace_hours: graceHours,
                            deleted_task_ids: deleteTasksRes.rows.map((r) => r.task_id),
                            deleted_appointment_ids: deleteAppointmentsRes.rows.map((r) => r.appointment_id),
                            deleted_work_orders: deletedWorkOrders,
                            reverted_work_orders: revertedWorkOrders,
                            synced_tasks_count: syncedCount,
                        }),
                    ]
                );
            }

            await client.query("COMMIT");
            lastCleanupAt = Date.now();

            if (
                syncedCount > 0 ||
                deletedTasksCount > 0 ||
                deletedAppointmentsCount > 0 ||
                cleanedWorkOrdersCount > 0
            ) {
                await invalidateScheduleCaches();
                console.log(
                    `🧹 [ScheduleCleanup] Synced ${syncedCount} task(s), deleted ${deletedTasksCount} expired task(s), ${deletedAppointmentsCount} expired appointment(s), resolved ${cleanedWorkOrdersCount} work order(s).`
                );
            }

            return {
                skipped: false,
                syncedCount,
                deletedTasksCount,
                deletedAppointmentsCount,
                cleanedWorkOrdersCount,
                deletedTasks: deleteTasksRes.rows,
                deletedAppointments: deleteAppointmentsRes.rows,
                deletedWorkOrders,
                revertedWorkOrders,
            };
        } catch (err) {
            await client.query("ROLLBACK").catch(() => {});
            console.error("⚠️ [ScheduleCleanup] Error during cleanup:", err.message);
            throw err;
        } finally {
            client.release();
            inFlightCleanup = null;
        }
    })();

    return inFlightCleanup;
}

/**
 * Starts immediate startup cleanup + recurring 15-minute background sweep.
 */
export function startScheduleCleanupJob() {
    const runPlatformSweep = () => runWithTenant({ companyId: null, locationId: null, userId: null, isPlatformAdmin: true }, () => cleanupExpiredScheduledTasks({ force: true }));
    runPlatformSweep().catch((err) => {
        console.warn("⚠️ Initial schedule cleanup notice:", err.message);
    });

    if (!cleanupTimer) {
        cleanupTimer = setInterval(() => {
            runPlatformSweep().catch((err) => {
                console.warn("⚠️ Periodic schedule cleanup notice:", err.message);
            });
        }, JOB_INTERVAL_MS);
        if (typeof cleanupTimer.unref === "function") {
            cleanupTimer.unref();
        }
    }

    return cleanupTimer;
}

export default {
    cleanupExpiredScheduledTasks,
    startScheduleCleanupJob,
};
