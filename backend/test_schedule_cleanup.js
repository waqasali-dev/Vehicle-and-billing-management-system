import pool from "./db.js";
import { cleanupExpiredScheduledTasks } from "./services/scheduleCleanup.js";

async function runTests() {
    console.log("🧪 Starting 24-Hour Schedule Auto-Expiration & Cleanup Verification...\n");
    let passed = 0;
    let failed = 0;

    const assert = (condition, title, details = "") => {
        if (condition) {
            console.log(`  ✅ PASS: ${title}`);
            passed++;
        } else {
            console.error(`  ❌ FAIL: ${title}${details ? ` (${details})` : ""}`);
            failed++;
        }
    };

    const createdWoIds = [];
    const createdTaskIds = [];
    const createdAppIds = [];

    try {
        // -------------------------------------------------------------
        // STEP 0: Sweep any real pre-existing stale tasks (>24h old)
        // -------------------------------------------------------------
        const initialCleanup = await cleanupExpiredScheduledTasks({ force: true });
        console.log("  ℹ️ Initial live cleanup summary:", {
            syncedCount: initialCleanup.syncedCount,
            deletedTasksCount: initialCleanup.deletedTasksCount,
            deletedAppointmentsCount: initialCleanup.deletedAppointmentsCount,
            cleanedWorkOrdersCount: initialCleanup.cleanedWorkOrdersCount,
        });

        const leftoverExpired = await pool.query(`
            SELECT t.task_id, t.status, t.scheduled_date, w.status AS wo_status
            FROM scheduled_tasks t
            LEFT JOIN work_order_data w ON t.work_order_id = w.work_order_id
            WHERE t.status = 'scheduled'
              AND (t.scheduled_date::timestamp + COALESCE(t.end_time, t.start_time, '23:59:59'::time))
                  <= ((NOW() AT TIME ZONE 'UTC') - INTERVAL '24 hours')
              AND (t.work_order_id IS NULL OR w.status = 'scheduled');
        `);
        assert(
            leftoverExpired.rows.length === 0,
            "Zero expired unreceived scheduled tasks (>24h) remain in live database",
            `remaining=${JSON.stringify(leftoverExpired.rows)}`
        );

        // Lookup an existing vehicle/owner/bay for relational test cases
        const vehRes = await pool.query("SELECT vehicle_id, owner_id FROM vehicles LIMIT 1;");
        const bayRes = await pool.query("SELECT bay_id FROM workshop_bays WHERE is_active = TRUE LIMIT 1;");
        const testVeh = vehRes.rows[0];
        const testBayId = bayRes.rows[0]?.bay_id || "B1";

        if (!testVeh) {
            throw new Error("No vehicle found in database to run relational tests.");
        }

        // Compute UTC dates/times relative to DB NOW()
        const timeRes = await pool.query(`
            SELECT
                TO_CHAR((NOW() AT TIME ZONE 'UTC') - INTERVAL '48 hours', 'YYYY-MM-DD') AS expired_date,
                TO_CHAR((NOW() AT TIME ZONE 'UTC') - INTERVAL '6 hours', 'YYYY-MM-DD') AS recent_date,
                TO_CHAR((NOW() AT TIME ZONE 'UTC') - INTERVAL '6 hours', 'HH24:MI') AS recent_start,
                TO_CHAR((NOW() AT TIME ZONE 'UTC') - INTERVAL '5 hours', 'HH24:MI') AS recent_end,
                TO_CHAR((NOW() AT TIME ZONE 'UTC') + INTERVAL '24 hours', 'YYYY-MM-DD') AS future_date;
        `);
        const { expired_date, future_date } = timeRes.rows[0];

        // -------------------------------------------------------------
        // TEST 1: Standalone scheduled task >24h old MUST be deleted
        // -------------------------------------------------------------
        const t1 = await pool.query(
            `INSERT INTO scheduled_tasks (task_title, priority, status, bay_assigned, scheduled_date, start_time, end_time)
             VALUES ('[TEST] Expired Standalone Task', 'standard', 'scheduled', $1, $2::DATE, '09:00', '10:00')
             RETURNING task_id;`,
            [testBayId, expired_date]
        );
        const t1Id = t1.rows[0].task_id;
        createdTaskIds.push(t1Id);

        // -------------------------------------------------------------
        // TEST 2: Unreceived customer booking (>24h old) MUST be deleted
        // -------------------------------------------------------------
        const wo2 = await pool.query(
            `INSERT INTO work_order_data (vehicle_id, status, bay_assigned, initial_observations, booked_by)
             VALUES ($1, 'scheduled', $2, '[TEST] Expired Customer Booking', 'customer')
             RETURNING work_order_id;`,
            [testVeh.vehicle_id, testBayId]
        );
        const wo2Id = wo2.rows[0].work_order_id;
        createdWoIds.push(wo2Id);

        const app2 = await pool.query(
            `INSERT INTO appointments (owner_id, vehicle_id, bay_id, work_order_id, appointment_date, start_time, end_time, service_type, status, booked_by)
             VALUES ($1, $2, $3, $4, $5::DATE, '10:00', '11:00', 'Test Service', 'confirmed', 'customer')
             RETURNING appointment_id;`,
            [testVeh.owner_id, testVeh.vehicle_id, testBayId, wo2Id, expired_date]
        );
        createdAppIds.push(app2.rows[0].appointment_id);

        const t2 = await pool.query(
            `INSERT INTO scheduled_tasks (work_order_id, vehicle_id, task_title, priority, status, bay_assigned, scheduled_date, start_time, end_time)
             VALUES ($1, $2, '[TEST] Expired Customer Task', 'standard', 'scheduled', $3, $4::DATE, '10:00', '11:00')
             RETURNING task_id;`,
            [wo2Id, testVeh.vehicle_id, testBayId, expired_date]
        );
        const t2Id = t2.rows[0].task_id;
        createdTaskIds.push(t2Id);

        // -------------------------------------------------------------
        // TEST 3: Future / non-expired task MUST be preserved
        // -------------------------------------------------------------
        const t3 = await pool.query(
            `INSERT INTO scheduled_tasks (task_title, priority, status, bay_assigned, scheduled_date, start_time, end_time)
             VALUES ('[TEST] Future Active Task', 'standard', 'scheduled', $1, $2::DATE, '09:00', '10:00')
             RETURNING task_id;`,
            [testBayId, future_date]
        );
        const t3Id = t3.rows[0].task_id;
        createdTaskIds.push(t3Id);

        // -------------------------------------------------------------
        // TEST 4: Task >24h old whose car WAS received ('received') MUST NOT be deleted
        // -------------------------------------------------------------
        const wo4 = await pool.query(
            `INSERT INTO work_order_data (vehicle_id, status, bay_assigned, initial_observations, booked_by)
             VALUES ($1, 'received', $2, '[TEST] Received Vehicle In Garage', 'customer')
             RETURNING work_order_id;`,
            [testVeh.vehicle_id, testBayId]
        );
        const wo4Id = wo4.rows[0].work_order_id;
        createdWoIds.push(wo4Id);

        const t4 = await pool.query(
            `INSERT INTO scheduled_tasks (work_order_id, vehicle_id, task_title, priority, status, bay_assigned, scheduled_date, start_time, end_time)
             VALUES ($1, $2, '[TEST] Received Vehicle Task', 'standard', 'scheduled', $3, $4::DATE, '11:00', '12:00')
             RETURNING task_id;`,
            [wo4Id, testVeh.vehicle_id, testBayId, expired_date]
        );
        const t4Id = t4.rows[0].task_id;
        createdTaskIds.push(t4Id);

        // -------------------------------------------------------------
        // TEST 5: Task >24h old whose WO is 'ready' MUST sync to 'completed' (not deleted)
        // -------------------------------------------------------------
        const wo5 = await pool.query(
            `INSERT INTO work_order_data (vehicle_id, status, bay_assigned, initial_observations, booked_by)
             VALUES ($1, 'ready', $2, '[TEST] Ready Vehicle', 'admin')
             RETURNING work_order_id;`,
            [testVeh.vehicle_id, testBayId]
        );
        const wo5Id = wo5.rows[0].work_order_id;
        createdWoIds.push(wo5Id);

        const t5 = await pool.query(
            `INSERT INTO scheduled_tasks (work_order_id, vehicle_id, task_title, priority, status, bay_assigned, scheduled_date, start_time, end_time)
             VALUES ($1, $2, '[TEST] Ready Vehicle Task', 'standard', 'scheduled', $3, $4::DATE, '12:00', '13:00')
             RETURNING task_id;`,
            [wo5Id, testVeh.vehicle_id, testBayId, expired_date]
        );
        const t5Id = t5.rows[0].task_id;
        createdTaskIds.push(t5Id);

        // Execute cleanup
        const sweep = await cleanupExpiredScheduledTasks({ force: true });
        assert(sweep.deletedTasksCount >= 2, `Cleanup deleted expired tasks (${sweep.deletedTasksCount})`);

        const checkT1 = await pool.query("SELECT 1 FROM scheduled_tasks WHERE task_id = $1;", [t1Id]);
        assert(checkT1.rows.length === 0, "Expired standalone scheduled task was deleted");

        const checkT2 = await pool.query("SELECT 1 FROM scheduled_tasks WHERE task_id = $1;", [t2Id]);
        const checkApp2 = await pool.query("SELECT 1 FROM appointments WHERE appointment_id = $1;", [app2.rows[0].appointment_id]);
        const checkWo2 = await pool.query("SELECT 1 FROM work_order_data WHERE work_order_id = $1;", [wo2Id]);
        assert(
            checkT2.rows.length === 0 && checkApp2.rows.length === 0 && checkWo2.rows.length === 0,
            "Expired unreceived customer booking cleaned up task, appointment, and unreceived work order"
        );

        const checkT3 = await pool.query("SELECT status FROM scheduled_tasks WHERE task_id = $1;", [t3Id]);
        assert(checkT3.rows.length === 1 && checkT3.rows[0].status === "scheduled", "Future task within schedule was preserved");

        const checkT4 = await pool.query("SELECT status FROM scheduled_tasks WHERE task_id = $1;", [t4Id]);
        assert(checkT4.rows.length === 1, "Task for vehicle already received in garage was NOT deleted");

        const checkT5 = await pool.query("SELECT status FROM scheduled_tasks WHERE task_id = $1;", [t5Id]);
        assert(checkT5.rows.length === 1 && checkT5.rows[0].status === "completed", "Task for 'ready' work order was synced to 'completed'");

        console.log(`\n========================================`);
        console.log(`SCHEDULE CLEANUP TESTS: ${passed} PASSED, ${failed} FAILED`);
        console.log(`========================================\n`);
    } catch (err) {
        console.error("Test execution error:", err);
        failed++;
    } finally {
        // Clean up synthetic test fixtures
        if (createdTaskIds.length > 0) {
            await pool.query("DELETE FROM scheduled_tasks WHERE task_id = ANY($1);", [createdTaskIds]).catch(() => {});
        }
        if (createdAppIds.length > 0) {
            await pool.query("DELETE FROM appointments WHERE appointment_id = ANY($1);", [createdAppIds]).catch(() => {});
        }
        if (createdWoIds.length > 0) {
            await pool.query("DELETE FROM audit_logs WHERE work_order_id = ANY($1);", [createdWoIds]).catch(() => {});
            await pool.query("DELETE FROM work_order_data WHERE work_order_id = ANY($1);", [createdWoIds]).catch(() => {});
        }
        await pool.query("DELETE FROM audit_logs WHERE event_type = 'AUTO_EXPIRED_TASK_CLEANUP' AND description LIKE '%[TEST]%';").catch(() => {});
        await pool.end();
        process.exit(failed > 0 ? 1 : 0);
    }
}

runTests();
