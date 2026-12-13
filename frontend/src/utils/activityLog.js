// ==============================================================================
// Activity / audit log formatting
// ------------------------------------------------------------------------------
// Turns raw audit rows ({ event_type, description, payload_json }) into text a
// person can read: a friendly event label, one summary sentence and a short
// list of labelled details. Used by the Audit Log page and work order views.
// ==============================================================================

const STATUS_LABELS = {
    scheduled: 'Scheduled',
    received: 'Received',
    diagnosed: 'Diagnosed',
    approved: 'Approved',
    in_progress: 'In progress',
    quality_check: 'Quality check',
    ready: 'Ready for pickup',
    completed: 'Completed',
    cancelled: 'Cancelled',
    canceled: 'Cancelled',
    confirmed: 'Confirmed',
    in_bay: 'In bay',
    no_show: 'No-show',
    pending: 'Pending',
    active: 'Active',
    inactive: 'Inactive',
    suspended: 'Suspended',
    paid: 'Paid',
    unpaid: 'Unpaid',
    draft: 'Draft',
};

const EVENT_LABELS = {
    STATUS_CHANGE: 'Status change',
    WORK_ORDER_CREATED: 'Work order opened',
    NOTE_ADDED: 'Note',
    APPOINTMENT_SCHEDULED: 'Appointment booked',
    CUSTOMER_BOOKING: 'Online booking',
    INVOICE_GENERATED: 'Invoice created',
    INVOICE_TAX_UPDATED: 'Invoice tax updated',
    PART_ALLOCATED: 'Stock added',
    INVENTORY_UPDATE: 'Part updated',
    SETTINGS_UPDATED: 'Settings updated',
    COMPANY_PROFILE_UPDATED: 'Garage profile updated',
    REFERRAL_PROGRAM_UPDATED: 'Referral program updated',
    REFERRAL_CONFIRMED: 'Referral confirmed',
    REFERRAL_REWARD_REDEEMED: 'Referral credit used',
    AUTO_EXPIRED_TASK_CLEANUP: 'Schedule cleanup',
    AI_QUERY_EXECUTED: 'AI report',
    AI_QUERY_SEVERE_BLOCKED: 'AI query blocked',
};

const FIELD_LABELS = {
    notes: 'Notes',
    note: 'Note',
    previous_status: 'Previous status',
    new_status: 'New status',
    initial_status: 'Starting status',
    status: 'Status',
    vin: 'VIN',
    sku: 'SKU',
    part_name: 'Part',
    part_id: 'Part ID',
    deleted_part_id: 'Deleted part ID',
    stock: 'Opening stock',
    stock_quantity: 'Stock on hand',
    new_stock: 'Stock now',
    added_quantity: 'Quantity added',
    reorder_threshold: 'Reorder level',
    unitCost: 'Unit cost',
    unit_cost: 'Unit cost',
    sellingPrice: 'Selling price',
    selling_price: 'Selling price',
    batch_id: 'Batch ID',
    batch_number: 'Batch',
    batch_unit_cost: 'Batch unit cost',
    batch_selling_price: 'Batch selling price',
    invoice_id: 'Invoice',
    subtotal: 'Subtotal',
    tax_amount: 'Tax',
    tax_percentage: 'Tax rate',
    total_amount: 'Total',
    credit: 'Credit',
    appointment_id: 'Appointment',
    appointment_date: 'Date',
    start_time: 'Start',
    end_time: 'End',
    bay_id: 'Bay',
    owner_id: 'Owner ID',
    vehicle_id: 'Vehicle ID',
    company_id: 'Garage ID',
    fields: 'Changed fields',
    reward_type: 'Reward type',
    qualification_rule: 'Qualifies when',
    referral_id: 'Referral',
    referrer_user_id: 'Referred by user',
    referred_user_id: 'New user',
    reward_id: 'Reward',
    grace_hours: 'Grace period (hours)',
    deleted_task_ids: 'Tasks removed',
    deleted_appointment_ids: 'Appointments removed',
    deleted_work_orders: 'Work orders removed',
    reverted_work_orders: 'Work orders reverted',
    synced_tasks_count: 'Tasks synced',
    recalculated_invoices: 'Invoices recalculated',
    updatedSettings: 'Settings',
    maintenance_message: 'Maintenance message',
    user_id: 'User',
};

