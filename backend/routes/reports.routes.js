import express from "express";
import pool from "../db.js";
import { authenticateToken, requireRole } from "../middleware/auth.js";

// Daily, weekly and monthly management reports.
// A garage admin always gets their own garage. The company owner picks one
// garage or "all" (every garage of the company combined, plus a comparison).
const router = express.Router();
router.use(authenticateToken, requireRole(["admin", "company_owner"]));

const PERIODS = { daily: "day", weekly: "week", monthly: "month" };

// ---- dates -----------------------------------------------------------------
const pad = (n) => String(n).padStart(2, "0");
export const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const parseIso = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
export const addDays = (d, n) => new Date(d.getTime() + n * 86400000);
export const addMonths = (d, n) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
export const todayIn = (tz) => {
    try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
    catch { return iso(new Date()); }
};
// Weeks start on Monday.
const periodStart = (unit, d) => {
    if (unit === "week") return addDays(d, -((d.getUTCDay() + 6) % 7));
    if (unit === "month") return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
    return d;
};
const periodEnd = (unit, start) => (unit === "month" ? addMonths(start, 1) : addDays(start, unit === "week" ? 7 : 1));
const shift = (unit, start, n) => (unit === "month" ? addMonths(start, n) : addDays(start, n * (unit === "week" ? 7 : 1)));
const isoWeek = (d) => {
    const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
    return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
};

// ---- scope -----------------------------------------------------------------
// Returns { companyId, garages:[{location_id,name,...}], combined }.
export const resolveScope = async (req) => {
    const role = req.user.membership_role;
    const companyId = req.user.company_id;
    const all = (await pool.query(
        `SELECT l.location_id, l.location_name || CASE WHEN l.status='closed' THEN ' (deleted)' ELSE '' END AS name, l.timezone, l.phone, l.address,
                COALESCE(s.currency_code,'') AS currency_code, COALESCE(s.currency_symbol,'') AS currency_symbol,
                COALESCE(s.currency_decimals,2) AS currency_decimals
         FROM workshop_locations l
         LEFT JOIN workshop_settings s ON s.company_id=l.company_id AND s.location_id=l.location_id
         WHERE l.company_id=$1 ORDER BY (l.status='closed'), l.location_id`, [companyId]
    )).rows;
    if (role === "owner") {
        const wanted = String(req.query.garage || "all");
        if (wanted === "all") return { companyId, garages: all, all, combined: true };
        const one = all.filter((g) => String(g.location_id) === wanted);
        if (!one.length) throw Object.assign(new Error("That garage is not part of your company."), { status: 404 });
        return { companyId, garages: one, all, combined: false };
    }
    // Garage admin: their own garage, whatever was asked for.
    const own = all.filter((g) => String(g.location_id) === String(req.user.location_id));
    if (!own.length) throw Object.assign(new Error("Your garage could not be found."), { status: 404 });
    return { companyId, garages: own, all: own, combined: false };
};

// ---- queries ---------------------------------------------------------------
// Every query takes $1 = garage ids, $2 = first day, $3 = day after the last, $4 = time zone.
export const TS = (col) => `${col} >= ($2::date::timestamp AT TIME ZONE $4) AND ${col} < ($3::date::timestamp AT TIME ZONE $4)`;
export const DT = (col) => `${col} >= $2::date AND ${col} < $3::date`;
export const LOC = (col = "location_id") => `${col} = ANY($1::bigint[])`;
export const num = (v) => Number(v || 0);
// Stock received from a supplier; leaves out stock-count corrections and
// baseline rows the system creates when it migrates old stock.
const BOUGHT = (b = "") => `NOT (COALESCE(${b}batch_number,'') LIKE 'ADJ-%' OR COALESCE(${b}notes,'') LIKE 'Baseline%' OR COALESCE(${b}notes,'') LIKE 'Migrated%')`;
// Every query is sent all four parameters; this declares them even where a
// query does not use them all (Postgres rejects unused parameters otherwise).
const PARAMS = "_p AS (SELECT $1::bigint[] AS g, $2::date AS f, $3::date AS t, $4::text AS z)";
const withParams = (sql) => {
    const trimmed = sql.trimStart();
    return /^WITH\s/i.test(trimmed) ? trimmed.replace(/^WITH\s/i, `WITH ${PARAMS}, `) : `WITH ${PARAMS} ${trimmed}`;
};

