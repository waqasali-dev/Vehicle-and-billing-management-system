/**
 * Shared PostgreSQL / Workshop Date & Time normalization helpers.
 * Handles JS Date objects returned by `pg` for DATE columns without throwing invalid timestamp errors.
 */

export function toPgDateString(val) {
    if (val === null || val === undefined || val === "") return null;
    if (val instanceof Date) {
        if (Number.isNaN(val.getTime())) return null;
        const yyyy = val.getFullYear();
        const mm = String(val.getMonth() + 1).padStart(2, "0");
        const dd = String(val.getDate()).padStart(2, "0");
        return `${yyyy}-${mm}-${dd}`;
    }
    const str = String(val).trim();
    const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
    const parsed = new Date(str);
    if (!Number.isNaN(parsed.getTime())) {
        const yyyy = parsed.getFullYear();
        const mm = String(parsed.getMonth() + 1).padStart(2, "0");
        const dd = String(parsed.getDate()).padStart(2, "0");
        return `${yyyy}-${mm}-${dd}`;
    }
    return null;
}

export function toTimeHHMM(val) {
    if (val === null || val === undefined || val === "") return null;
    const str = String(val).trim();
    const match = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!match) return null;
    const hh = match[1].padStart(2, "0");
    const mm = match[2];
    return `${hh}:${mm}`;
}

export function toPgTimeString(val) {
    if (val === null || val === undefined || val === "") return null;
    const str = String(val).trim();
    const match = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!match) return null;
    const hh = match[1].padStart(2, "0");
    const mm = match[2];
    const ss = match[3] || "00";
    return `${hh}:${mm}:${ss}`;
}

export function combineDateTime(dateVal, timeVal) {
    const d = toPgDateString(dateVal);
    const t = toPgTimeString(timeVal);
    if (!d || !t) return null;
    return `${d} ${t}`;
}

export function getLocalDateAndMinutes(now = new Date(), timeZone = process.env.WORKSHOP_TIMEZONE || "") {
    if (timeZone) {
        try {
            const parts = new Intl.DateTimeFormat("en-CA", {
                timeZone,
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
            }).formatToParts(now);
            const get = (type) => parts.find((p) => p.type === type)?.value || "00";
            const hour = Number(get("hour")) % 24;
            const minute = Number(get("minute"));
            return {
                dateStr: `${get("year")}-${get("month")}-${get("day")}`,
                minutes: hour * 60 + minute,
            };
        } catch (_) {
            // Fall back to process local time below if configured timezone is invalid
        }
    }
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    return {
        dateStr: `${yyyy}-${mm}-${dd}`,
        minutes: now.getHours() * 60 + now.getMinutes(),
    };
}
