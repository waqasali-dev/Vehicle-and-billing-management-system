import express from "express";
import pool from "../db.js";
import { authenticateToken, requireRole } from "../middleware/auth.js";
import { DT, LOC, TS, COMPLETED_AT, addDays, addMonths, coreMetrics, iso, num, parseIso, resolveScope, rows, todayIn } from "./reports.routes.js";

// The month reports: daily income, cash and expenses, profit and loss, jobs.
// Each answers one question, so the page can show it in plain words.
const router = express.Router();
router.use(authenticateToken, requireRole(["admin", "company_owner"]));

const round = (n) => Math.round(Number(n || 0) * 1000) / 1000;
const total = (list, key) => round(list.reduce((s, r) => s + num(r[key]), 0));

const GROUPS = {
    "Rent": "bills", "Electricity": "bills", "Water": "bills", "Internet and phone": "bills", "Utilities": "bills",
    "Salaries and wages": "people", "Overtime": "people", "Staff advance": "people",
};

// Works out the month and the garages, runs `build`, and adds what every tab shows.
const monthReport = (build) => async (req, res) => {
    const client = await pool.connect();
    try {
        const scope = await resolveScope(req);
        const tz = scope.garages[0]?.timezone || "UTC";
        const today = todayIn(tz);
        const asked = String(req.query.month || "");
        const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : today.slice(0, 7);
        if (month > today.slice(0, 7)) return res.status(400).json({ error: "That month has not started yet." });
        const start = parseIso(`${month}-01`);
        const end = addMonths(start, 1);
        const ongoing = month === today.slice(0, 7);
        const through = ongoing ? parseIso(today) : addDays(end, -1);
        const before = addMonths(start, -1);
        // A month still running is compared with the same days of the month before.
        const beforeEnd = ongoing ? new Date(Math.min(addDays(before, Math.round((through - start) / 86400000) + 1), start)) : start;
        const ids = scope.garages.map((g) => g.location_id);
        const codes = [...new Set(scope.garages.map((g) => g.currency_code || ""))];
        const company = (await client.query("SELECT display_name, legal_name, vat_number, cr_number FROM companies WHERE company_id=$1", [scope.companyId])).rows[0] || {};
        const setup = (await client.query(
            `SELECT location_id, TO_CHAR(cash_start_month,'YYYY-MM') AS cash_start_month, cash_start_amount::float AS cash_start_amount, monthly_profit_target::float AS monthly_profit_target
             FROM workshop_settings WHERE company_id=$1 AND location_id = ANY($2::bigint[])`, [scope.companyId, ids]
        )).rows;
        const base = {
            success: true, company,
            month: {
                id: month, label: start.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }), ongoing, today, through: iso(through),
                previous: iso(before).slice(0, 7), next: ongoing ? null : iso(end).slice(0, 7), previous_label: before.toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }), timezone: tz,
            },
            scope: {
                combined: scope.combined, garage_id: scope.combined ? "all" : scope.garages[0].location_id, garage_name: scope.combined ? "All garages" : scope.garages[0].name,
                garages: scope.all.map((g) => ({ garage_id: g.location_id, name: g.name })), can_choose_garage: req.user.membership_role === "owner",
            },
            currency: { code: codes[0], symbol: scope.garages[0]?.currency_symbol, decimals: scope.garages[0]?.currency_decimals, mixed: codes.length > 1 },
            generated_at: new Date().toISOString(),
        };
        // Money in different currencies cannot be added up.
        if (base.currency.mixed) return res.json(base);
        const p = [ids, iso(start), iso(end), tz];
        return res.json({ ...base, ...(await build({ client, p, prev: [ids, iso(before), iso(beforeEnd), tz], scope, setup, month, start, through, req })) });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ error: error.message });
        console.error("Month report failed:", error);
        return res.status(500).json({ error: "The report could not be prepared." });
    } finally {
        client.release();
    }
};

const RECEIVED = `COALESCE(SUM(paid_cash),0) AS cash, COALESCE(SUM(paid_bank),0) AS bank, COALESCE(SUM(paid_transfer),0) AS transfer,
    COALESCE(SUM(total_amount) FILTER (WHERE payment_method IS NULL),0) AS unknown, COALESCE(SUM(total_amount),0) AS received,
    COUNT(*) FILTER (WHERE payment_method IS NULL) AS unknown_count`;
