import pg from 'pg';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { getTenantContext } from './tenantContext.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env') });

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
    console.error('❌ DATABASE_URL is missing in backend/.env');
}

const databaseUrl = process.env.DATABASE_URL || "";
let databaseHost = "";
try {
    databaseHost = new URL(databaseUrl).hostname.replace(/^\[|\]$/g, "").toLowerCase();
} catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL connection URL (postgresql://user:password@host/database).");
}
export const isLocalDatabase = ["localhost", "127.0.0.1", "::1"].includes(databaseHost);

// A hosted database (Neon) is always reached over TLS with the certificate
// checked. A local server may run without TLS (sslmode=disable).
const sslConfig = () => {
    if (isLocalDatabase && /sslmode=disable/i.test(databaseUrl)) return false;
    if (isLocalDatabase && !/sslmode=/i.test(databaseUrl)) return false;
    return {
        rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== "false",
        ...(process.env.PG_CA_CERT ? { ca: process.env.PG_CA_CERT } : {}),
    };
};

const poolConfig = {
    // sslmode is handled by sslConfig(); left in the URL, pg would override it.
    connectionString: databaseUrl.replace(/([?&])sslmode=[^&]*&?/i, "$1").replace(/[?&]$/, ""),
    ssl: sslConfig(),
    max: parseInt(process.env.PG_MAX_CONNECTIONS, 10) || 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 30000,
};

export const pool = new Pool(poolConfig);

// Apply the authenticated tenant context inside each database transaction.
// PostgreSQL row policies then protect every legacy query, even before each
// endpoint has been rewritten to include an explicit company_id predicate.
const originalConnect = pool.connect.bind(pool);
const instrumentClient = (client) => {
    if (client.__tenantContextWrapped) return client;
    const originalQuery = client.query.bind(client);
    let transactionOpen = false;
    let tenantApplied = false;
    client.query = async (...args) => {
        // Callback style: run it as a promise so the tenant transaction is
        // committed before the caller is told the query is done.
        if (typeof args[args.length - 1] === 'function') {
            const callback = args.pop();
            client.query(...args).then((res) => callback(undefined, res), (error) => callback(error));
            return undefined;
        }
        const tenant = getTenantContext();
        if (!tenant) return originalQuery(...args);
        const command = String(typeof args[0] === 'string' ? args[0] : args[0]?.text || '').trim().toUpperCase();
        const applyTenant = async () => {
            // location_scope 'location' limits garage data (work orders, staff, stock...)
            // to app.location_id; 'company' (the default) sees every garage of the company.
            await originalQuery("SELECT set_config('app.company_id', $1, true), set_config('app.location_id', $2, true), set_config('app.user_id', $3, true), set_config('app.platform_admin', $4, true), set_config('app.location_scope', $5, true)", [
                tenant.companyId == null ? '' : String(tenant.companyId),
                tenant.locationId == null ? '' : String(tenant.locationId),
                tenant.userId == null ? '' : String(tenant.userId),
                tenant.isPlatformAdmin ? 'true' : 'false',
                tenant.locationScope === 'location' ? 'location' : 'company',
            ]);
            tenantApplied = true;
        };

        if (/^BEGIN\b/.test(command)) {
            const result = await originalQuery(...args);
            transactionOpen = true;
            tenantApplied = false;
            await applyTenant();
            return result;
        }
        if (/^(COMMIT|ROLLBACK)\b/.test(command)) {
            try { return await originalQuery(...args); }
            finally { transactionOpen = false; tenantApplied = false; }
        }
        if (!transactionOpen) {
            await originalQuery('BEGIN');
            transactionOpen = true;
            await applyTenant();
            try {
                const result = await originalQuery(...args);
                await originalQuery('COMMIT');
                return result;
            } catch (error) {
                await originalQuery('ROLLBACK').catch(() => { });
                throw error;
            } finally {
                transactionOpen = false;
                tenantApplied = false;
            }
        }
        if (!tenantApplied) await applyTenant();
        return originalQuery(...args);
    };
    client.__tenantContextWrapped = true;
    return client;
};

pool.connect = (...args) => {
    if (typeof args[0] === 'function') {
        const callback = args[0];
        return originalConnect((error, client, release) => callback(error, client ? instrumentClient(client) : client, release));
    }
    return originalConnect().then(instrumentClient);
};

// pg-pool's own pool.query() runs the query inside a pool.connect() callback,
// which can fire in the async context of whoever last released that client.
// The tenant (company) would then be read from the wrong request, or be
// missing so the row policies hide everything. It also hands the client back
// before the wrapper's COMMIT. Run it on a checked-out client in the caller's
// own context instead.
const originalPoolQuery = pool.query.bind(pool);
pool.query = (text, values, callback) => {
    if (typeof text === 'function') return originalPoolQuery(text, values, callback);
    if (typeof values === 'function') {
        callback = values;
        values = undefined;
    }
    const run = async () => {
        const client = await pool.connect();
        let failure;
        try {
            return await client.query(text, values);
        } catch (error) {
            failure = error;
            throw error;
        } finally {
            // A connection-level failure must not go back into the pool.
            client.release(failure && !failure.code ? failure : undefined);
        }
    };
    const result = run();
    if (typeof callback === 'function') {
        result.then((res) => callback(undefined, res), (error) => callback(error));
        return undefined;
    }
    return result;
};

// Test database connection on startup
pool.connect((err, client, release) => {
    if (err) {
        console.error(`❌ PostgreSQL connection failed (${databaseHost}):`);
        console.error(`   Error Message: ${err.message}`);
        console.error('   👉 Check DATABASE_URL in backend/.env and that the database is reachable');
    } else {
        console.log(`✅ Connected to ${isLocalDatabase ? 'local PostgreSQL' : 'PostgreSQL at ' + databaseHost} as ${new URL(databaseUrl).username || 'default user'}.`);
        release();
    }
});

export default pool;