export const COMPLETED_AT = `COALESCE((SELECT MAX(a.created_at) FROM audit_logs a WHERE a.work_order_id=w.work_order_id
    AND a.event_type='STATUS_CHANGE' AND a.payload_json->>'new_status'='completed'), w.updated_at)`;

// Headline numbers for one window (used for this period, the previous one, and each garage).
export const coreMetrics = async (client, p) => {
    const one = async (sql) => (await client.query(withParams(sql), p)).rows[0] || {};
    const [inv, paid, items, cost, buys, exp, jobs, people, book] = await Promise.all([
        one(`SELECT COUNT(*) AS invoices, COALESCE(SUM(subtotal - discount_amount - referral_credit_amount),0) AS revenue,
                    COALESCE(SUM(tax_amount),0) AS vat, COALESCE(SUM(total_amount),0) AS invoiced,
                    COALESCE(SUM(discount_amount + referral_credit_amount),0) AS discounts
             FROM invoice_data WHERE ${LOC()} AND status::text <> 'cancelled' AND ${DT("date_issued")}`),
        one(`SELECT COALESCE(SUM(total_amount),0) AS collected FROM invoice_data
             WHERE ${LOC()} AND status::text='paid' AND ${DT("date_paid")}`),
        one(`SELECT COALESCE(SUM(CASE WHEN it.item_type::text='part' THEN it.total_price END),0) AS parts_revenue,
                    COALESCE(SUM(CASE WHEN it.item_type::text<>'part' THEN it.total_price END),0) AS labour_revenue,
                    COALESCE(SUM(CASE WHEN it.item_type::text<>'part' THEN it.quantity_or_hours END),0) AS labour_hours
             FROM invoice_data i JOIN work_order_items it ON it.work_order_id=i.work_order_id
             WHERE ${LOC("i.location_id")} AND i.status::text <> 'cancelled' AND ${DT("i.date_issued")}`),
        // From stock: what the batch cost. Otherwise: what was paid for that line.
        one(`SELECT COALESCE(SUM(COALESCE((SELECT SUM(al.quantity * al.unit_cost) FROM work_order_item_allocations al WHERE al.item_id=it.item_id), it.bought_cost)),0) AS parts_cost
             FROM invoice_data i JOIN work_order_items it ON it.work_order_id=i.work_order_id
             WHERE ${LOC("i.location_id")} AND i.status::text <> 'cancelled' AND ${DT("i.date_issued")}`),
        one(`SELECT COALESCE(SUM(quantity_received * unit_cost),0) AS purchases, COALESCE(SUM(quantity_received),0) AS units_bought
             FROM inventory_batches WHERE ${LOC()} AND ${BOUGHT()} AND ${TS("received_date")}`),
        one(`SELECT COALESCE(SUM(amount),0) AS expenses FROM expenses WHERE entry_type='expense' AND ${LOC()} AND ${DT("expense_date")}`),
        one(`SELECT COUNT(*) FILTER (WHERE ${TS("w.created_at")}) AS jobs_opened,
                    COUNT(*) FILTER (WHERE w.status::text='completed' AND ${TS(COMPLETED_AT)}) AS jobs_completed,
                    COUNT(*) FILTER (WHERE w.status::text='cancelled' AND ${TS("w.updated_at")}) AS jobs_cancelled
             FROM work_order_data w WHERE ${LOC("w.location_id")}`),
        one(`SELECT (SELECT COUNT(*) FROM car_owners WHERE ${LOC()} AND ${TS("created_at")}) AS new_customers,
                    (SELECT COUNT(*) FROM vehicles WHERE (${LOC()} OR (location_id IS NULL AND cardinality($1::bigint[]) = (SELECT COUNT(*) FROM workshop_locations WHERE company_id = NULLIF(current_setting('app.company_id', true), '')::bigint))) AND ${TS("created_at")}) AS new_cars,
                    (SELECT COUNT(*) FROM staff_data WHERE ${LOC()} AND ${TS("created_at")}) AS new_staff,
                    (SELECT COUNT(*) FROM staff_data WHERE ${LOC()} AND ${TS("left_at")}) AS staff_left`),
        one(`SELECT COUNT(*) AS bookings FROM appointments WHERE ${LOC()} AND ${TS("created_at")}`),
    ]);
    const revenue = num(inv.revenue), partsCost = num(cost.parts_cost), expenses = num(exp.expenses);
    return {
        invoices: num(inv.invoices), revenue, vat: num(inv.vat), invoiced: num(inv.invoiced), discounts: num(inv.discounts),
        collected: num(paid.collected), parts_revenue: num(items.parts_revenue), labour_revenue: num(items.labour_revenue),
        labour_hours: num(items.labour_hours), parts_cost: partsCost, gross_profit: revenue - partsCost,
        gross_margin: revenue > 0 ? (revenue - partsCost) / revenue : null,
        purchases: num(buys.purchases), units_bought: num(buys.units_bought), expenses, net_profit: revenue - partsCost - expenses,
        jobs_opened: num(jobs.jobs_opened), jobs_completed: num(jobs.jobs_completed), jobs_cancelled: num(jobs.jobs_cancelled),
        new_customers: num(people.new_customers), new_cars: num(people.new_cars), new_staff: num(people.new_staff),
        staff_left: num(people.staff_left), bookings: num(book.bookings),
    };
};

