import { mkdir, writeFile, copyFile } from "node:fs/promises";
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
        await pool.query("UPDATE companies SET logo_path=$1,updated_at=CURRENT_TIMESTAMP WHERE company_id=$2 AND owner_user_id=$3",
            [`uploads/companies/${companyId}/${fileName}`, companyId, ownerUserId]);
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
    const fileName = path.basename(from);
    const directory = path.join(uploadsRoot, String(companyId));
    await mkdir(directory, { recursive: true });
    await copyFile(from, path.join(directory, fileName));
    const logoPath = `uploads/companies/${companyId}/${fileName}`;
    await pool.query("UPDATE companies SET logo_path=$1 WHERE company_id=$2 AND owner_user_id=$3", [logoPath, companyId, ownerUserId]);
    return logoPath;
}