const received = async (client, p) => {
    const [r] = await rows(client, `SELECT ${RECEIVED} FROM invoice_data WHERE ${LOC()} AND status::text='paid' AND ${DT("date_paid")}`, p);
    return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, num(v)]));
};

// ---- Daily income: what came in each day, and how it was paid --------------
router.get("/income", monthReport(async ({ client, p, prev, start, through }) => {
    const list = await rows(client, `
        SELECT i.invoice_id, i.work_order_id, i.status::text AS status, i.payment_method, i.total_amount, i.tax_amount, i.discount_amount + i.referral_credit_amount AS discount,
            i.paid_cash AS cash, i.paid_bank AS bank, i.paid_transfer AS transfer,
            TO_CHAR(CASE WHEN i.status::text='paid' THEN i.date_paid ELSE i.date_issued END,'YYYY-MM-DD') AS day,
            o.full_name AS customer, TRIM(CONCAT(v.make,' ',v.model)) AS car, v.license_plate AS plate, l.location_name AS garage,
            COALESCE(it.labour,0) AS labour, COALESCE(it.parts,0) AS parts
        FROM invoice_data i JOIN car_owners o ON o.owner_id=i.owner_id JOIN work_order_data w ON w.work_order_id=i.work_order_id
        JOIN vehicles v ON v.vehicle_id=w.vehicle_id LEFT JOIN workshop_locations l ON l.location_id=i.location_id
        LEFT JOIN LATERAL (SELECT SUM(total_price) FILTER (WHERE item_type::text<>'part') AS labour, SUM(total_price) FILTER (WHERE item_type::text='part') AS parts
            FROM work_order_items WHERE work_order_id=i.work_order_id) it ON TRUE
        WHERE ${LOC("i.location_id")} AND ((i.status::text='paid' AND ${DT("i.date_paid")}) OR (i.status::text IN ('pending','overdue') AND ${DT("i.date_issued")}))
        ORDER BY day DESC, i.invoice_id DESC`, p);
    const invoices = list.map((r) => ({
        ...r, paid: r.status === "paid", total: num(r.total_amount), cash: num(r.cash), bank: num(r.bank), transfer: num(r.transfer),
        unknown: r.status === "paid" && !r.payment_method ? num(r.total_amount) : 0, unpaid: r.status === "paid" ? 0 : num(r.total_amount),
        labour: num(r.labour), parts: num(r.parts), vat: num(r.tax_amount), discount: num(r.discount),
    }));
    const days = [];
    for (let d = start; d <= through; d = addDays(d, 1)) {
        const day = iso(d);
        const of = invoices.filter((i) => i.day === day), paid = of.filter((i) => i.paid);
        days.push({
            day, received: total(paid, "total"), cash: total(of, "cash"), bank: total(of, "bank"), transfer: total(of, "transfer"), unknown: total(of, "unknown"), unpaid: total(of, "unpaid"),
            labour: total(paid, "labour"), parts: total(paid, "parts"), vat: total(paid, "vat"), discount: total(paid, "discount"), invoices: paid.length,
        });
    }
    const [older] = await rows(client, `SELECT COALESCE(SUM(total_amount),0) AS amount, COUNT(*) AS invoices FROM invoice_data
        WHERE ${LOC()} AND status::text IN ('pending','overdue') AND date_issued < $2::date`, p);
    return {
        totals: { ...(await received(client, p)), unpaid: total(invoices, "unpaid"), unpaid_count: invoices.filter((i) => !i.paid).length, labour: total(days, "labour"), parts: total(days, "parts"), vat: total(days, "vat"), discount: total(days, "discount") },
        previous: await received(client, prev), older_unpaid: { amount: num(older.amount), invoices: num(older.invoices) }, days, invoices,
    };
}));

