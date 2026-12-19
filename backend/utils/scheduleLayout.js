/**
 * The scheduling screen's layout, saved per garage. Only known options are
 * kept, so a bad or old request can never break the screen for everyone.
 * Keep in step with frontend/src/components/scheduling/scheduleLayout.js.
 */
const CHOICES = {
    view: ["day", "week", "month", "list"],
    group_by: ["bay", "technician"],
    color_by: ["status", "priority", "technician"],
    density: ["comfortable", "compact"],
};
const SWITCHES = ["show_finished", "hide_closed_days", "hide_empty_rows", "show_side_panel"];
export const CARD_FIELDS = ["time", "car", "plate", "service", "technician", "customer", "order"];

/** Returns { layout } or { error }. */
export const cleanScheduleLayout = (raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "The layout must be an object." };
    const layout = {};
    for (const [key, allowed] of Object.entries(CHOICES)) {
        if (raw[key] === undefined) continue;
        if (!allowed.includes(raw[key])) return { error: `${key} must be one of: ${allowed.join(", ")}.` };
        layout[key] = raw[key];
    }
    for (const key of SWITCHES) {
        if (raw[key] === undefined) continue;
        if (typeof raw[key] !== "boolean") return { error: `${key} must be true or false.` };
        layout[key] = raw[key];
    }
    if (raw.fields !== undefined) {
        if (!Array.isArray(raw.fields) || raw.fields.some((f) => !CARD_FIELDS.includes(f))) {
            return { error: `fields may only contain: ${CARD_FIELDS.join(", ")}.` };
        }
        layout.fields = CARD_FIELDS.filter((f) => raw.fields.includes(f));
    }
    return { layout };
};