const MONEY_KEYS = new Set([
    'unitCost', 'unit_cost', 'sellingPrice', 'selling_price', 'batch_unit_cost', 'batch_selling_price',
    'subtotal', 'tax_amount', 'total_amount', 'credit', 'estimated_cost', 'total_cost',
]);
const REFERENCE_KEYS = new Set(['appointment_id', 'invoice_id', 'referral_id', 'reward_id', 'batch_id']);
const PERCENT_KEYS = new Set(['tax_percentage', 'tax_rate', 'vat', 'vat_percentage']);
const STATUS_KEYS = new Set(['status', 'previous_status', 'new_status', 'initial_status']);
// Internal markers that carry no meaning for a reader.
const HIDDEN_KEYS = new Set(['type']);

const ACRONYMS = new Set(['id', 'vin', 'sku', 'vat', 'ai', 'wo', 'api', 'url']);

/** "in_progress" / "IN-PROGRESS" / "inProgress" -> "In progress" */
export const humanize = (value) => {
    if (value === null || value === undefined) return '';
    const words = String(value)
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/[_\-.]+/g, ' ')
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : w));
    if (words.length === 0) return '';
    const first = words[0];
    words[0] = first === first.toUpperCase() ? first : first.charAt(0).toUpperCase() + first.slice(1);
    return words.join(' ');
};

export const formatStatus = (status) => {
    if (status === null || status === undefined || status === '') return '';
    const key = String(status).trim().toLowerCase().replace(/[\s-]+/g, '_');
    return STATUS_LABELS[key] || humanize(status);
};

export const formatEventType = (eventType) => {
    if (!eventType) return 'Activity';
    const key = String(eventType).trim().toUpperCase();
    return EVENT_LABELS[key] || humanize(eventType);
};

const formatFieldLabel = (key) => FIELD_LABELS[key] || humanize(key);

const formatNumber = (n, digits = 2) =>
    Number(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

const formatDateValue = (value) => {
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
        const [y, m, d] = value.slice(0, 10).split('-').map(Number);
        const dt = new Date(y, m - 1, d);
        if (!Number.isNaN(dt.getTime())) {
            return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
        }
    }
    return String(value);
};

const formatValue = (key, value) => {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (STATUS_KEYS.has(key)) return formatStatus(value);
    if (REFERENCE_KEYS.has(key) && ['string', 'number'].includes(typeof value)) return `#${value}`;
    if (MONEY_KEYS.has(key) && value !== '' && !Number.isNaN(Number(value))) return formatNumber(value);
    if (PERCENT_KEYS.has(key) && !Number.isNaN(Number(value))) return `${Number(value)}%`;
    if (/date$/i.test(key)) return formatDateValue(value);
    if (/_time$/i.test(key) && typeof value === 'string') return value.slice(0, 5);
    if (Array.isArray(value)) {
        if (value.length === 0) return 'None';
        if (value.every((v) => v === null || ['string', 'number'].includes(typeof v))) {
            const items = value.filter((v) => v !== null && v !== '');
            if (key === 'fields') return items.map(humanize).join(', ');
            return items.length > 6 ? `${items.length} items` : items.join(', ');
        }
        return `${value.length} item${value.length === 1 ? '' : 's'}`;
    }
    if (typeof value === 'object') return null; // flattened by the caller
    if (typeof value === 'number') return Number.isInteger(value) ? value.toLocaleString('en-US') : formatNumber(value);
    return String(value);
};

/**
 * Turns a payload object into [{ label, value }] pairs, one level of nesting
 * flattened ("Settings · Currency code"). Keys in `skip` are left out, and
 * with `hideIds` the internal numeric ids (owner_id, vehicle_id, ...) too.
 */
export const payloadToDetails = (payload, { skip = [], hideIds = false } = {}) => {
    const obj = parsePayload(payload);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
    const skipSet = new Set([...skip, ...HIDDEN_KEYS]);
    const out = [];
    const push = (key, value, prefix) => {
        if (skipSet.has(key)) return;
        if (hideIds && /(^|_)id$/i.test(key) && key !== 'invoice_id') return;
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            if (prefix) return; // only flatten one level
            Object.entries(value).forEach(([k, v]) => push(k, v, formatFieldLabel(key)));
            return;
        }
        const formatted = formatValue(key, value);
        if (formatted === null) return;
        out.push({ label: prefix ? `${prefix} · ${formatFieldLabel(key)}` : formatFieldLabel(key), value: formatted });
    };
    Object.entries(obj).forEach(([k, v]) => push(k, v, null));
    return out;
};