// ---- Cash and expenses: the cash box, and where money went -----------------
const CASH_OUT = "payment_method='Cash' AND entry_type<>'cash_in'";
router.get("/cash", monthReport(async ({ client, p, setup, scope, month }) => {
    const entries = (await rows(client, `SELECT e.expense_id, e.expense_date::text AS day, e.entry_type, e.category, e.description, e.vendor, e.reference, e.payment_method, e.amount, l.location_name AS garage
        FROM expenses e JOIN workshop_locations l ON l.location_id=e.location_id
        WHERE ${LOC("e.location_id")} AND ${DT("e.expense_date")} ORDER BY e.expense_date DESC, e.expense_id DESC`, p))
        .map((e) => ({ ...e, amount: num(e.amount), cash: e.payment_method === "Cash" }));
    const sum = (test) => round(entries.filter(test).reduce((s, e) => s + e.amount, 0));
    const categories = {};
    for (const e of entries.filter((x) => x.entry_type === "expense")) {
        const c = categories[e.category] ||= { category: e.category, cash: 0, other: 0, total: 0, entries: 0 };
        c[e.cash ? "cash" : "other"] = round(c[e.cash ? "cash" : "other"] + e.amount); c.total = round(c.total + e.amount); c.entries += 1;
    }
    const income = await received(client, p);
    // What was in the box on the 1st: the amount the garage counted at the start,
    // plus everything in and out since then.
    let opening = 0;
    const missing = [];
    for (const g of scope.garages) {
        const s = setup.find((x) => String(x.location_id) === String(g.location_id));
        if (!s?.cash_start_month || s.cash_start_amount === null || s.cash_start_month > month) { missing.push({ garage_id: g.location_id, name: g.name, start_month: s?.cash_start_month || null }); continue; }
        const since = [[g.location_id], `${s.cash_start_month}-01`, p[1], p[3]];
        const [r] = await rows(client, `SELECT
            (SELECT COALESCE(SUM(paid_cash),0) FROM invoice_data WHERE ${LOC()} AND status::text='paid' AND ${DT("date_paid")}) AS came_in,
            (SELECT COALESCE(SUM(CASE WHEN entry_type='cash_in' THEN amount WHEN ${CASH_OUT} THEN -amount END),0) FROM expenses WHERE ${LOC()} AND ${DT("expense_date")}) AS moved`, since);
        opening += s.cash_start_amount + num(r.came_in) + num(r.moved);
    }
    const box = {
        opening: missing.length ? null : round(opening), missing, received: income.cash, added: sum((e) => e.entry_type === "cash_in"),
        expenses: sum((e) => e.cash && e.entry_type === "expense"), stock: sum((e) => e.cash && e.entry_type === "stock"), to_bank: sum((e) => e.entry_type === "to_bank"),
    };
    box.change = round(box.received + box.added - box.expenses - box.stock - box.to_bank);
    box.closing = box.opening === null ? null : round(box.opening + box.change);
    const one = scope.combined ? null : setup[0];
    return {
        box, entries, categories: Object.values(categories).sort((a, b) => b.total - a.total),
        spent: { total: sum((e) => e.entry_type === "expense"), cash: box.expenses, other: sum((e) => !e.cash && e.entry_type === "expense"), stock: sum((e) => e.entry_type === "stock") },
        unknown: { amount: income.unknown, invoices: income.unknown_count },
        setup: one && { cash_start_month: one.cash_start_month, cash_start_amount: one.cash_start_amount },
    };
}));

