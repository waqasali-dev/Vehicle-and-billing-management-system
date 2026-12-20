// Fills a company's two empty garages with about three and a half months of
// realistic demo data, ending today: admins, staff, stock, customers, cars,
// work orders, invoices, bookings and expenses.
//
//   node scripts/seed-demo-company.js <portal-slug>          try it, save nothing
//   node scripts/seed-demo-company.js <portal-slug> --save   save it
//
// Everything is written in one transaction, so it is all saved or none of it.
// It refuses to run when the garages already hold customers, jobs, stock or
// staff. Names, phone numbers and emails are invented. The admins' sign-in
// details go to demo-logins-<slug>.txt (not in git), never to the console.
import crypto from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcrypt";
import pool, { isLocalDatabase } from "../db.js";
import { runWithTenant } from "../tenantContext.js";

const slug = process.argv[2];
const save = process.argv.includes("--save");
if (!slug || slug.startsWith("--")) { console.error("Usage: node scripts/seed-demo-company.js <portal-slug> [--save]"); process.exit(1); }

// The same data every time, so a trial run shows what will be saved.
let seed = 20261219;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (list) => list[Math.floor(rnd() * list.length)];
const pad = (n, w = 2) => String(n).padStart(w, "0");

// ---- dates, in the garages' own time zone (Pakistan, UTC+5 all year) --------
const DAY = 86400000, HOUR = 3600000;
const nowMs = Date.now();
const localIso = (ms) => new Date(ms + 5 * HOUR).toISOString();
const todayIso = localIso(nowMs).slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);
const dow = (iso) => new Date(iso).getUTCDay() || 7; // Monday 1 ... Sunday 7
const at = (iso, hour, minute = 0) => Date.parse(`${iso}T${pad(hour)}:${pad(minute)}:00+05:00`);
const past = (ms) => Math.min(ms, nowMs - 5 * 60000); // nothing has happened in the future
const monthsBack = (iso, n) => { const d = new Date(`${iso.slice(0, 7)}-01`); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 10); };
const openAfter = (iso, n) => { let d = iso; while (n > 0) { d = addDays(d, 1); if (dow(d) !== 7) n -= 1; } return d; };
const openBefore = (iso, n) => { let d = iso; while (dow(d) === 7) d = addDays(d, -1); while (n > 0) { d = addDays(d, -1); if (dow(d) !== 7) n -= 1; } return d; };
const START = monthsBack(todayIso, 3);
const openDays = []; // Monday to Saturday
for (let d = START; d <= todayIso; d = addDays(d, 1)) if (dow(d) !== 7) openDays.push(d);
const HOURS = [8, 9, 10, 11, 12, 16, 17, 18, 19]; // the two shifts, one-hour slots

// ---- what the garages sell --------------------------------------------------
// sku, name, category, cost, price, stock level, reorder at, supplier
const PARTS = [
    ["OIL-5W30-4L", "Engine oil 5W-30 (4 L)", "Fluids", 6200, 7800, 70, 12, 1],
    ["OIL-10W40-4L", "Engine oil 10W-40 (4 L)", "Fluids", 5100, 6500, 60, 12, 1],
    ["FLT-OIL-01", "Oil filter", "Filters", 650, 1100, 130, 20, 0],
    ["FLT-AIR-01", "Air filter", "Filters", 1100, 1850, 60, 10, 0],
    ["FLT-CAB-01", "Cabin AC filter", "Filters", 900, 1600, 45, 8, 0],
    ["BRK-PAD-F", "Front brake pads (set)", "Brakes", 4800, 7500, 34, 8, 0],
    ["BRK-PAD-R", "Rear brake pads (set)", "Brakes", 4200, 6600, 22, 6, 0],
    ["BRK-FLD-1L", "Brake fluid DOT 4 (1 L)", "Fluids", 1300, 2100, 40, 8, 1],
    ["PLG-IRD-01", "Iridium spark plug", "Engine", 1900, 2900, 96, 16, 0],
    ["BAT-12V-60", "Battery 12V 60Ah", "Electrical", 17500, 22500, 14, 4, 2],
    ["CLT-GRN-4L", "Coolant (4 L)", "Fluids", 2300, 3500, 36, 8, 1],
    ["GAS-R134-01", "AC gas R134a (can)", "Fluids", 2100, 3400, 48, 10, 1],
    ["SUS-SHK-F", "Front shock absorber", "Suspension", 9500, 13800, 16, 4, 0],
    ["SUS-LNK-01", "Stabiliser link rod", "Suspension", 1700, 2900, 26, 6, 0],
    ["TYR-195-65", "Tyre 195/65 R15", "Tyres", 18500, 23500, 24, 8, 2],
    ["WPR-SET-01", "Wiper blades (pair)", "General Hardware", 1200, 2200, 30, 8, 0],
    ["BLB-LED-H4", "Headlight bulb H4", "Electrical", 1500, 2600, 28, 6, 2],
    ["KIT-CLT-01", "Clutch kit", "Transmission", 21000, 29500, 7, 2, 0],
].map(([sku, name, category, cost, price, level, reorder, supplier]) => ({ sku, name, category, cost, price, level, reorder, supplier }));
const SUPPLIERS = [["Al-Noor Auto Parts", "ANP"], ["City Lubricants", "CL"], ["Kohinoor Tyre & Battery", "KTB"]];