export const rows = async (client, sql, p) => (await client.query(withParams(sql), p)).rows;

const details = async (client, p, unit) => {
    const [
        topServices, purchaseParts, suppliers, priceChanges, expenseCats, expenseList, statusNow, openAging, turnaround,
        topMakes, returning, removedCars, bookingStatus, bookingSource, busyDays, busyHours, technicians, newStaff, leftStaff,
        stock, lowStock, slowMovers, adminEvents, referrals, rewards,
    ] = await Promise.all([
        rows(client, `SELECT it.description, COUNT(*) AS times, COALESCE(SUM(it.total_price),0) AS revenue
            FROM invoice_data i JOIN work_order_items it ON it.work_order_id=i.work_order_id
            WHERE ${LOC("i.location_id")} AND i.status::text<>'cancelled' AND ${DT("i.date_issued")} AND it.item_type::text<>'part'
            GROUP BY it.description ORDER BY revenue DESC LIMIT 5`, p),
        rows(client, `SELECT d.part_name, d.sku, SUM(b.quantity_received) AS quantity, SUM(b.quantity_received*b.unit_cost) AS cost
            FROM inventory_batches b JOIN inventory_data d ON d.part_id=b.part_id
            WHERE ${LOC("b.location_id")} AND ${BOUGHT("b.")} AND ${TS("b.received_date")}
            GROUP BY d.part_name, d.sku ORDER BY cost DESC LIMIT 5`, p),
        rows(client, `SELECT COALESCE(NULLIF(TRIM(supplier_name),''),'Not recorded') AS supplier, COUNT(*) AS deliveries,
                SUM(quantity_received*unit_cost) AS cost
            FROM inventory_batches WHERE ${LOC()} AND ${BOUGHT()} AND ${TS("received_date")}
            GROUP BY 1 ORDER BY cost DESC LIMIT 8`, p),
        rows(client, `SELECT COUNT(*) AS changes FROM inventory_price_history WHERE ${LOC()} AND ${TS("recorded_at")}
            AND (old_selling_price IS DISTINCT FROM new_selling_price OR old_unit_cost IS DISTINCT FROM new_unit_cost)`, p),
        rows(client, `SELECT category, COUNT(*) AS entries, SUM(amount) AS amount FROM expenses
            WHERE entry_type='expense' AND ${LOC()} AND ${DT("expense_date")} GROUP BY category ORDER BY amount DESC`, p),
        rows(client, `SELECT e.expense_date, e.category, e.description, e.vendor, e.amount, l.location_name AS garage
            FROM expenses e JOIN workshop_locations l ON l.location_id=e.location_id
            WHERE e.entry_type='expense' AND ${LOC("e.location_id")} AND ${DT("e.expense_date")} ORDER BY e.amount DESC LIMIT 10`, p),
        rows(client, `SELECT status::text AS status, COUNT(*) AS jobs FROM work_order_data
            WHERE ${LOC()} AND status::text NOT IN ('completed','cancelled') GROUP BY 1 ORDER BY 2 DESC`, p),
        rows(client, `SELECT
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '2 days') AS under_2_days,
                COUNT(*) FILTER (WHERE created_at < NOW() - INTERVAL '2 days' AND created_at >= NOW() - INTERVAL '7 days') AS days_2_to_7,
                COUNT(*) FILTER (WHERE created_at < NOW() - INTERVAL '7 days') AS over_7_days
            FROM work_order_data WHERE ${LOC()} AND status::text NOT IN ('completed','cancelled')`, p),
        rows(client, `SELECT AVG(EXTRACT(EPOCH FROM (${COMPLETED_AT} - w.created_at)) / 3600) AS avg_hours
            FROM work_order_data w WHERE ${LOC("w.location_id")} AND w.status::text='completed' AND ${TS(COMPLETED_AT)}`, p),
        rows(client, `SELECT v.make, v.model, COUNT(DISTINCT w.work_order_id) AS jobs
            FROM work_order_data w JOIN vehicles v ON v.vehicle_id=w.vehicle_id
            WHERE ${LOC("w.location_id")} AND ${TS("w.created_at")} GROUP BY v.make, v.model ORDER BY jobs DESC LIMIT 5`, p),
        rows(client, `WITH visits AS (
                SELECT DISTINCT v.owner_id FROM work_order_data w JOIN vehicles v ON v.vehicle_id=w.vehicle_id
                WHERE ${LOC("w.location_id")} AND ${TS("w.created_at")})
            SELECT COUNT(*) AS customers_served,
                COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM work_order_data w2 JOIN vehicles v2 ON v2.vehicle_id=w2.vehicle_id
                    WHERE v2.owner_id=visits.owner_id AND w2.created_at < ($2::date::timestamp AT TIME ZONE $4))) AS returning_customers
            FROM visits`, p),
        rows(client, `SELECT COUNT(*) AS removed FROM vehicles WHERE (${LOC()} OR location_id IS NULL) AND ${TS("owner_removed_at")}`, p),
        rows(client, `SELECT status, COUNT(*) AS bookings FROM appointments WHERE ${LOC()} AND ${DT("appointment_date")} GROUP BY 1`, p),
        rows(client, `SELECT booked_by, COUNT(*) AS bookings FROM appointments WHERE ${LOC()} AND ${TS("created_at")} GROUP BY 1`, p),
        rows(client, `SELECT EXTRACT(ISODOW FROM appointment_date)::int AS dow, COUNT(*) AS bookings FROM appointments
            WHERE ${LOC()} AND ${DT("appointment_date")} AND status<>'cancelled' GROUP BY 1 ORDER BY 1`, p),
        rows(client, `SELECT EXTRACT(HOUR FROM start_time)::int AS hour, COUNT(*) AS bookings FROM appointments
            WHERE ${LOC()} AND ${DT("appointment_date")} AND status<>'cancelled' GROUP BY 1 ORDER BY 1`, p),
        rows(client, `SELECT s.staff_id, s.full_name, s.role,
                COUNT(DISTINCT w.work_order_id) FILTER (WHERE w.status::text='completed' AND ${TS(COMPLETED_AT)}) AS jobs_completed,
                COALESCE((SELECT SUM(it.quantity_or_hours) FROM invoice_data i JOIN work_order_data w3 ON w3.work_order_id=i.work_order_id
                    JOIN work_order_items it ON it.work_order_id=i.work_order_id
                    WHERE w3.assigned_staff_id=s.staff_id AND it.item_type::text<>'part' AND i.status::text<>'cancelled' AND ${DT("i.date_issued")}),0) AS labour_hours,
                COALESCE((SELECT SUM(i.subtotal - i.discount_amount - i.referral_credit_amount) FROM invoice_data i JOIN work_order_data w4 ON w4.work_order_id=i.work_order_id
                    WHERE w4.assigned_staff_id=s.staff_id AND i.status::text<>'cancelled' AND ${DT("i.date_issued")}),0) AS revenue
            FROM staff_data s LEFT JOIN work_order_data w ON w.assigned_staff_id=s.staff_id
            WHERE ${LOC("s.location_id")} AND (s.is_active OR ${TS("s.left_at")})
            GROUP BY s.staff_id, s.full_name, s.role ORDER BY revenue DESC, jobs_completed DESC LIMIT 15`, p),
        rows(client, `SELECT full_name, role, created_at FROM staff_data WHERE ${LOC()} AND ${TS("created_at")} ORDER BY created_at`, p),
        rows(client, `SELECT full_name, role, left_at FROM staff_data WHERE ${LOC()} AND ${TS("left_at")} ORDER BY left_at`, p),
        rows(client, `SELECT COUNT(*) AS part_types, COALESCE(SUM(stock_quantity),0) AS units,
                COALESCE(SUM(stock_quantity*unit_cost),0) AS stock_value,
                COUNT(*) FILTER (WHERE stock_quantity <= reorder_threshold AND stock_quantity > 0) AS low_stock,
                COUNT(*) FILTER (WHERE stock_quantity <= 0) AS out_of_stock,
                (SELECT COUNT(*) FROM staff_data WHERE ${LOC()} AND is_active) AS active_staff
            FROM inventory_data WHERE ${LOC()}`, p),
        rows(client, `SELECT part_name, sku, stock_quantity, reorder_threshold FROM inventory_data
            WHERE ${LOC()} AND stock_quantity <= reorder_threshold ORDER BY stock_quantity ASC, part_name LIMIT 10`, p),
        rows(client, `SELECT d.part_name, d.sku, d.stock_quantity, d.stock_quantity*d.unit_cost AS value FROM inventory_data d
            WHERE ${LOC("d.location_id")} AND d.stock_quantity > 0 AND NOT EXISTS (
                SELECT 1 FROM work_order_items it JOIN work_order_item_allocations al ON al.item_id=it.item_id
                WHERE it.part_id=d.part_id AND al.created_at >= NOW() - INTERVAL '60 days')
            ORDER BY value DESC LIMIT 5`, p),
        rows(client, `SELECT a.created_at, a.event_type, a.description, u.full_name AS admin_name, COALESCE(u.phone,u.email) AS admin_login
            FROM audit_logs a LEFT JOIN users u ON u.user_id = NULLIF(a.payload_json->>'user_id','')::bigint
            WHERE ${LOC("a.location_id")} AND a.event_type LIKE 'GARAGE_ADMIN_%' AND ${TS("a.created_at")}
            ORDER BY a.created_at DESC LIMIT 20`, p),
        rows(client, `SELECT COUNT(*) FILTER (WHERE ${TS("created_at")}) AS new_referrals,
                COUNT(*) FILTER (WHERE ${TS("confirmed_at")}) AS confirmed
            FROM referrals WHERE ${LOC()} OR location_id IS NULL`, p),
        rows(client, `SELECT COUNT(*) FILTER (WHERE ${TS("created_at")}) AS issued,
                COUNT(*) FILTER (WHERE ${TS("redeemed_at")}) AS redeemed
            FROM referral_reward_ledger WHERE ${LOC()} OR location_id IS NULL`, p),
    ]);
    const extras = {};
    if (unit === "month") {
        const [byWeek, topCustomers] = await Promise.all([
            rows(client, `SELECT date_trunc('week', date_issued)::date AS week_start, SUM(subtotal - discount_amount - referral_credit_amount) AS revenue, COUNT(*) AS invoices
                FROM invoice_data WHERE ${LOC()} AND status::text<>'cancelled' AND ${DT("date_issued")} GROUP BY 1 ORDER BY 1`, p),
            rows(client, `SELECT o.full_name, o.phone_number, COUNT(*) AS invoices, SUM(i.subtotal - i.discount_amount - i.referral_credit_amount) AS spent
                FROM invoice_data i JOIN car_owners o ON o.owner_id=i.owner_id
                WHERE ${LOC("i.location_id")} AND i.status::text<>'cancelled' AND ${DT("i.date_issued")}
                GROUP BY o.owner_id, o.full_name, o.phone_number ORDER BY spent DESC LIMIT 10`, p),
        ]);
        Object.assign(extras, { revenue_by_week: byWeek, top_customers: topCustomers });
    }
    if (unit === "day") {
        extras.next_day_bookings = await rows(client, `SELECT a.start_time, a.end_time, a.service_type, a.bay_id, v.make, v.model, v.license_plate, o.full_name
            FROM appointments a LEFT JOIN vehicles v ON v.vehicle_id=a.vehicle_id LEFT JOIN car_owners o ON o.owner_id=a.owner_id
            WHERE ${LOC("a.location_id")} AND a.appointment_date = $3::date AND a.status IN ('confirmed','in_bay')
            ORDER BY a.start_time LIMIT 20`, p);
    }
    const r0 = (list) => list[0] || {};
    return {
        sales: { top_services: topServices },
        purchases: { top_parts: purchaseParts, suppliers, price_changes: num(r0(priceChanges).changes) },
        expenses: { by_category: expenseCats, largest: expenseList },
        services: { open_by_status: statusNow, open_aging: r0(openAging), avg_turnaround_hours: r0(turnaround).avg_hours === null ? null : num(r0(turnaround).avg_hours) },
        customers: { top_makes: topMakes, served: num(r0(returning).customers_served), returning: num(r0(returning).returning_customers), cars_removed: num(r0(removedCars).removed) },
        bookings: { by_status: bookingStatus, by_source: bookingSource, by_weekday: busyDays, by_hour: busyHours },
        team: { technicians, joined: newStaff, left: leftStaff, active_staff: num(r0(stock).active_staff) },
        inventory: { ...r0(stock), low_stock_items: lowStock, slow_movers: slowMovers },
        admins: { events: adminEvents },
        referrals: { ...r0(referrals), rewards_issued: num(r0(rewards).issued), rewards_redeemed: num(r0(rewards).redeemed) },
        ...extras,
    };
};