// ---- Profit and loss -------------------------------------------------------
router.get("/profit", monthReport(async ({ client, p, prev, setup, scope }) => {
    const [current, previous, spent, owed] = [
        await coreMetrics(client, p), await coreMetrics(client, prev),
        await rows(client, `SELECT category, COALESCE(NULLIF(TRIM(vendor),''), NULLIF(TRIM(description),''), 'No name') AS label, SUM(amount) AS amount
            FROM expenses WHERE entry_type='expense' AND ${LOC()} AND ${DT("expense_date")} GROUP BY 1,2 ORDER BY amount DESC`, p),
        await rows(client, `SELECT COALESCE(SUM(total_amount),0) AS amount, COUNT(*) AS invoices FROM invoice_data
            WHERE ${LOC()} AND status::text IN ('pending','overdue') AND ${DT("date_issued")}`, p),
    ];
    const groups = ["bills", "people", "other"].map((id) => {
        const of = spent.filter((r) => (GROUPS[r.category] || "other") === id);
        const categories = [...new Set(of.map((r) => r.category))].map((category) => {
            const lines = of.filter((r) => r.category === category).map((r) => ({ label: r.label, amount: num(r.amount) }));
            return { category, total: total(lines, "amount"), lines };
        }).sort((a, b) => b.total - a.total);
        return { id, total: total(categories, "total"), categories };
    });
    const targets = setup.map((s) => s.monthly_profit_target).filter((t) => t !== null);
    return {
        current: { ...current, other_revenue: round(current.revenue + current.discounts - current.labour_revenue - current.parts_revenue) },
        previous, groups, unpaid: { amount: num(owed[0].amount), invoices: num(owed[0].invoices) },
        // Added up only when every garage shown has one.
        target: targets.length && targets.length === scope.garages.length ? round(targets.reduce((a, b) => a + b, 0)) : null,
    };
}));

// ---- What is still missing before the month's numbers are complete ----------
router.get("/missing", monthReport(async ({ client, p, prev, setup, scope, month }) => {
    const full = [p[0], prev[1], p[1], p[3]]; // the whole month before
    const [unrecorded, noInvoice, noCost, freeStock, regular] = [
        (await rows(client, `SELECT COUNT(*) AS n, COALESCE(SUM(total_amount),0) AS amount FROM invoice_data
            WHERE ${LOC()} AND status::text='paid' AND payment_method IS NULL AND ${DT("date_paid")}`, p))[0],
        await rows(client, `SELECT w.work_order_id AS id, TRIM(CONCAT(v.make,' ',v.model)) AS label FROM work_order_data w JOIN vehicles v ON v.vehicle_id=w.vehicle_id
            WHERE ${LOC("w.location_id")} AND w.status::text IN ('ready','completed') AND ${TS("w.updated_at")}
            AND NOT EXISTS (SELECT 1 FROM invoice_data i WHERE i.work_order_id=w.work_order_id) ORDER BY w.work_order_id DESC LIMIT 100`, p),
        await rows(client, `SELECT i.work_order_id AS id, it.description AS label FROM invoice_data i JOIN work_order_items it ON it.work_order_id=i.work_order_id
            WHERE ${LOC("i.location_id")} AND i.status::text<>'cancelled' AND ${DT("i.date_issued")} AND it.item_type::text='part' AND it.bought_cost IS NULL
            AND NOT EXISTS (SELECT 1 FROM work_order_item_allocations al WHERE al.item_id=it.item_id) ORDER BY i.work_order_id DESC LIMIT 100`, p),
        await rows(client, `SELECT DISTINCT d.part_id AS id, d.part_name AS label FROM invoice_data i JOIN work_order_items it ON it.work_order_id=i.work_order_id
            JOIN work_order_item_allocations al ON al.item_id=it.item_id JOIN inventory_data d ON d.part_id=it.part_id
            WHERE ${LOC("i.location_id")} AND i.status::text<>'cancelled' AND ${DT("i.date_issued")} AND al.unit_cost=0 ORDER BY 2 LIMIT 100`, p),
        // Costs that come back every month: recorded last month, not yet this one.
        (await rows(client, `SELECT DISTINCT category FROM expenses WHERE ${LOC()} AND entry_type='expense' AND ${DT("expense_date")} ORDER BY 1`, full)).map((r) => r.category)
            .filter((c) => GROUPS[c] && !["Overtime", "Staff advance"].includes(c)),
    ];
    const now = (await rows(client, `SELECT DISTINCT category FROM expenses WHERE ${LOC()} AND entry_type='expense' AND ${DT("expense_date")}`, p)).map((r) => r.category);
    const noCash = scope.garages.filter((g) => !setup.find((s) => String(s.location_id) === String(g.location_id) && s.cash_start_month && s.cash_start_month <= month));
    return {
        items: [
            num(unrecorded.n) && { id: "payment", count: num(unrecorded.n), amount: num(unrecorded.amount) },
            noInvoice.length && { id: "invoice", count: noInvoice.length, list: noInvoice },
            noCost.length && { id: "cost", count: noCost.length, list: noCost },
            freeStock.length && { id: "stock", count: freeStock.length, list: freeStock },
            ...regular.filter((c) => !now.includes(c)).map((c) => ({ id: "regular", category: c })),
            noCash.length && !setup.some((s) => s.cash_start_month > month) && { id: "cash", list: noCash.map((g) => ({ id: g.location_id, label: g.name })) },
        ].filter(Boolean),
    };
}));