export const parsePayload = (payload) => {
    if (!payload) return null;
    if (typeof payload === 'string') {
        try {
            return JSON.parse(payload);
        } catch {
            return null;
        }
    }
    return payload;
};

/** Rewrites "'IN_PROGRESS'" style tokens in a stored description to "In progress". */
const tidyDescription = (text) => {
    if (!text) return '';
    return String(text)
        .replace(/'([A-Z][A-Z_]+)'/g, (_, code) => formatStatus(code))
        .replace(/\bWork Order\b/g, 'Work order');
};

/**
 * describeLogEntry(entry) -> { label, summary, details, isNote }
 * entry: { event_type, description, payload_json | raw_payload }
 */
export const describeLogEntry = (entry, { hideIds = false } = {}) => {
    const eventType = String(entry?.event_type || '').toUpperCase();
    const payload = parsePayload(entry?.payload_json ?? entry?.raw_payload) || {};
    let label = formatEventType(eventType);
    let summary = tidyDescription(entry?.description);
    let skip = [];

    if (eventType === 'STATUS_CHANGE' && (payload.previous_status || payload.new_status)) {
        const from = formatStatus(payload.previous_status);
        const to = formatStatus(payload.new_status);
        summary = from && to ? `Status changed from ${from} to ${to}` : `Status set to ${to || from}`;
        skip = ['previous_status', 'new_status'];
    } else if (eventType === 'STATUS_CHANGE' && payload.deleted_part_id) {
        label = 'Part deleted';
    } else if (eventType === 'NOTE_ADDED') {
        summary = entry?.description || '';
        skip = ['note'];
    } else if (eventType === 'WORK_ORDER_CREATED') {
        skip = ['initial_status'];
        if (payload.initial_status) {
            summary = `${summary}${summary.endsWith('.') ? '' : '.'} Starting status: ${formatStatus(payload.initial_status)}.`;
        }
    } else if (eventType === 'APPOINTMENT_SCHEDULED' || eventType === 'CUSTOMER_BOOKING') {
        if (payload.appointment_date) {
            const when = formatDateValue(payload.appointment_date);
            const time = payload.start_time ? ` at ${String(payload.start_time).slice(0, 5)}` : '';
            const until = payload.end_time ? `–${String(payload.end_time).slice(0, 5)}` : '';
            summary = `${eventType === 'CUSTOMER_BOOKING' ? 'Customer booked online' : 'Appointment booked'} for ${when}${time}${until}`;
            skip = ['appointment_date', 'start_time', 'end_time'];
        }
    }

    const details = payloadToDetails(payload, { skip, hideIds });
    return { label, summary: summary || label, details, isNote: eventType === 'NOTE_ADDED' };
};

/** Badge tone for an event type, matching the Audit Log palette. */
export const eventTone = (eventType) => {
    const evt = String(eventType || '').toUpperCase();
    if (/AUTH|CRITICAL|FAILURE|ERROR|SEVERE/.test(evt)) return 'error';
    if (evt.includes('STATUS')) return 'warning';
    if (/PART|INVENTORY|STOCK/.test(evt)) return 'info';
    if (/ORDER|CREATE|TASK|BOOKING|APPOINTMENT|INVOICE/.test(evt)) return 'success';
    return 'neutral';
};

const PLATFORM_ACTIONS = {
    platform_paused: 'Paused the platform',
    platform_resumed: 'Resumed the platform',
    platform_admin_granted: 'Granted platform admin access',
};

/** Platform audit actions such as "company_suspended" -> "Garage status set to Suspended". */
export const formatPlatformAction = (action) => {
    if (!action) return 'Action';
    if (PLATFORM_ACTIONS[action]) return PLATFORM_ACTIONS[action];
    const m = /^company_(.+)$/.exec(action);
    if (m) return `Garage status set to ${formatStatus(m[1])}`;
    return humanize(action);
};