// title, how common, labour [description, hours, rate], parts [sku, quantity], customer's words, extra days in the garage
const JOBS = [
    ["Oil and filter change", 24, [["Oil and filter change", 1, 1500]], [["OIL-5W30-4L", 1], ["FLT-OIL-01", 1]], "Due for an oil change.", 0],
    ["Periodic service", 18, [["Periodic service and inspection", 2.5, 1800]], [["OIL-10W40-4L", 1], ["FLT-OIL-01", 1], ["FLT-AIR-01", 1], ["FLT-CAB-01", 1]], "10,000 km service, please check everything.", 0],
    ["Front brake service", 12, [["Front brake pad replacement", 1.5, 2000], ["Disc cleaning and road test", 1, 1500]], [["BRK-PAD-F", 1], ["BRK-FLD-1L", 1]], "Squeaking noise when braking.", 0],
    ["Rear brake service", 7, [["Rear brake pad replacement", 1.5, 2000]], [["BRK-PAD-R", 1]], "Handbrake feels loose and the rear brakes grind.", 0],
    ["Engine tune-up", 9, [["Engine tune-up and throttle cleaning", 3, 2200]], [["PLG-IRD-01", 4], ["FLT-AIR-01", 1]], "Poor pick-up and high fuel use.", 1],
    ["AC service", 9, [["AC leak test and gas refill", 2, 2500]], [["GAS-R134-01", 2], ["FLT-CAB-01", 1]], "AC is not cooling properly.", 0],
    ["Battery replacement", 6, [["Battery fitting and charging check", 0.5, 2000]], [["BAT-12V-60", 1]], "Car does not start in the morning.", 0],
    ["Suspension repair", 6, [["Front suspension overhaul", 4, 2200], ["Wheel alignment", 1, 2500]], [["SUS-SHK-F", 2], ["SUS-LNK-01", 2]], "Knocking sound from the front on bumps.", 2],
    ["Tyre replacement", 5, [["Tyre fitting, balancing and alignment", 2, 1800]], [["TYR-195-65", 2]], "Front tyres are worn out.", 0],
    ["Cooling system repair", 5, [["Radiator flush and pressure test", 2, 2000]], [["CLT-GRN-4L", 2]], "Temperature goes up in traffic.", 1],
    ["Clutch replacement", 3, [["Clutch replacement", 6, 2200]], [["KIT-CLT-01", 1]], "Clutch is slipping in third gear.", 2],
    ["Electrical check", 5, [["Electrical diagnosis and scan", 1.5, 2500]], [["BLB-LED-H4", 2], ["WPR-SET-01", 1]], "One headlight is out and a warning light is on.", 0],
].map(([title, weight, labour, parts, words, extraDays]) => ({ title, weight, labour, parts, words, extraDays }));
const JOB_BAG = JOBS.flatMap((job) => Array(job.weight).fill(job));

const CARS = [["Toyota", "Corolla", "Sedan"], ["Honda", "Civic", "Sedan"], ["Suzuki", "Alto", "Micro car"], ["Suzuki", "Cultus", "Micro car"], ["Honda", "City", "Sedan"], ["Toyota", "Yaris", "Sedan"],
    ["KIA", "Sportage", "SUV"], ["Hyundai", "Tucson", "SUV"], ["Suzuki", "Wagon R", "Micro car"], ["Toyota", "Hilux", "Pickup truck"], ["Changan", "Alsvin", "Sedan"], ["Haval", "H6", "SUV"]];
const FIRST = ["Ahmed", "Ayesha", "Usman", "Fatima", "Hamza", "Sana", "Bilal", "Maryam", "Zain", "Hira", "Imran", "Nadia", "Faisal", "Rabia", "Tariq", "Amna", "Saad", "Khadija", "Omar", "Iqra", "Adeel", "Mehwish", "Junaid", "Sadia", "Waleed", "Noor", "Kamran", "Zara", "Shahid", "Laiba", "Danish", "Anum", "Asad", "Bushra", "Rizwan", "Maham", "Nabeel", "Saima", "Fahad", "Huma"];
const LAST = ["Khan", "Malik", "Butt", "Sheikh", "Raza", "Iqbal", "Chaudhry", "Qureshi", "Siddiqui", "Mirza", "Javed", "Aslam", "Hussain", "Bhatti", "Akram", "Rehman", "Dar", "Nawaz", "Abbasi", "Yousaf"];
const AREAS = ["Model Town", "Gulberg III", "Johar Town", "DHA Phase 5", "Wapda Town", "Garden Town", "Iqbal Town", "Cantt"];

const GARAGES = [
    { admin: "Salman Ahmed", jobs: 104, customers: 28, rent: 40000, wages: 62000, power: 9500,
        staff: [["Naveed Akhtar", "Service Advisor", 650], ["Ghulam Mustafa", "Senior Technician", 800], ["Arslan Ali", "Technician", 550], ["Waqar Younis", "Auto Electrician", 700]] },
    { admin: "Hassan Raza", jobs: 80, customers: 20, rent: 25000, wages: 44000, power: 7000,
        staff: [["Shabbir Hussain", "Service Advisor", 600], ["Irfan Haider", "Senior Technician", 750], ["Moeen Tariq", "Technician", 520]] },
];
// Cars in the garage right now: status, and how many opening days ago they arrived.
const OPEN_JOBS = [["ready", 3], ["quality_check", 2], ["in_progress", 2], ["in_progress", 1], ["approved", 1], ["diagnosed", 1], ["received", 0], ["ready", 2], ["in_progress", 1], ["received", 0]];
const FUTURE = [1, 1, 2, 3, 4, 6]; // confirmed bookings, in opening days from now
const STEPS = ["diagnosed", "approved", "in_progress", "quality_check", "ready", "completed"];

