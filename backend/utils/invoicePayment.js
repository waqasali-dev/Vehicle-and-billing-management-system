// How an invoice was paid. Used wherever an invoice can become "paid", so none
// can be marked paid without saying how.
export const PAYMENT_METHODS = ["cash", "bank", "transfer"];

const fail = (error, field = "payment_method") => ({ error, field, code: "PAYMENT_METHOD_REQUIRED" });

// Body: { payment_method: cash|bank|transfer|split, payment_split: {cash,bank,transfer}, date_paid }
export const readPayment = (body = {}) => {
    const method = String(body.payment_method || "").trim().toLowerCase();
    if (!method) return fail("Choose how the customer paid: cash, bank card or bank transfer.");
    if (method !== "split" && !PAYMENT_METHODS.includes(method)) return fail("The payment method must be cash, bank, transfer or split.");
    let date = null;
    if (body.date_paid) {
        date = String(body.date_paid);
        // "Today" at the garage can be a day ahead of the server.
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return fail("Choose the day it was paid.", "date_paid");
        if (Date.parse(date) > Date.now() + 14 * 3600000) return fail("The payment date cannot be in the future.", "date_paid");
    }
    let split = null;
    if (method === "split") {
        split = {};
        for (const m of PAYMENT_METHODS) {
            const n = Number(body.payment_split?.[m] || 0);
            if (!Number.isFinite(n) || n < 0) return fail("Enter the amount paid each way.", "payment_split");
            split[m] = Math.round(n * 1000) / 1000;
        }
        if (Object.values(split).filter((n) => n > 0).length < 2) return fail("A split payment needs at least two amounts.", "payment_split");
    }
    return { value: { method, split, date } };
};

// Call after the invoice is marked paid, inside the same transaction.
// Returns an error message when split amounts do not add up.
export const savePayment = async (client, invoiceId, { method, split, date }) => {
    const { rows } = await client.query("SELECT total_amount::float AS total FROM invoice_data WHERE invoice_id=$1", [invoiceId]);
    const total = rows[0].total;
    const amount = split || { [method]: total };
    const sum = Object.values(amount).reduce((a, b) => a + b, 0);
    if (Math.abs(sum - total) > 0.0005) return { error: `The amounts add up to ${Number(sum.toFixed(3))}, but the invoice is ${total}.`, field: "payment_split" };
    const saved = await client.query(
        `UPDATE invoice_data SET payment_method=$2, paid_cash=$3, paid_bank=$4, paid_transfer=$5, date_paid=COALESCE($6::date, date_paid, CURRENT_DATE)
         WHERE invoice_id=$1
         RETURNING payment_method, paid_cash, paid_bank, paid_transfer, TO_CHAR(date_paid,'YYYY-MM-DD') AS date_paid`,
        [invoiceId, method, amount.cash || 0, amount.bank || 0, amount.transfer || 0, date]
    );
    return { value: saved.rows[0] };
};

export const clearPayment = (client, invoiceId) =>
    client.query("UPDATE invoice_data SET payment_method=NULL, paid_cash=0, paid_bank=0, paid_transfer=0 WHERE invoice_id=$1", [invoiceId]);
