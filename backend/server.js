import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import cookieParser from "cookie-parser";

// Database & Redis Clients
import pool from "./db.js";
import redisClient, { getCacheStats } from "./redis.js";

// Middlewares
import idempotencyMiddleware from "./middleware/idempotency.js";
import errorHandler from "./middleware/errorHandler.js";
import { authenticateToken, requireRole } from "./middleware/auth.js";

// Modular Express Routers
import authRoutes from "./routes/auth.routes.js";
import publicRoutes from "./routes/public.routes.js";
import inventoryRoutes from "./routes/inventory.routes.js";
import workOrdersRoutes, { handleIntake, handleGetWorkOrdersList, handleGetSingleWorkOrder } from "./routes/workOrders.routes.js";
import staffRoutes from "./routes/staff.routes.js";
import ownersRoutes from "./routes/owners.routes.js";
import vehiclesRoutes from "./routes/vehicles.routes.js";
import schedulesRoutes from "./routes/schedules.routes.js";
import auditRoutes from "./routes/audit.routes.js";
import usersRoutes, { handleCreateUser } from "./routes/users.routes.js";
import reportsRoutes from "./routes/reports.routes.js";
import monthReportsRoutes from "./routes/monthReports.routes.js";
import expensesRoutes from "./routes/expenses.routes.js";
import invoicesRoutes from "./routes/invoices.routes.js";
import exportRoutes from "./routes/export.routes.js";
import aiRoutes from "./routes/ai.routes.js";
import settingsRoutes from "./routes/settings.routes.js";
import baysRoutes from "./routes/bays.routes.js";
import appointmentsRoutes from "./routes/appointments.routes.js";
import { migrateSettingsAndTax } from "./migrate_settings.js";
import { runAppointmentMigration } from "./migrate_appointments.js";
import { migrateWorkingHours } from "./migrate_working_hours.js";
import { runVehicleTypeMigration } from "./migrate_vehicle_type.js";
import { runInventoryBatchesMigration } from "./migrate_inventory_batches.js";
import { startScheduleCleanupJob } from "./services/scheduleCleanup.js";
import { readFile } from "node:fs/promises";
import { runWithTenant } from "./tenantContext.js";
import companiesRoutes from "./routes/companies.routes.js";
import platformRoutes from "./routes/platform.routes.js";
import referralsRoutes from "./routes/referrals.routes.js";
import ownerRoutes from "./routes/owner.routes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });

const app = express();
const port = process.env.PORT || 5000;
app.set("trust proxy", 1);

// ==========================================
// 🛡️ SECURE CORS CONFIGURATION
// ==========================================
const normalizeOrigin = (url) => String(url || "").trim().replace(/\/+$/, "");

const allowedOrigins = new Set([
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5000",
    "http://127.0.0.1:5000",
]);

// Company portals live on subdomains: kashi.localhost:3000 in development,
// https://kashi.<PORTAL_ROOT_DOMAIN> in production.
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const portalOriginPatterns = [/^http:\/\/[a-z0-9-]+\.localhost:3000$/];
if (process.env.PORTAL_ROOT_DOMAIN) {
    portalOriginPatterns.push(new RegExp(`^https:\\/\\/([a-z0-9-]+\\.)?${escapeRegex(process.env.PORTAL_ROOT_DOMAIN.trim().toLowerCase())}$`));
}

// Deployed frontends, e.g. FRONTEND_URL=https://garage.vercel.app (comma-separate several).
for (const url of String(process.env.FRONTEND_URL || "").split(",")) {
    const clean = normalizeOrigin(url).toLowerCase();
    if (clean) allowedOrigins.add(clean);
}
// Vercel preview deployments of this project: VERCEL_PREVIEW_PREFIX=garage-management
// allows https://garage-management-<anything>.vercel.app.
if (process.env.VERCEL_PREVIEW_PREFIX) {
    portalOriginPatterns.push(new RegExp(`^https:\\/\\/${escapeRegex(process.env.VERCEL_PREVIEW_PREFIX.trim().toLowerCase())}(-[a-z0-9-]+)?\\.vercel\\.app$`));
}

const isOriginAllowed = (origin) => {
    if (!origin) return true;
    const clean = normalizeOrigin(origin).toLowerCase();
    if (allowedOrigins.has(clean)) return true;
    return portalOriginPatterns.some((pattern) => pattern.test(clean));
};

app.use(
    cors({
        origin: (origin, callback) => {
            if (isOriginAllowed(origin)) {
                return callback(null, true);
            }
            console.warn(`[CORS] Blocked disallowed origin: ${origin}`);
            return callback(null, false);
        },
        credentials: true,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: [
            "Content-Type",
            "Authorization",
            "X-Idempotency-Key",
        "X-Company-ID",
        "X-Location-ID",
        "X-Portal-Slug",
        ],
    })
);

app.use(cookieParser());

