import express from "express";
import pool from "../db.js";
import { authenticateToken, requireRole } from "../middleware/auth.js";

// Expenses log: rent, salaries, utilities and the like, recorded per garage.
// A garage admin works on their own garage; the company owner picks the garage.
const router = express.Router();
router.use(authenticateToken, requireRole(["admin", "company_owner"]));

// Garages can also type a category of their own; once used it is offered again.
export const EXPENSE_CATEGORIES = [
    "Rent", "Electricity", "Water", "Internet and phone", "Utilities",
    "Salaries and wages", "Overtime", "Staff advance",
    "Daily expense", "Additional expense", "Washing contract", "Workshop supplies", "Tools and equipment",
    "Parts delivery", "Transport and fuel", "Maintenance and repairs", "Marketing", "Insurance", "VAT",
    "Visa and government fees", "Government fees", "Other",
];
// Besides expenses, the log holds money that moves without being a running cost.
const ENTRY_TYPES = { expense: null, stock: "Parts for stock", to_bank: "Cash moved to the bank", cash_in: "Cash added to the box" };
const PAYMENT_METHODS = ["Cash", "Bank transfer", "Card", "Cheque", "Other"];

const isOwner = (req) => req.user.membership_role === "owner";
const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

const garagesFor = async (req) => {
    const all = (await pool.query(
        `SELECT location_id, status='closed' AS deleted, location_name || CASE WHEN status='closed' THEN ' (deleted)' ELSE '' END AS location_name
         FROM workshop_locations WHERE company_id=$1 ORDER BY (status='closed'), location_id`, [req.user.company_id]
    )).rows;
    return isOwner(req) ? all : all.filter((g) => String(g.location_id) === String(req.user.location_id));
};

// The built-in categories plus the ones this company has typed itself.
const knownCategories = async (ids) => {
    const used = (await pool.query("SELECT DISTINCT category FROM expenses WHERE entry_type='expense' AND location_id = ANY($1::bigint[]) ORDER BY 1", [ids])).rows.map((r) => r.category);
    return [...EXPENSE_CATEGORIES.slice(0, -1), ...used.filter((c) => !EXPENSE_CATEGORIES.some((k) => k.toLowerCase() === c.toLowerCase())), "Other"];
};

const readExpense = (body, garages, req, known) => {
    const date = text(body.expense_date, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return { error: "Choose the date of the expense.", field: "expense_date" };
    const entryType = text(body.entry_type, 20) || "expense";
    if (!(entryType in ENTRY_TYPES)) return { error: "Choose what this entry is.", field: "entry_type" };
    const typed = text(body.category, 40).replace(/\s+/g, " ");
    const category = ENTRY_TYPES[entryType] || known.find((c) => c.toLowerCase() === typed.toLowerCase()) || typed;
    if (!category) return { error: "Choose a category.", field: "category" };
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e11) return { error: "Enter an amount greater than zero.", field: "amount" };
    // Moving cash in or out of the box is always cash.
    const method = ["to_bank", "cash_in"].includes(entryType) ? "Cash" : text(body.payment_method, 30);
    if (!method) return { error: "Choose how it was paid.", field: "payment_method" };
    const payment = method ? PAYMENT_METHODS.find((m) => m.toLowerCase() === method.toLowerCase()) : null;
    if (method && !payment) return { error: "Choose how it was paid.", field: "payment_method" };
    let locationId = req.user.location_id;
    if (isOwner(req)) {
        const wanted = garages.find((g) => String(g.location_id) === String(body.garage_id));
        if (!wanted) return { error: "Choose which garage this expense belongs to.", field: "garage_id" };
        locationId = wanted.location_id;
    }
    return {
        value: {
            expense_date: date, entry_type: entryType, reference: text(body.reference, 60) || null, category, amount: Math.round(amount * 1000) / 1000, payment_method: payment,
            description: text(body.description, 300) || null, vendor: text(body.vendor, 150) || null, location_id: locationId,
        },
    };
};

