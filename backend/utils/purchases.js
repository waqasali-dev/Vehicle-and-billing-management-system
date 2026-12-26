// Money paid to suppliers. Buying stock, or a part for one job, can also write
// the matching entry in the expenses log, so the cash box stays right without
// typing the purchase twice.
export const SUPPLIER_PAYMENTS = ["Cash", "Bank transfer", "Card", "Cheque"];

const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) || null : null);

// A typed day, as YYYY-MM-DD, or null when left empty. "Today" at the garage can
// be a day ahead of the server.
export const readDay = (value, message = "Choose a valid date.") => {
    if (value === undefined || value === null || value === "") return { value: null };
    const day = String(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) return { error: message };
    if (Date.parse(day) > Date.now() + 14 * 3600000) return { error: "The date cannot be in the future." };
    return { value: day };
};

export const readPaidWith = (value) => {
    if (!value) return { value: null };
    const found = SUPPLIER_PAYMENTS.find((m) => m.toLowerCase() === String(value).toLowerCase());
    return found ? { value: found } : { error: "Choose how the supplier was paid." };
};

// A cost the admin typed: empty means "not known", which is not the same as 0.
export const readCost = (value) => {
    if (value === undefined) return { skip: true };
    if (value === null || value === "") return { value: null };
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 && n < 1e10 ? { value: Math.round(n * 1000) / 1000 } : { error: "The cost must be zero or more." };
};

export const recordPurchase = async (client, user, { amount, paidWith, day, vendor, reference, description, source }) => {
    if (!paidWith || !(amount > 0)) return;
    await client.query(
        `INSERT INTO expenses(company_id, location_id, expense_date, category, description, amount, payment_method, vendor, created_by, entry_type, reference, source)
         VALUES($1, $2, COALESCE($3::date, (CURRENT_TIMESTAMP AT TIME ZONE COALESCE((SELECT timezone FROM workshop_locations WHERE location_id=$2),'UTC'))::date),
                'Parts for stock', $4, $5, $6, $7, $8, 'stock', $9, $10)`,
        [user.company_id, user.location_id, day, text(description, 300), Math.round(amount * 1000) / 1000, paidWith, text(vendor, 150), user.user_id, text(reference, 60), source]
    );
};

// Noon at the garage on the chosen day, so it falls on that day in every report.
export const RECEIVED_AT = (day, location) =>
    `COALESCE((${day}::date + TIME '12:00') AT TIME ZONE COALESCE((SELECT timezone FROM workshop_locations WHERE location_id=${location}),'UTC'), CURRENT_TIMESTAMP)`;