// CSRF defense for cookie-authenticated cross-site state mutations (when Authorization Bearer is absent)
app.use((req, res, next) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
    const hasBearer = Boolean(req.headers.authorization && req.headers.authorization.startsWith("Bearer "));
    const hasAuthCookie = Boolean(req.cookies?.garage_jwt);
    if (!hasAuthCookie || hasBearer) return next();

    const rawOrigin = req.headers.origin;
    const rawReferer = req.headers.referer;
    let checkOrigin = rawOrigin || "";
    if (!checkOrigin && rawReferer) {
        try {
            checkOrigin = new URL(rawReferer).origin;
        } catch (_) {
            checkOrigin = "";
        }
    }
    if (checkOrigin && !isOriginAllowed(checkOrigin)) {
        return res.status(403).json({ error: "CSRF validation failed: disallowed request origin.", code: "CSRF_ORIGIN_BLOCKED" });
    }
    return next();
});
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// Mutex / Idempotency protection for state mutations
app.use(idempotencyMiddleware);

// Middleware: Sanitize internal database error details in production responses (CWE-209 / SEC-11)
app.use((req, res, next) => {
    const originalJson = res.json.bind(res);
    res.json = (body) => {
        if (process.env.NODE_ENV === "production" && body && typeof body === "object") {
            if (res.statusCode >= 500 && body.details) {
                delete body.details;
            }
        }
        return originalJson(body);
    };
    next();
});

// ==========================================
// 1. HEALTH CHECK & TELEMETRY
// ==========================================
app.get("/api/health", async (req, res) => {
    let dbStatus = "Disconnected";
    let serverTime = null;
    let redisStatus = redisClient.isReady ? `Connected (${redisClient.kind})` : "In-memory fallback active";
    let platformEnabled = true;
    let maintenanceMessage = null;

    try {
        const result = await pool.query("SELECT NOW() as server_time");
        dbStatus = "Connected";
        serverTime = result.rows[0].server_time;
    } catch (err) {
        dbStatus = `Error: ${err.message}`;
    }
    try {
        const state = await pool.query("SELECT is_enabled,maintenance_message FROM platform_state WHERE singleton_id=1");
        if (state.rows[0]) {
            platformEnabled = Boolean(state.rows[0].is_enabled);
            maintenanceMessage = platformEnabled ? null : state.rows[0].maintenance_message;
        }
    } catch (_) {}

    res.json({
        status: dbStatus === "Connected" ? "OK" : "Degraded",
        service: "Precision Garage API",
        database: dbStatus,
        platform_enabled: platformEnabled,
        maintenance_message: maintenanceMessage,
        redis: redisStatus,
        cacheTelemetry: getCacheStats(),
        serverTime,
    });
});

// ==========================================
// 2. MODULAR ROUTE MOUNTING
// ==========================================
app.use("/api/auth", authRoutes);
app.use("/api/public", publicRoutes);
app.use("/api/platform", platformRoutes);

// A platform pause blocks garage work while leaving login, health, and the
// platform recovery controls reachable.
app.use("/api", async (req, res, next) => {
    if (req.path === "/health" || req.path.startsWith("/auth/") || req.path.startsWith("/platform/") || req.path.startsWith("/public/")) return next();
    try {
        const state = await pool.query("SELECT is_enabled, maintenance_message FROM platform_state WHERE singleton_id=1");
        if (state.rows[0] && !state.rows[0].is_enabled) {
            return res.status(503).json({ error: state.rows[0].maintenance_message, code: "PLATFORM_PAUSED" });
        }
        return next();
    } catch (error) {
        console.error("Platform availability check failed:", error.message);
        return res.status(503).json({ error: "Platform availability could not be confirmed.", code: "PLATFORM_STATE_UNAVAILABLE" });
    }
});
app.use("/api/companies", companiesRoutes);
app.use("/api/portfolio", ownerRoutes);
app.use("/api/inventory", inventoryRoutes);

// Work Orders & Intake Endpoints
app.post("/api/intake", authenticateToken, requireRole(["admin", "staff"]), handleIntake);
app.use("/api/work-orders", workOrdersRoutes);
app.use("/api/staff/work-orders", workOrdersRoutes);

// Staff, Owners, Vehicles & Fleet
app.use("/api/staff", staffRoutes);
app.use("/api/owners", ownersRoutes);
app.use("/api/vehicles", vehiclesRoutes);
app.use("/api/owner", vehiclesRoutes); // Supports /api/owner/vehicles

// Schedules, Audit, Invoices & Reports
app.use("/api/schedules", schedulesRoutes);
app.use("/api/bays", baysRoutes);
app.use("/api/appointments", appointmentsRoutes);
app.use("/api/audit-logs", auditRoutes);
app.use("/api/invoices", invoicesRoutes);
app.use("/api/export", exportRoutes);
app.use("/api/ai", aiRoutes);