// GET /api/expenses?from=YYYY-MM-DD&to=YYYY-MM-DD&garage=all|<id>&category=
router.get("/", async (req, res) => {
    try {
        const garages = await garagesFor(req);
        let ids = garages.map((g) => g.location_id);
        if (isOwner(req) && req.query.garage && req.query.garage !== "all") {
            ids = ids.filter((id) => String(id) === String(req.query.garage));
            if (!ids.length) return res.status(404).json({ error: "That garage is not part of your company." });
        }
        // Defaults: this month so far. "To" reaches tomorrow (UTC) so garages ahead of UTC see today's entries.
        const today = new Date().toISOString().slice(0, 10);
        const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
        const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || "") ? req.query.from : `${today.slice(0, 8)}01`;
        const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || "") ? req.query.to : tomorrow;
        const category = text(req.query.category, 40) || null;
        const type = req.query.type in ENTRY_TYPES ? req.query.type : null;
        const list = await pool.query(
            `SELECT e.expense_id, e.expense_date::text AS expense_date, e.entry_type, e.reference, e.category, e.description, e.vendor, e.amount, e.payment_method,
                    e.location_id AS garage_id, l.location_name AS garage_name, e.created_at, COALESCE(u.full_name, u.email, u.phone) AS recorded_by
             FROM expenses e JOIN workshop_locations l ON l.location_id=e.location_id
             LEFT JOIN users u ON u.user_id=e.created_by
             WHERE e.location_id = ANY($1::bigint[]) AND e.expense_date BETWEEN $2::date AND $3::date AND ($4::text IS NULL OR e.category=$4) AND ($5::text IS NULL OR e.entry_type=$5)
             ORDER BY e.expense_date DESC, e.expense_id DESC LIMIT 500`, [ids, from, to, category, type]
        );
        // Only real running costs are added up, not cash that moved.
        const total = list.rows.reduce((sum, row) => sum + (row.entry_type === "expense" ? Number(row.amount) : 0), 0);
        const allIds = garages.map((g) => g.location_id);
        return res.json({
            success: true, expenses: list.rows, total, from, to,
            categories: await knownCategories(allIds), payment_methods: PAYMENT_METHODS,
            garages: garages.map((g) => ({ garage_id: g.location_id, name: g.location_name, deleted: g.deleted })), can_choose_garage: isOwner(req),
        });
    } catch (error) {
        console.error("Expenses load failed:", error.message);
        return res.status(500).json({ error: "The expenses could not be loaded." });
    }
});

router.post("/", async (req, res) => {
    try {
        // Nothing new is recorded for a deleted garage; its old expenses can still be corrected.
        const all = await garagesFor(req);
        const parsed = readExpense(req.body || {}, all.filter((g) => !g.deleted), req, await knownCategories(all.map((g) => g.location_id)));
        if (parsed.error) return res.status(400).json(parsed);
        const e = parsed.value;
        const saved = await pool.query(
            `INSERT INTO expenses(company_id, location_id, expense_date, category, description, amount, payment_method, vendor, created_by, entry_type, reference)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING expense_id`,
            [req.user.company_id, e.location_id, e.expense_date, e.category, e.description, e.amount, e.payment_method, e.vendor, req.user.user_id, e.entry_type, e.reference]
        );
        return res.status(201).json({ success: true, expense_id: saved.rows[0].expense_id });
    } catch (error) {
        console.error("Expense save failed:", error.message);
        return res.status(500).json({ error: "The expense could not be saved." });
    }
});

router.put("/:id", async (req, res) => {
    try {
        const garages = await garagesFor(req);
        const parsed = readExpense(req.body || {}, garages, req, await knownCategories(garages.map((g) => g.location_id)));
        if (parsed.error) return res.status(400).json(parsed);
        const e = parsed.value;
        const saved = await pool.query(
            `UPDATE expenses SET location_id=$1, expense_date=$2, category=$3, description=$4, amount=$5, payment_method=$6, vendor=$7, entry_type=$10, reference=$11,
                    updated_at=CURRENT_TIMESTAMP
             WHERE expense_id=$8 AND location_id = ANY($9::bigint[]) RETURNING expense_id`,
            [e.location_id, e.expense_date, e.category, e.description, e.amount, e.payment_method, e.vendor, req.params.id, garages.map((g) => g.location_id), e.entry_type, e.reference]
        );
        if (!saved.rowCount) return res.status(404).json({ error: "That expense was not found." });
        return res.json({ success: true });
    } catch (error) {
        console.error("Expense update failed:", error.message);
        return res.status(500).json({ error: "The expense could not be updated." });
    }
});

router.delete("/:id", async (req, res) => {
    try {
        const garages = await garagesFor(req);
        const removed = await pool.query(
            "DELETE FROM expenses WHERE expense_id=$1 AND location_id = ANY($2::bigint[]) RETURNING expense_id",
            [req.params.id, garages.map((g) => g.location_id)]
        );
        if (!removed.rowCount) return res.status(404).json({ error: "That expense was not found." });
        return res.json({ success: true });
    } catch (error) {
        console.error("Expense delete failed:", error.message);
        return res.status(500).json({ error: "The expense could not be deleted." });
    }
});

export default router;
