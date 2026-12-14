// VAT and commercial registration (CR) numbers: letters, digits, spaces,
// dashes, dots and slashes, 3 to 40 characters, stored upper-case.
export const normalizeCompanyNumber = (raw) => {
    if (typeof raw !== "string") return null;
    const value = raw.trim().replace(/\s+/g, " ").toUpperCase();
    return /^[A-Z0-9][A-Z0-9 ./-]{2,39}$/.test(value) ? value : null;
};

// Reads vat_number and cr_number from a request body. required: both must be present.
export const readCompanyNumbers = (body, { required = false } = {}) => {
    const out = {};
    for (const [field, label] of [["vat_number", "VAT number"], ["cr_number", "CR (company registration) number"]]) {
        const raw = body?.[field];
        if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) {
            if (required) return { error: `Enter your company's ${label}.`, field };
            out[field] = null;
            continue;
        }
        const value = normalizeCompanyNumber(raw);
        if (!value) return { error: `That ${label} does not look right. Use 3 to 40 letters, digits, spaces or dashes.`, field };
        out[field] = value;
    }
    return out;
};
