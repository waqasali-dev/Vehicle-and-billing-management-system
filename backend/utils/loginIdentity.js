import { parsePhoneNumberFromString } from "libphonenumber-js";
import pool from "../db.js";

const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
const DEFAULT_COUNTRY = (process.env.DEFAULT_PHONE_COUNTRY || "PK").toUpperCase();

// Turn what a person typed into an international number (+923001234567), using
// the garage's country for local formats like 0300 1234567. Returns null if it
// is not a phone number.
export const normalizePhone = (raw, countryCode) => {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 32 || !/^[+0-9()\s.-]+$/.test(trimmed)) return null;
    const country = /^[A-Za-z]{2}$/.test(countryCode || "") ? countryCode.toUpperCase() : DEFAULT_COUNTRY;
    const parsed = parsePhoneNumberFromString(trimmed.replace(/^00/, "+"), country);
    if (!parsed || !parsed.isPossible()) return null;
    return parsed.number;
};

export const normalizeEmail = (raw) => {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim().toLowerCase();
    return EMAIL_PATTERN.test(trimmed) ? trimmed : null;
};

// A sign-in identifier is an email if it contains "@", otherwise a phone number.
// Returns { type: 'email' | 'phone', value } or { error }.
export const parseLoginIdentifier = (raw, countryCode) => {
    if (typeof raw !== "string" || !raw.trim()) return { error: "Enter your phone number or email address." };
    if (raw.length > 254) return { error: "That phone number or email address is too long." };
    if (raw.includes("@")) {
        const email = normalizeEmail(raw);
        return email ? { type: "email", value: email } : { error: "That email address does not look right." };
    }
    const phone = normalizePhone(raw, countryCode);
    return phone ? { type: "phone", value: phone } : { error: "That phone number does not look right. Include the country code if you are abroad, e.g. +92…" };
};

export const companyCountry = async (companyId, db = pool) => {
    if (!companyId) return null;
    const result = await db.query("SELECT country_code FROM companies WHERE company_id=$1", [companyId]);
    return result.rows[0]?.country_code?.trim() || null;
};