// Workshop Settings (Tax % and Currency Configuration)
app.use("/api/settings", settingsRoutes);
app.use("/api/referrals", referralsRoutes);

// User Management & Admin Provisioning
app.post("/api/admin/create-user", authenticateToken, requireRole(["admin"]), handleCreateUser);
app.use("/api/reports", reportsRoutes);
app.use("/api/reports", monthReportsRoutes);
app.use("/api/expenses", expensesRoutes);
app.use("/api/users", usersRoutes);
app.use("/api/admin/users", usersRoutes);

// ==========================================
// 3. GLOBAL ERROR HANDLER & LISTENER
// ==========================================
app.use(errorHandler);

async function runStartupMigrations() {
    const steps = [
        ["settings", migrateSettingsAndTax],
        ["appointments", runAppointmentMigration],
        ["working_hours", migrateWorkingHours],
        ["vehicle_type", runVehicleTypeMigration],
        ["inventory_batches", runInventoryBatchesMigration],
    ];
    await runWithTenant({ companyId: 1, locationId: 1, userId: null, isPlatformAdmin: false }, async () => {
        for (const [label, fn] of steps) {
            try {
                await fn();
            } catch (err) {
                console.warn(`⚠️ Automatic ${label} migration notice:`, err.message);
            }
        }
        // Company data is kept apart by row-level security. A database role that
        // bypasses it (a superuser, or a role with BYPASSRLS) would let one
        // company read another's data, so production refuses to run that way.
        try {
            const role = (await pool.query("SELECT current_user AS name, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user")).rows[0];
            if (role && (role.rolsuper || role.rolbypassrls)) {
                const message = `Database role "${role.name}" bypasses row-level security, so companies are not isolated from each other. Connect with a role that has NOBYPASSRLS (run npm run setup:neon).`;
                if (process.env.NODE_ENV === "production" && process.env.ALLOW_RLS_BYPASS !== "true") {
                    console.error(`❌ ${message}`);
                    process.exit(1);
                }
                console.warn(`⚠️ ${message}`);
            }
        } catch (err) {
            console.warn("⚠️ Could not check the database role:", err.message);
        }
        try {
            await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
                migration_key VARCHAR(120) PRIMARY KEY,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )`);
            for (const [migrationKey, migrationFile] of [
                ["tenant_platform_v1", "tenant_platform.sql"],
                ["tenant_platform_v2", "tenant_platform_v2.sql"],
                ["tenant_platform_v3", "tenant_platform_v3.sql"],
                ["tenant_platform_v4", "tenant_platform_v4.sql"],
                ["tenant_platform_v5", "tenant_platform_v5.sql"],
                ["tenant_platform_v6", "tenant_platform_v6.sql"],
                ["tenant_platform_v7", "tenant_platform_v7.sql"],
                ["tenant_platform_v8", "tenant_platform_v8.sql"],
                ["tenant_platform_v9", "tenant_platform_v9.sql"],
                ["tenant_platform_v10", "tenant_platform_v10.sql"],
                ["tenant_platform_v11", "tenant_platform_v11.sql"],
                ["tenant_platform_v12", "tenant_platform_v12.sql"],
                ["tenant_platform_v13", "tenant_platform_v13.sql"],
                ["tenant_platform_v14", "tenant_platform_v14.sql"],
                ["tenant_platform_v15", "tenant_platform_v15.sql"],
                ["tenant_platform_v16", "tenant_platform_v16.sql"],
                ["tenant_platform_v17", "tenant_platform_v17.sql"],
            ]) {
                const existingMigration = await pool.query("SELECT 1 FROM schema_migrations WHERE migration_key=$1", [migrationKey]);
                if (existingMigration.rowCount) continue;
                const tenantSql = await readFile(path.join(__dirname, "schema", migrationFile), "utf8");
                const client = await pool.connect();
                try {
                    await client.query("BEGIN");
                    await client.query(tenantSql);
                    await client.query("INSERT INTO schema_migrations(migration_key) VALUES($1)", [migrationKey]);
                    await client.query("COMMIT");
                } catch (migrationError) {
                    await client.query("ROLLBACK").catch(() => {});
                    throw migrationError;
                } finally {
                    client.release();
                }
                console.log(`✅ Database migration ${migrationKey} applied.`);
            }
            console.log("✅ Multi-company, referral, and platform-control database is ready.");
        } catch (err) {
            console.error("❌ Tenant and platform foundation migration failed:", err.message);
            return;
        }
        startScheduleCleanupJob();
    });
}

// Render (and other hosts) route traffic to the container, so listen on every
// interface there; locally stay on 127.0.0.1.
const host = process.env.HOST || (process.env.RENDER || process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
app.listen(port, host, () => {
    console.log(`🚀 Precision Garage API Server running on port ${port}`);
    runStartupMigrations();
});