async function fill(client, company, locations) {
    const q = (text, values) => client.query(text, values);
    const C = company.company_id;
    // Many rows in one statement. `types` names the columns and their types.
    const insert = async (table, rows, types) => {
        const cols = types.trim().split(/\s*,\s*/).map((c) => c.split(/\s+/));
        const names = cols.map(([name]) => name);
        for (let i = 0; i < rows.length; i += 400) {
            const slice = rows.slice(i, i + 400).map((row) => Object.fromEntries(cols.map(([name, type]) => {
                const value = row[name];
                return [name, type === "timestamptz" && typeof value === "number" ? new Date(value).toISOString() : value ?? null];
            })));
            await q(`INSERT INTO ${table}(company_id,${names.join(",")}) SELECT $1,${names.map((n) => `x.${n}`).join(",")}
                     FROM jsonb_to_recordset($2::jsonb) AS x(${cols.map((c) => c.join(" ")).join(",")})`, [C, JSON.stringify(slice)]);
        }
    };
    const number = async (rows, expression) => {
        const list = (await q(`SELECT ${expression} AS id FROM generate_series(1,$1)`, [rows.length])).rows;
        rows.forEach((row, i) => { row.id = list[i].id; });
    };
    const serial = (rows, table, column) => number(rows, `nextval(pg_get_serial_sequence('${table}','${column}'))`);

    const out = { owners: [], cars: [], staff: [], parts: [], batches: [], prices: [], orders: [], items: [], allocations: [], invoices: [], appointments: [], tasks: [], audits: [], expenses: [] };
    const audit = (location_id, when, event_type, description, payload_json, order = null, staff = null) =>
        out.audits.push({ location_id, created_at: when, event_type, description, payload_json, order, staff });
    const usedNames = new Set();
    const logins = [];
    let phone = 1000;

    for (const [g, plan] of GARAGES.entries()) {
        const L = locations[g].location_id;
        const settings = (await q("SELECT tax_percentage,currency_code,currency_symbol,currency_decimals FROM workshop_settings WHERE company_id=$1 AND location_id=$2", [C, L])).rows[0];
        const bays = (await q("SELECT bay_id,bay_name FROM workshop_bays WHERE company_id=$1 AND location_id=$2 AND is_active ORDER BY bay_id", [C, L])).rows;
        if (!settings || !bays.length) throw new Error(`Garage ${L} has no settings or bays.`);

        // ---- admin ----
        const login = { garage: locations[g].location_name, name: plan.admin, email: `admin${g + 1}@${slug}.example`, phone: `+92300000${pad(101 + g, 4)}`,
            password: `${["Garage", "Engine"][g]}-${crypto.randomBytes(4).toString("hex")}` };
        if ((await q("SELECT 1 FROM users WHERE phone=$1 OR LOWER(email)=$2", [login.phone, login.email])).rowCount) throw new Error("A demo admin login already exists.");
        const user = (await q("INSERT INTO users(email,phone,full_name,password,role,is_active,email_verified_at) VALUES($1,$2,$3,$4,'admin',TRUE,CURRENT_TIMESTAMP) RETURNING user_id",
            [login.email, login.phone, login.name, await bcrypt.hash(login.password, 12)])).rows[0];
        await q("INSERT INTO company_memberships(company_id,location_id,user_id,role,is_default) VALUES($1,$2,$3,'company_admin',TRUE)", [C, L, user.user_id]);
        logins.push(login);
        audit(L, nowMs, "GARAGE_ADMIN_ADDED", "Demo setup added a garage administrator", { user_id: user.user_id });

        // ---- staff (profiles; the admin can give any of them a login) ----
        const staff = plan.staff.map(([full_name, role, hourly_rate], i) => ({ location_id: L, full_name, role, hourly_rate, email: null,
            phone_number: `+92300000${pad(200 + g * 20 + i, 4)}`, residential_address: `${pick(AREAS)}, Lahore`, is_active: true, created_at: at(START, 8, i) }));
        out.staff.push(...staff);
        const advisor = staff[0], technicians = staff.slice(1);

        // ---- stock: an opening delivery, then top-ups. First in, first out. ----
        const stock = new Map();
        const deliver = (part, when, quantity, cost, price) => {
            const restock = part.batches.length > 0;
            const [supplier_name, code] = SUPPLIERS[part.supplier];
            const batch = { part, location_id: L, batch_number: `${restock ? "PO" : "OPEN"}-${part.sku}-${localIso(when).slice(2, 10).replace(/-/g, "")}`, quantity_received: quantity, quantity_remaining: quantity,
                unit_cost: cost, selling_price: price, received_date: when, created_at: when, notes: restock ? `Restocked ${quantity} units` : "Opening stock", supplier_name, supplier_invoice: `${code}-${int(1000, 9999)}` };
            part.batches.push(batch); out.batches.push(batch);
            out.prices.push({ part, batch, location_id: L, change_type: restock ? "RESTOCK" : "INITIAL", old_unit_cost: part.cost, new_unit_cost: cost, old_selling_price: part.price, new_selling_price: price, quantity_changed: quantity, notes: batch.notes, recorded_at: when });
            audit(L, when, "PART_ALLOCATED", restock ? `Restocked ${quantity} units of '${part.name}' (${part.sku})` : `New part '${part.name}' (${part.sku}) added to inventory. Stock: ${quantity}`, { sku: part.sku, quantity });
            part.cost = cost; part.price = price;
        };
        PARTS.forEach((base, i) => {
            const part = { ...base, location_id: L, created_at: at(START, 8, i), batches: [] };
            stock.set(part.sku, part); out.parts.push(part);
            deliver(part, part.created_at, Math.max(2, Math.round(part.level * (g ? 0.36 : 0.45))), part.cost, part.price);
        });
        const use = (sku, quantity, when, recent) => {
            const part = stock.get(sku);
            const left = part.batches.reduce((n, b) => n + b.quantity_remaining, 0);
            // Orders for the last week are still on their way, so a few parts show as low.
            if (left < quantity || (!recent && left - quantity <= part.reorder)) {
                const cost = Math.round((part.cost * (1 + int(0, 5) / 100)) / 10) * 10;
                const price = Math.round((part.price * (cost / part.cost)) / 50) * 50;
                deliver(part, when - HOUR, Math.max(quantity * 2, Math.round(part.level * 0.4)), cost, price);
            }
            const price = part.batches.find((b) => b.quantity_remaining > 0).selling_price;
            const taken = [];
            for (const batch of part.batches) {
                const n = Math.min(quantity, batch.quantity_remaining);
                if (n > 0) { batch.quantity_remaining -= n; quantity -= n; taken.push({ batch, quantity: n }); }
            }
            return { part, price, taken };
        };

        // ---- customers and cars ----
        const cars = [];
        for (let i = 0; i < plan.customers; i += 1) {
            let full_name;
            do { full_name = `${pick(FIRST)} ${pick(LAST)}`; } while (usedNames.has(full_name));
            usedNames.add(full_name);
            phone += 1;
            const owner = { location_id: L, full_name, phone_number: `+92300000${pad(phone, 4)}`, email_address: rnd() < 0.6 ? `${full_name.toLowerCase().replace(" ", ".")}@example.com` : null,
                billing_address: `House ${int(1, 240)}, ${pick(AREAS)}, Lahore`, is_vip: i % 8 === 0 };
            out.owners.push(owner);
            for (let n = rnd() < 0.2 ? 2 : 1; n > 0; n -= 1) {
                const [make, model, vehicle_type] = pick(CARS);
                const year = int(2012, 2025);
                const car = { owner, location_id: L, make, model, vehicle_type, year, license_plate: `${pick(["LEA", "LEB", "LEC", "LED", "ABC", "AFR"])}-${pad(year % 100)}-${int(1000, 9999)}`,
                    vin: `DEMA${Array.from({ length: 7 }, () => pick([..."ABCDEFGHJKLMNPRSTUVWXYZ0123456789"])).join("")}${pad(out.cars.length + 1, 6)}` };
                cars.push(car); out.cars.push(car);
            }
        }
        // Customers belong to the company, so a few from the first garage also visit the second.
        const visitors = g ? out.cars.filter((car) => car.location_id !== L).slice(0, 5) : [];
        const queue = [...cars];
        const inGarage = new Set();
        const slots = new Set(); // bay + date + hour already booked
        const findSlot = (date, hours) => {
            const first = int(0, hours.length - 1);
            const turn = int(0, bays.length - 1);
            for (let i = 0; i < hours.length; i += 1) for (let b = 0; b < bays.length; b += 1) {
                const bay = bays[(turn + b) % bays.length];
                const hour = hours[(first + i) % hours.length];
                const key = `${bay.bay_id}|${date}|${hour}`;
                if (!slots.has(key)) { slots.add(key); return { bay, hour }; }
            }
            return null;
        };

        const addJob = (job, arrival, status, index) => {
            // New customers keep arriving through the period, and earlier ones come back.
            let car, tries = 0;
            do {
                car = queue.length && (queue.length === cars.length || rnd() < cars.length / plan.jobs) ? queue.shift() : visitors.length && rnd() < 0.15 ? pick(visitors) : pick(cars.filter((c) => c.created_at));
                tries += 1;
            } while (inGarage.has(car) && tries < 200);
            if (status !== "completed" && status !== "cancelled") inGarage.add(car);
            const future = status === "scheduled";
            const hours = arrival === todayIso ? (status === "completed" ? [8, 9] : [16, 17, 18]) : HOURS;
            // About half the jobs were booked ahead; this week's all were, so the calendar is full.
            const slot = arrival > addDays(todayIso, -7) || rnd() < 0.5 ? findSlot(arrival, hours) : null;
            const place = slot || { bay: pick(bays), hour: pick(hours) };
            const made = past(future ? at(addDays(todayIso, -(index % 3)), int(9, 12), int(0, 59)) : at(arrival, place.hour, int(0, 20)));
            const technician = technicians[index % technicians.length];
            const order = { car, status, location_id: L, bay_assigned: place.bay.bay_id, created_at: made, updated_at: made, initial_observations: job.words, staff: status === "received" ? null : technician, advisor,
                booked_by: slot && rnd() < 0.5 ? "customer" : "admin", total_cost: 0, scheduled_start: slot ? at(arrival, place.hour) : null, scheduled_end: slot ? at(arrival, place.hour + 1) : null };
            out.orders.push(order);
            for (const who of [car, car.owner]) if (!who.created_at || made < who.created_at) who.created_at = made;
            audit(L, made, "WORK_ORDER_CREATED", (id) => `Work order ${id} opened for ${car.make} ${car.model} (${car.license_plate})`, { vin: car.vin, initial_status: "received" }, order);
            const estimate = job.labour.reduce((sum, [, h, rate]) => sum + h * rate, 0) + job.parts.reduce((sum, [sku, n]) => sum + n * stock.get(sku).price, 0);
            // No amount until work has started: the app shows an estimate as the job's amount.
            order.estimated_cost = STEPS.indexOf(status) >= STEPS.indexOf("in_progress") ? Math.round(estimate / 500) * 500 : 0;

            // How far the job has got, and when each step happened.
            const doneDay = openAfter(arrival, job.extraDays + (rnd() < 0.35 ? 1 : 0));
            const reached = STEPS.indexOf(status) + 1; // 0 when it has not been started
            let when = made, previous = "received";
            const move = (next, notes, who) => {
                audit(L, when, "STATUS_CHANGE", ((from) => (id) => `Work Order ${id} transitioned from '${from.toUpperCase()}' to '${next.toUpperCase()}'`)(previous), { previous_status: previous, new_status: next, notes }, order, who);
                previous = next;
            };
            for (const step of STEPS.slice(0, reached)) {
                when = past(step === "completed" && doneDay !== arrival ? at(doneDay, pick([16, 17, 18, 19]), int(0, 59)) : when + int(18, 40) * 60000);
                move(step, null, technician);
            }
            if (status === "cancelled") { when = past(made + 1.5 * HOUR); move("cancelled", "Customer postponed the work", advisor); }
            order.updated_at = when;

            if (reached >= STEPS.indexOf("in_progress") + 1) {
                const items = job.labour.map(([description, quantity_or_hours, unit_price]) => ({ order, location_id: L, item_type: "labor", description, quantity_or_hours, unit_price }));
                for (const [sku, n] of job.parts) {
                    const used = use(sku, n, made, arrival > addDays(todayIso, -8));
                    const item = { order, location_id: L, item_type: "part", part: used.part, description: used.part.name, quantity_or_hours: n, unit_price: used.price };
                    items.push(item);
                    for (const { batch, quantity } of used.taken) out.allocations.push({ item, batch, location_id: L, quantity, unit_cost: batch.unit_cost, unit_price: batch.selling_price, created_at: made });
                }
                out.items.push(...items);
                order.total_cost = items.reduce((sum, i) => sum + i.quantity_or_hours * i.unit_price, 0);
            }
            if (status === "completed" || status === "ready") {
                const issued = localIso(when).slice(0, 10);
                const age = Math.round((Date.parse(todayIso) - Date.parse(issued)) / DAY);
                // Most customers pay on collection; a few still owe.
                const state = status === "ready" ? "pending" : age > 14 ? (index % 23 === 7 ? "overdue" : "paid") : index % 9 === 4 ? "pending" : "paid";
                const paid = index % 6 === 5 ? addDays(issued, int(1, 6)) : issued;
                // About half pay by card, a third in cash, the rest by transfer.
                const way = state === "paid" ? ["bank", "cash", "bank", "transfer", "cash", "bank"][index % 6] : null;
                const tax_amount = Math.round(order.total_cost * Number(settings.tax_percentage)) / 100;
                out.invoices.push({ order, owner: car.owner, location_id: L, subtotal: order.total_cost, tax_percentage: settings.tax_percentage, tax_amount, status: state, date_issued: issued, date_due: addDays(issued, 14), issued_at: when,
                    date_paid: state === "paid" ? (paid > todayIso ? todayIso : paid) : null, currency_code_snapshot: settings.currency_code, currency_symbol_snapshot: settings.currency_symbol, currency_decimals_snapshot: settings.currency_decimals,
                    payment_method: way, ...Object.fromEntries(["cash", "bank", "transfer"].map((m) => [`paid_${m}`, way === m ? order.total_cost + tax_amount : 0])) });
                audit(L, when, "INVOICE_GENERATED", `Tax invoice generated for total ${settings.currency_symbol}${(order.total_cost + tax_amount).toFixed(2)}.`, { subtotal: order.total_cost, tax_amount }, order);
            }
            if (slot) {
                const state = future || status === "received" ? "confirmed" : status === "cancelled" ? "cancelled" : status === "completed" || status === "ready" ? "completed" : "in_bay";
                const start_time = `${pad(place.hour)}:00`, end_time = `${pad(place.hour + 1)}:00`;
                const created_at = future ? made : past(at(addDays(arrival, -int(1, 4)), int(9, 19), int(0, 59)));
                const shared = { order, car, location_id: L, start_time, end_time, created_at, updated_at: order.updated_at };
                out.appointments.push({ ...shared, bay_id: place.bay.bay_id, appointment_date: arrival, service_type: job.title, customer_notes: job.words, status: state, booked_by: order.booked_by });
                out.tasks.push({ ...shared, staff: technician, title: job.title, task_description: job.words, priority: index % 7 === 0 ? "high" : "standard", status: { confirmed: "scheduled", in_bay: "in_progress" }[state] || state, bay_assigned: place.bay.bay_id, scheduled_date: arrival });
                audit(L, created_at, order.booked_by === "customer" ? "CUSTOMER_BOOKING" : "APPOINTMENT_SCHEDULED", `${car.make} ${car.model} (${car.license_plate}) booked into ${place.bay.bay_name} on ${arrival} from ${start_time} to ${end_time}.`, { bay_id: place.bay.bay_id, appointment_date: arrival, start_time, end_time }, order);
            }
        };

        // Finished work, a little busier towards today.
        const finished = openDays.filter((d) => d < openBefore(todayIso, 2));
        Array.from({ length: plan.jobs }, () => finished[Math.floor(rnd() ** 0.8 * finished.length)]).sort()
            .forEach((day, i) => addJob(pick(JOB_BAG), day, i % 29 === 17 ? "cancelled" : "completed", i));
        // Collected yesterday and today, then what is in the garage now and what is booked.
        [[0, 1], [1, 1], [2, 0], [6, 0]].forEach(([job, back], i) => addJob({ ...JOBS[job], extraDays: 0 }, openBefore(todayIso, back), "completed", 200 + i));
        OPEN_JOBS.slice(0, g ? 7 : 10).forEach(([status, back], i) => addJob(JOBS[(i * 5 + g + 2) % JOBS.length], openBefore(todayIso, back), status, 300 + i));
        FUTURE.slice(0, g ? 4 : 6).forEach((ahead, i) => addJob(JOBS[(i * 3 + g) % JOBS.length], openAfter(todayIso, ahead), "scheduled", 400 + i));

        // Anyone who has not had a job yet signed up this week.
        for (const car of queue) for (const who of [car, car.owner]) who.created_at ??= past(at(openBefore(todayIso, int(0, 4)), int(8, 12), int(0, 59)));

        // ---- running costs ----
        for (let m = START; m <= todayIso; m = monthsBack(m, -1)) {
            const spend = (day, category, amount, payment_method, vendor, description) => {
                const expense_date = `${m.slice(0, 7)}-${pad(day)}`;
                if (expense_date <= todayIso) out.expenses.push({ location_id: L, expense_date, category, amount, payment_method, vendor, description, created_by: user.user_id, created_at: past(at(expense_date, 18)) });
            };
            spend(1, "Rent", plan.rent, "Bank transfer", "Property owner", "Monthly rent");
            spend(5, "Salaries and wages", plan.wages, "Bank transfer", null, "Salaries for last month");
            spend(10, "Utilities", plan.power + int(-15, 25) * 100, "Cash", "Electricity company", "Electricity bill");
            spend(12, "Utilities", 3500, "Card", "Internet provider", "Internet and phone");
            spend(int(13, 16), "Workshop supplies", int(40, 75) * 100, "Cash", "Hardware store", "Cleaning cloths, gloves and grease");
            spend(int(17, 18), "Transport and fuel", int(35, 60) * 100, "Cash", null, "Parts pick-up and fuel");
            if (Number(m.slice(5, 7)) % 2 === 0) spend(int(20, 25), "Tools and equipment", int(90, 160) * 100, "Cash", "Tool market", "Torque wrench and sockets");
        }
    }

    // ---- write it all, in date order so the numbers run in sequence ---------
    for (const [list, key] of [["owners", "created_at"], ["cars", "created_at"], ["orders", "created_at"], ["batches", "received_date"], ["prices", "recorded_at"], ["invoices", "issued_at"],
        ["appointments", "created_at"], ["tasks", "created_at"], ["audits", "created_at"], ["expenses", "created_at"]]) out[list].sort((a, b) => a[key] - b[key]);
    await number(out.owners, "generate_owner_id()");
    await number(out.cars, "generate_vehicle_id()");
    await number(out.orders, "generate_work_order_id()");
    await serial(out.staff, "staff_data", "staff_id");
    await serial(out.parts, "inventory_data", "part_id");
    await serial(out.batches, "inventory_batches", "batch_id");
    await serial(out.items, "work_order_items", "item_id");

    await insert("car_owners", out.owners.map((o) => ({ ...o, owner_id: o.id })),
        "owner_id text, location_id bigint, full_name text, phone_number text, email_address text, billing_address text, is_vip boolean, created_at timestamptz");
    await insert("vehicles", out.cars.map((c) => ({ ...c, vehicle_id: c.id, owner_id: c.owner.id })),
        "vehicle_id text, owner_id text, location_id bigint, vin text, make text, model text, year int, license_plate text, vehicle_type text, created_at timestamptz");
    await insert("staff_data", out.staff.map((s) => ({ ...s, staff_id: s.id })),
        "staff_id int, location_id bigint, full_name text, role text, email text, phone_number text, residential_address text, hourly_rate numeric, is_active boolean, created_at timestamptz");
    await insert("inventory_data", out.parts.map((p) => ({ ...p, part_id: p.id, part_name: p.name, stock_quantity: p.batches.reduce((n, b) => n + b.quantity_remaining, 0), reorder_threshold: p.reorder, unit_cost: p.cost, selling_price: p.price, updated_at: p.batches.at(-1).received_date })),
        "part_id int, location_id bigint, sku text, part_name text, category text, stock_quantity int, reorder_threshold int, unit_cost numeric, selling_price numeric, created_at timestamptz, updated_at timestamptz");
    await insert("inventory_batches", out.batches.map((b) => ({ ...b, batch_id: b.id, part_id: b.part.id })),
        "batch_id int, part_id int, location_id bigint, batch_number text, quantity_received int, quantity_remaining int, unit_cost numeric, selling_price numeric, received_date timestamptz, created_at timestamptz, notes text, supplier_name text, supplier_invoice text");
    await insert("inventory_price_history", out.prices.map((p) => ({ ...p, part_id: p.part.id, batch_id: p.batch.id })),
        "part_id int, batch_id int, location_id bigint, change_type text, old_unit_cost numeric, new_unit_cost numeric, old_selling_price numeric, new_selling_price numeric, quantity_changed int, notes text, recorded_at timestamptz");
    await insert("work_order_data", out.orders.map((o) => ({ ...o, work_order_id: o.id, vehicle_id: o.car.id, assigned_staff_id: o.staff?.id, service_advisor_id: o.advisor.id })),
        "work_order_id text, location_id bigint, vehicle_id text, assigned_staff_id int, service_advisor_id int, status work_order_status, bay_assigned text, scheduled_start timestamptz, scheduled_end timestamptz, initial_observations text, estimated_cost numeric, total_cost numeric, booked_by text, created_at timestamptz, updated_at timestamptz");
    await insert("work_order_items", out.items.map((i) => ({ ...i, item_id: i.id, work_order_id: i.order.id, part_id: i.part?.id })),
        "item_id int, work_order_id text, location_id bigint, item_type item_type_enum, part_id int, description text, quantity_or_hours numeric, unit_price numeric");
    await insert("work_order_item_allocations", out.allocations.map((a) => ({ ...a, item_id: a.item.id, batch_id: a.batch.id })),
        "item_id int, batch_id int, location_id bigint, quantity int, unit_cost numeric, unit_price numeric, created_at timestamptz");
    // The totals trigger stamps each job as changed just now; put its own time back.
    await q(`UPDATE work_order_data w SET updated_at=x.updated_at FROM jsonb_to_recordset($1::jsonb) AS x(work_order_id text, updated_at timestamptz) WHERE w.work_order_id=x.work_order_id`,
        [JSON.stringify(out.orders.map((o) => ({ work_order_id: o.id, updated_at: new Date(o.updated_at).toISOString() })))]);
    await insert("invoice_data", out.invoices.map((i) => ({ ...i, work_order_id: i.order.id, owner_id: i.owner.id })),
        "work_order_id text, owner_id text, location_id bigint, subtotal numeric, tax_percentage numeric, tax_amount numeric, status invoice_status, date_issued date, date_due date, date_paid date, currency_code_snapshot text, currency_symbol_snapshot text, currency_decimals_snapshot int, payment_method text, paid_cash numeric, paid_bank numeric, paid_transfer numeric");
    await insert("appointments", out.appointments.map((a) => ({ ...a, work_order_id: a.order.id, vehicle_id: a.car.id, owner_id: a.car.owner.id })),
        "owner_id text, vehicle_id text, bay_id text, work_order_id text, location_id bigint, appointment_date date, start_time time, end_time time, service_type text, customer_notes text, status text, booked_by text, created_at timestamptz, updated_at timestamptz");
    await insert("scheduled_tasks", out.tasks.map((t) => ({ ...t, work_order_id: t.order.id, vehicle_id: t.car.id, assigned_staff_id: t.staff.id, task_title: `WO ${t.order.id} - ${t.car.make} ${t.car.model} (${t.title})` })),
        "work_order_id text, vehicle_id text, assigned_staff_id int, location_id bigint, task_title text, task_description text, priority task_priority_enum, status task_status_enum, bay_assigned text, scheduled_date date, start_time time, end_time time, created_at timestamptz, updated_at timestamptz");
    await insert("expenses", out.expenses, "location_id bigint, expense_date date, category text, description text, amount numeric, payment_method text, vendor text, created_by bigint, created_at timestamptz");
    await insert("audit_logs", out.audits.map((a) => ({ ...a, work_order_id: a.order?.id, staff_id: a.staff?.id, description: typeof a.description === "function" ? a.description(a.order.id) : a.description })),
        "work_order_id text, staff_id int, location_id bigint, event_type text, description text, payload_json jsonb, created_at timestamptz");

    // ---- it must add up before it is kept -----------------------------------
    const checks = (await q(`SELECT
        (SELECT COUNT(*) FROM work_order_data w WHERE company_id=$1 AND total_cost<>COALESCE((SELECT SUM(total_price) FROM work_order_items i WHERE i.work_order_id=w.work_order_id),0))::int AS job_totals,
        (SELECT COUNT(*) FROM invoice_data v JOIN work_order_data w USING(work_order_id) WHERE v.company_id=$1 AND v.subtotal<>w.total_cost)::int AS invoices,
        (SELECT COUNT(*) FROM inventory_data d WHERE company_id=$1 AND stock_quantity<>(SELECT SUM(quantity_remaining) FROM inventory_batches b WHERE b.part_id=d.part_id))::int AS stock,
        (SELECT COUNT(*) FROM inventory_batches b WHERE company_id=$1 AND quantity_received-quantity_remaining<>COALESCE((SELECT SUM(quantity) FROM work_order_item_allocations a WHERE a.batch_id=b.batch_id),0))::int AS parts_used,
        (SELECT COUNT(*) FROM work_order_data WHERE company_id=$1 AND (created_at>NOW() OR updated_at<created_at))::int AS times,
        (SELECT COUNT(*) FROM appointments a JOIN appointments b ON a.appointment_id<b.appointment_id AND a.location_id=b.location_id AND a.bay_id=b.bay_id AND a.appointment_date=b.appointment_date
            AND a.start_time<b.end_time AND b.start_time<a.end_time WHERE a.company_id=$1)::int AS double_bookings`, [C])).rows[0];
    if (Object.values(checks).some(Number)) throw new Error(`The data does not add up: ${JSON.stringify(checks)}`);
    const count = (table, where = "") => `(SELECT COUNT(*) FROM ${table} t WHERE t.location_id=l.location_id ${where})::int`;
    console.table((await q(`SELECT l.location_name AS garage, ${count("car_owners")} AS customers, ${count("vehicles")} AS cars, ${count("staff_data")} AS staff, ${count("inventory_data")} AS parts,
        ${count("inventory_data", "AND stock_quantity<=reorder_threshold")} AS low_stock, ${count("work_order_data")} AS jobs, ${count("work_order_data", "AND status NOT IN ('completed','cancelled')")} AS open_jobs,
        ${count("invoice_data")} AS invoices, ${count("invoice_data", "AND status='pending'")} AS unpaid, ${count("invoice_data", "AND status='overdue'")} AS overdue, ${count("appointments")} AS bookings, ${count("expenses")} AS expenses
        FROM workshop_locations l WHERE l.company_id=$1 AND l.status='active' ORDER BY l.location_id`, [C])).rows);
    console.table((await q(`SELECT l.location_name AS garage, m.month, SUM(m.revenue)::int AS revenue, SUM(m.parts)::int AS parts_cost, SUM(m.spent)::int AS expenses, SUM(m.revenue-m.parts-m.spent)::int AS profit FROM workshop_locations l JOIN (
        SELECT location_id,to_char(date_issued,'YYYY-MM') AS month,subtotal AS revenue,0 AS parts,0 AS spent FROM invoice_data
        UNION ALL SELECT i.location_id,to_char(i.date_issued,'YYYY-MM'),0,a.quantity*a.unit_cost,0 FROM invoice_data i JOIN work_order_items t ON t.work_order_id=i.work_order_id JOIN work_order_item_allocations a ON a.item_id=t.item_id
        UNION ALL SELECT location_id,to_char(expense_date,'YYYY-MM'),0,0,amount FROM expenses) m ON m.location_id=l.location_id WHERE l.company_id=$1 GROUP BY 1,2 ORDER BY 1,2`, [C])).rows);
    return logins;
}