// GET /api/reports?period=daily|weekly|monthly&date=YYYY-MM-DD&garage=all|<id>
router.get("/", async (req, res) => {
    const unit = PERIODS[String(req.query.period || "daily")];
    if (!unit) return res.status(400).json({ error: "period must be daily, weekly or monthly." });
    const client = await pool.connect();
    try {
        const scope = await resolveScope(req);
        const tz = scope.garages[0]?.timezone || "UTC";
        const today = parseIso(todayIn(tz));
        const asked = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || "")) ? parseIso(String(req.query.date)) : today;
        const start = periodStart(unit, asked);
        const end = periodEnd(unit, start);
        if (start > today) return res.status(400).json({ error: "That period has not started yet." });
        // A period still running is compared with the same number of days of the one before.
        const ongoing = today < end;
        const curEnd = ongoing ? addDays(today, 1) : end;
        const prevStart = shift(unit, start, -1);
        const elapsedDays = Math.round((curEnd - start) / 86400000);
        const prevEnd = ongoing ? addDays(prevStart, elapsedDays) : start;
        const ids = scope.garages.map((g) => g.location_id);
        const cur = [ids, iso(start), iso(curEnd), tz];
        const prev = [ids, iso(prevStart), iso(prevEnd), tz];

        const currencies = [...new Set(scope.garages.map((g) => g.currency_code || ""))];
        const [current, previous, detail] = await Promise.all([
            coreMetrics(client, cur), coreMetrics(client, prev), details(client, cur, unit),
        ]);
        let trend = null;
        if (unit === "month") {
            trend = [];
            for (let i = 5; i >= 0; i -= 1) {
                const s = addMonths(start, -i);
                const e = i === 0 ? curEnd : addMonths(s, 1);
                const m = await coreMetrics(client, [ids, iso(s), iso(e), tz]);
                trend.push({ month: iso(s).slice(0, 7), revenue: m.revenue, net_profit: m.net_profit, jobs_completed: m.jobs_completed, expenses: m.expenses });
            }
        }
        let comparison = null;
        if (scope.combined && scope.garages.length > 1) {
            comparison = await Promise.all(scope.garages.map(async (g) => ({
                garage_id: g.location_id, name: g.name, currency_code: g.currency_code, currency_symbol: g.currency_symbol,
                ...(await coreMetrics(client, [[g.location_id], iso(start), iso(curEnd), tz])),
                open_jobs: num((await client.query(`SELECT COUNT(*) AS n FROM work_order_data WHERE location_id=$1 AND status::text NOT IN ('completed','cancelled')`, [g.location_id])).rows[0].n),
            })));
        }
        const company = (await client.query(
            "SELECT display_name, legal_name, vat_number, cr_number, logo_path FROM companies WHERE company_id=$1", [scope.companyId]
        )).rows[0] || {};
        const label = unit === "day"
            ? start.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
            : unit === "week"
                ? `Week ${isoWeek(start)} · ${start.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })} – ${addDays(end, -1).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`
                : start.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
        return res.json({
            success: true,
            period: {
                type: req.query.period || "daily", label, start: iso(start), end: iso(addDays(end, -1)), ongoing,
                through: iso(addDays(curEnd, -1)), previous: { start: iso(prevStart), end: iso(addDays(prevEnd, -1)) },
                prev_date: iso(prevStart), next_date: end <= today ? iso(end) : null, timezone: tz,
            },
            scope: {
                combined: scope.combined, garage_id: scope.combined ? "all" : scope.garages[0].location_id,
                garage_name: scope.combined ? "All garages" : scope.garages[0].name,
                garage_phone: scope.combined ? null : scope.garages[0].phone,
                garages: scope.all.map((g) => ({ garage_id: g.location_id, name: g.name })),
                can_choose_garage: req.user.membership_role === "owner",
            },
            company,
            currency: currencies.length === 1
                ? { code: currencies[0], symbol: scope.garages[0].currency_symbol, decimals: scope.garages[0].currency_decimals, mixed: false }
                : { mixed: true, codes: currencies },
            current, previous, details: detail, trend, comparison,
            generated_at: new Date().toISOString(),
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ error: error.message });
        console.error("Report failed:", error);
        return res.status(500).json({ error: "The report could not be prepared." });
    } finally {
        client.release();
    }
});

export default router;
