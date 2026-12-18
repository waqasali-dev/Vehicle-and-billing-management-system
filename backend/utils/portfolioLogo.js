import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import pool from "../db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadsRoot = path.resolve(__dirname, "..", "uploads", "companies");

// One logo per portfolio owner: writing it to every garage they own keeps each
// garage's own path checks (uploads/companies/<id>/...) unchanged.
export async function saveLogoForPortfolio(ownerUserId, bytes, extension) {
    const owned = await pool.query("SELECT company_id FROM companies WHERE owner_user_id=$1", [ownerUserId]);
    const fileName = `${crypto.randomBytes(16).toString("hex")}.${extension}`;
    for (const { company_id: companyId } of owned.rows) {
        const directory = path.join(uploadsRoot, String(companyId));
        await mkdir(directory, { recursive: true });
        await writeFile(path.join(directory, fileName), bytes, { flag: "wx" });
        await pool.query("UPDATE companies SET logo_path=$1,logo_data=$4,updated_at=CURRENT_TIMESTAMP WHERE company_id=$2 AND owner_user_id=$3",
            [`uploads/companies/${companyId}/${fileName}`, companyId, ownerUserId, bytes]);
    }
    return { fileName, companyIds: owned.rows.map((row) => row.company_id) };
}

// A garage added later starts with the portfolio's current logo.
export async function inheritPortfolioLogo(ownerUserId, companyId) {
    const source = await pool.query(
        `SELECT company_id,logo_path FROM companies
         WHERE owner_user_id=$1 AND company_id<>$2 AND logo_path IS NOT NULL
         ORDER BY updated_at DESC LIMIT 1`, [ownerUserId, companyId]);
    const row = source.rows[0];
    if (!row || !row.logo_path.startsWith(`uploads/companies/${row.company_id}/`)) return null;
    const from = path.resolve(__dirname, "..", row.logo_path);
    if (!from.startsWith(path.join(uploadsRoot, String(row.company_id)) + path.sep)) return null;
    const bytes = await readCompanyLogo(row.company_id, row.logo_path);
    if (!bytes) return null;
    const fileName = path.basename(from);
    const directory = path.join(uploadsRoot, String(companyId));
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, fileName), bytes);
    const logoPath = `uploads/companies/${companyId}/${fileName}`;
    await pool.query("UPDATE companies SET logo_path=$1,logo_data=$4 WHERE company_id=$2 AND owner_user_id=$3", [logoPath, companyId, ownerUserId, bytes]);
    return logoPath;
}

// The logo's bytes: from the file when it is there, otherwise from the copy in
// the database (hosts like Render wipe uploads/ on each deploy), restoring the
// file as a cache. Callers have already checked that logoPath belongs to the company.
export async function readCompanyLogo(companyId, logoPath) {
    const absolutePath = path.resolve(__dirname, "..", logoPath);
    try {
        return await readFile(absolutePath);
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    const result = await pool.query("SELECT logo_data FROM companies WHERE company_id=$1 AND logo_path=$2", [companyId, logoPath]);
    const bytes = result.rows[0]?.logo_data;
    if (!bytes) return null;
    try {
        await mkdir(path.dirname(absolutePath), { recursive: true });
        await writeFile(absolutePath, bytes);
    } catch (_) {}
    return bytes;
}