try {
    const company = (await pool.query("SELECT company_id,display_name,owner_user_id FROM companies WHERE portal_slug=$1 AND status='active'", [slug])).rows[0];
    if (!company) throw new Error(`No active company uses the portal address "${slug}".`);
    const locations = (await pool.query("SELECT location_id,location_name,timezone FROM workshop_locations WHERE company_id=$1 AND status='active' ORDER BY location_id", [company.company_id])).rows;
    if (locations.length !== GARAGES.length) throw new Error(`Expected ${GARAGES.length} garages, found ${locations.length}.`);
    if (locations.some((l) => l.timezone !== "Asia/Karachi")) throw new Error("These garages are not on Pakistan time.");
    console.log(`${company.display_name}: ${locations.map((l) => `#${l.location_id} ${l.location_name}`).join(", ")} (${isLocalDatabase ? "local" : "hosted"} database)`);
    await runWithTenant({ companyId: company.company_id, locationId: null, locationScope: "company", userId: company.owner_user_id }, async () => {
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            await client.query("SELECT 1 FROM workshop_locations WHERE company_id=$1 FOR UPDATE", [company.company_id]);
            const existing = (await client.query(`SELECT (SELECT COUNT(*) FROM car_owners WHERE company_id=$1)+(SELECT COUNT(*) FROM work_order_data WHERE company_id=$1)
                +(SELECT COUNT(*) FROM inventory_data WHERE company_id=$1)+(SELECT COUNT(*) FROM staff_data WHERE company_id=$1) AS n`, [company.company_id])).rows[0].n;
            if (Number(existing)) throw new Error("These garages already hold data. Nothing was changed.");
            const logins = await fill(client, company, locations);
            if (!save) { await client.query("ROLLBACK"); console.log("Trial run: nothing was saved. Add --save to keep it."); return; }
            const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", `demo-logins-${slug}${isLocalDatabase ? "-local" : ""}.txt`);
            await writeFile(file, `Demo garage admins for ${company.display_name}\n\n${logins.map((l) => `${l.garage}\n  Name:      ${l.name}\n  Email:     ${l.email}\n  Phone:     ${l.phone}\n  Password:  ${l.password}\n`).join("\n")}`);
            await client.query("COMMIT");
            console.log(`Saved. Admin sign-in details are in ${path.basename(file)}`);
        } catch (error) {
            await client.query("ROLLBACK").catch(() => {});
            throw error;
        } finally {
            client.release();
        }
    });
} catch (error) {
    console.error(`❌ ${error.message}`);
    process.exitCode = 1;
} finally {
    await pool.end();
}
