// One-time setup of a Neon (or any hosted Postgres) database.
//
//   1. Put the connection string Neon gives you (role neondb_owner) in
//      backend/.env as DATABASE_URL.
//   2. Run:  npm run setup:neon
//   3. Start the backend: it applies the remaining migrations.
//
// Why: Neon's own roles (neondb_owner and any role made in the Neon console)
// have BYPASSRLS, which would switch off the row-level security that keeps
// each company's data apart. This script creates a separate login role
// (garage_app by default) without BYPASSRLS, gives it the database, rewrites
// DATABASE_URL in .env to use it, keeps the owner link as DATABASE_OWNER_URL,
// and builds the base schema as that role.
//
// Safe to run again: an existing role keeps working, objects already owned by
// the app role are left alone, and the schema step only adds what is missing.

import { randomBytes } from "crypto";
import { readFile, writeFile } from "fs/promises";
import path from "path";
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import pg from "pg";
import dotenv from "dotenv";

const backendDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(backendDir, ".env");
dotenv.config({ path: envPath });

const appRole = (process.env.APP_DB_ROLE || "garage_app").trim();
if (!/^[a-z_][a-z0-9_]{0,62}$/.test(appRole)) {
    console.error("APP_DB_ROLE must be a plain lowercase role name.");
    process.exit(1);
}
const ownerUrl = (process.env.DATABASE_OWNER_URL || process.env.DATABASE_URL || "").trim();
if (!ownerUrl) {
    console.error("Put the Neon connection string in backend/.env as DATABASE_URL first.");
    process.exit(1);
}
const parsed = new URL(ownerUrl);
if (["localhost", "127.0.0.1", "::1"].includes(parsed.hostname)) {
    console.error("DATABASE_URL points to this computer. This script is for a hosted database such as Neon.");
    process.exit(1);
}

const connect = (url) => {
    const client = new pg.Client({
        connectionString: url.replace(/([?&])sslmode=[^&]*&?/i, "$1").replace(/[?&]$/, ""),
        ssl: { rejectUnauthorized: true },
    });
    return client.connect().then(() => client);
};
const ident = (name) => `"${name.replace(/"/g, '""')}"`;

const owner = await connect(ownerUrl);
const me = (await owner.query("SELECT current_user AS name, rolbypassrls OR rolsuper AS bypass, rolcreaterole FROM pg_roles WHERE rolname = current_user")).rows[0];
const dbName = (await owner.query("SELECT current_database() AS d")).rows[0].d;
console.log(`Connected to ${parsed.hostname} / ${dbName} as ${me.name}.`);

if (me.name === appRole) {
    console.log(`DATABASE_URL already uses the app role "${appRole}". Building the schema only.`);
    await owner.end();
} else {
    if (!me.rolcreaterole) {
        console.error(`Role ${me.name} cannot create roles. Use the owner connection string from the Neon console.`);
        process.exit(1);
    }
    await owner.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');

    const password = randomBytes(24).toString("base64url");
    const exists = (await owner.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [appRole])).rowCount > 0;
    if (exists) {
        await owner.query(`ALTER ROLE ${ident(appRole)} WITH LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`);
        console.log(`Role ${appRole} exists: new password set, BYPASSRLS off.`);
    } else {
        await owner.query(`CREATE ROLE ${ident(appRole)} WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB PASSWORD '${password}'`);
        console.log(`Created role ${appRole} (no BYPASSRLS).`);
    }
    // Lets the owner hand objects over to the app role below.
    await owner.query(`GRANT ${ident(appRole)} TO ${ident(me.name)}`).catch(() => {});
    await owner.query(`GRANT CONNECT, TEMPORARY ON DATABASE ${ident(dbName)} TO ${ident(appRole)}`);
    await owner.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${ident(appRole)}`);

    // A database that already has tables (made by the owner) is handed over,
    // so the app role owns them and row-level security applies to it.
    const objects = (await owner.query(`
        SELECT 'TABLE' AS kind, format('%I.%I', n.nspname, c.relname) AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m') AND pg_get_userbyid(c.relowner) = current_user
        UNION ALL
        SELECT 'SEQUENCE', format('%I.%I', n.nspname, c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'S' AND pg_get_userbyid(c.relowner) = current_user
           AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('a','i'))
        UNION ALL
        SELECT 'TYPE', format('%I.%I', n.nspname, t.typname) FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
         WHERE n.nspname = 'public' AND t.typtype IN ('e','d','c') AND pg_get_userbyid(t.typowner) = current_user
           AND (t.typrelid = 0 OR (SELECT relkind FROM pg_class WHERE oid = t.typrelid) = 'c')
        UNION ALL
        SELECT 'FUNCTION', p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND pg_get_userbyid(p.proowner) = current_user
           AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
    `)).rows;
    for (const o of objects) {
        await owner.query(`ALTER ${o.kind} ${o.name} OWNER TO ${ident(appRole)}`);
    }
    if (objects.length) console.log(`Handed ${objects.length} existing objects to ${appRole}.`);
    await owner.end();

    // Rewrite .env: the app connects as the app role; the owner link is kept
    // for running this script again.
    const appUrl = new URL(ownerUrl);
    appUrl.username = appRole;
    appUrl.password = password;
    let env = await readFile(envPath, "utf8");
    const setVar = (text, key, value) => {
        const line = `${key}="${value}"`;
        const re = new RegExp(`^${key}=.*$`, "m");
        return re.test(text) ? text.replace(re, line) : `${text.replace(/\s*$/, "")}\n${line}\n`;
    };
    env = setVar(env, "DATABASE_OWNER_URL", ownerUrl);
    env = setVar(env, "DATABASE_URL", appUrl.toString());
    await writeFile(envPath, env);
    process.env.DATABASE_URL = appUrl.toString();
    console.log(`backend/.env updated: DATABASE_URL now uses ${appRole}; the owner link is in DATABASE_OWNER_URL.`);
}

// Base schema, as the app role (the same script a local database uses).
const code = await new Promise((resolve) => {
    spawn(process.execPath, [path.join(backendDir, "migrate_neon.js")], {
        cwd: backendDir,
        env: process.env,
        stdio: "inherit",
    }).on("exit", resolve);
});
if (code !== 0) process.exit(code ?? 1);

// Check the result: the app role must not bypass row-level security.
const app = await connect(process.env.DATABASE_URL);
const role = (await app.query("SELECT rolbypassrls OR rolsuper AS bypass FROM pg_roles WHERE rolname = current_user")).rows[0];
await app.end();
if (role.bypass) {
    console.error(`❌ ${appRole} bypasses row-level security. Remove BYPASSRLS from it before going live.`);
    process.exit(1);
}
console.log(`\n✅ Neon is ready. Start the backend (npm run dev) to apply the remaining migrations.`);