// ---- Jobs: every car received this month, and older ones not finished ------
router.get("/jobs", monthReport(async ({ client, p }) => ({
    jobs: (await rows(client, `
        SELECT w.work_order_id, w.status::text AS status, w.initial_observations AS request, TO_CHAR(w.created_at AT TIME ZONE $4,'YYYY-MM-DD') AS received,
            (w.created_at < ($2::date::timestamp AT TIME ZONE $4)) AS earlier, TRIM(CONCAT(v.make,' ',v.model)) AS car, v.license_plate AS plate,
            o.full_name AS customer, o.phone_number AS phone, l.location_name AS garage, w.total_cost, i.invoice_id, i.status::text AS invoice_status, i.total_amount, i.payment_method,
            CASE WHEN w.status::text='completed' THEN TO_CHAR(${COMPLETED_AT} AT TIME ZONE $4,'YYYY-MM-DD') END AS delivered
        FROM work_order_data w JOIN vehicles v ON v.vehicle_id=w.vehicle_id JOIN car_owners o ON o.owner_id=v.owner_id
        LEFT JOIN workshop_locations l ON l.location_id=w.location_id LEFT JOIN invoice_data i ON i.work_order_id=w.work_order_id AND i.status::text<>'cancelled'
        WHERE ${LOC("w.location_id")} AND (${TS("w.created_at")} OR (w.created_at < ($2::date::timestamp AT TIME ZONE $4)
            AND (w.status::text NOT IN ('completed','cancelled') OR i.status::text IN ('pending','overdue'))))
        ORDER BY w.created_at DESC, w.work_order_id DESC LIMIT 3000`, p)).map(({ total_cost, total_amount, ...j }) => ({
        ...j, paid: j.invoice_status === "paid", unpaid: ["pending", "overdue"].includes(j.invoice_status),
        // No amount until work has started.
        amount: total_amount !== null ? num(total_amount) : ["in_progress", "quality_check", "ready", "completed"].includes(j.status) && num(total_cost) ? num(total_cost) : null,
    })),
})));

// ---- The two numbers a garage sets itself ----------------------------------
router.put("/setup", async (req, res) => {
    try {
        const scope = await resolveScope({ ...req, user: req.user, query: { garage: req.body?.garage_id || "all" } });
        if (scope.garages.length !== 1) return res.status(400).json({ error: "Choose one garage first." });
        const { cash_start_month: month, cash_start_amount: cash, monthly_profit_target: target } = req.body;
        const amount = (v) => v !== null && v !== "" && v !== undefined && Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) < 1e10;
        const set = [], values = [scope.companyId, scope.garages[0].location_id];
        const put = (column, value) => { values.push(value); set.push(`${column}=$${values.length}`); };
        if (month !== undefined || cash !== undefined) {
            if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ""))) return res.status(400).json({ error: "Choose the month the cash count is for." });
            if (!amount(cash)) return res.status(400).json({ error: "Enter how much cash was in the box. It can be 0." });
            put("cash_start_month", `${month}-01`); put("cash_start_amount", Number(cash));
        }
        if (target !== undefined) {
            if (target !== null && target !== "" && !amount(target)) return res.status(400).json({ error: "Enter the profit you aim for each month." });
            put("monthly_profit_target", Number(target) || null);
        }
        if (!set.length) return res.status(400).json({ error: "Nothing to save." });
        const saved = await pool.query(`UPDATE workshop_settings SET ${set.join(", ")} WHERE company_id=$1 AND location_id=$2`, values);
        if (!saved.rowCount) return res.status(404).json({ error: "That garage has no settings yet." });
        return res.json({ success: true });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ error: error.message });
        console.error("Report setup failed:", error.message);
        return res.status(500).json({ error: "That could not be saved." });
    }
});

export default router;
