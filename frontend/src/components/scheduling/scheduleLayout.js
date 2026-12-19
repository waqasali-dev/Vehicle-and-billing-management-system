/**
 * What the scheduling screen can look like. The choice is saved per garage
 * (workshop_settings.schedule_layout). Keep the option names in step with
 * backend/utils/scheduleLayout.js.
 */
export const VIEWS = [
    { id: 'day', label: 'Day', icon: 'view_day', hint: 'One day, hour by hour' },
    { id: 'week', label: 'Week', icon: 'view_week', hint: 'The week as a grid' },
    { id: 'month', label: 'Month', icon: 'calendar_view_month', hint: 'The whole month at a glance' },
    { id: 'list', label: 'List', icon: 'view_agenda', hint: 'The week as a simple list' },
];

export const CARD_FIELDS = [
    { id: 'time', label: 'Time' },
    { id: 'car', label: 'Car' },
    { id: 'plate', label: 'Number plate' },
    { id: 'service', label: 'Service' },
    { id: 'technician', label: 'Technician' },
    { id: 'customer', label: 'Customer' },
    { id: 'order', label: 'Work order no.' },
];

export const DEFAULT_LAYOUT = {
    view: 'week',
    group_by: 'bay',
    color_by: 'status',
    density: 'comfortable',
    fields: ['time', 'car', 'service', 'technician'],
    show_finished: false,
    hide_closed_days: true,
    hide_empty_rows: false,
    show_side_panel: true,
};

export const withDefaults = (saved) => ({ ...DEFAULT_LAYOUT, ...(saved || {}) });

// ---------- Dates (local YYYY-MM-DD strings) ----------
export const toDateStr = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const parseDate = (str) => {
    const [y, m, d] = str.split('-').map(Number);
    return new Date(y, m - 1, d);
};

const describeDay = (d) => ({
    fullDate: toDateStr(d),
    name: d.toLocaleDateString('en-US', { weekday: 'short' }),
    longName: d.toLocaleDateString('en-US', { weekday: 'long' }),
    dateNumber: d.getDate(),
    monthName: d.toLocaleDateString('en-US', { month: 'short' }),
    month: d.getMonth(),
    year: d.getFullYear(),
    isoDay: d.getDay() || 7, // Monday 1 ... Sunday 7
});

const daysFrom = (start, count) =>
    Array.from({ length: count }, (_, i) =>
        describeDay(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)));

const mondayOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() || 7) - 1));

export const dayOf = (str) => describeDay(parseDate(str));
export const weekOf = (str) => daysFrom(mondayOf(parseDate(str)), 7);
export const monthOf = (str) => {
    const d = parseDate(str);
    const first = mondayOf(new Date(d.getFullYear(), d.getMonth(), 1));
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    const weeks = Math.ceil((Math.round((last - first) / 86400000) + 1) / 7);
    return daysFrom(first, weeks * 7);
};

/** The date one step before or after, for the view that is open. */
export const stepDate = (str, view, direction) => {
    const d = parseDate(str);
    if (view === 'month') {
        const lastDay = new Date(d.getFullYear(), d.getMonth() + direction + 1, 0).getDate();
        return toDateStr(new Date(d.getFullYear(), d.getMonth() + direction, Math.min(d.getDate(), lastDay)));
    }
    return toDateStr(new Date(d.getFullYear(), d.getMonth(), d.getDate() + direction * (view === 'day' ? 1 : 7)));
};

export const periodTitle = (str, view) => {
    const day = dayOf(str);
    if (view === 'day') return `${day.longName}, ${day.monthName} ${day.dateNumber}, ${day.year}`;
    if (view === 'month') return parseDate(str).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const week = weekOf(str);
    const [a, b] = [week[0], week[6]];
    const end = a.month === b.month ? b.dateNumber : `${b.monthName} ${b.dateNumber}`;
    return `${a.monthName} ${a.dateNumber} - ${end}, ${b.year}`;
};

export const toMinutes = (hhmm, fallback = 0) => {
    const match = /^(\d{1,2}):(\d{2})/.exec(hhmm || '');
    return match ? Number(match[1]) * 60 + Number(match[2]) : fallback;
};

export const hourLabel = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:00`;

// ---------- Bookings ----------
export const STATUS_LABELS = {
    scheduled: 'Booked',
    in_progress: 'In progress',
    completed: 'Finished',
};

/** Finds the useful part of titles the app writes, such as "WO WO-2026-0437 - Honda City (Tyre change)". */
export const describeTask = (task) => {
    const title = (task.task_title || '').trim();
    const car = [task.make, task.model].filter(Boolean).join(' ');
    const generated = /^(?:WO\s+\S+\s+-|Customer Appt:)\s+(.*)$/i.exec(title);
    let service = generated ? generated[1] : title;
    if (generated && car && service.toLowerCase().startsWith(car.toLowerCase())) {
        service = service.slice(car.length).trim().replace(/^\((.*)\)$/, '$1');
    }
    return { car, service, title: title || 'Booking' };
};

const PALETTE = ['blue', 'teal', 'amber', 'violet', 'rose', 'slate'];

/** Tone for a booking's colour, plus the legend that explains the tones in use. */
export const colorScheme = (colorBy, tasks) => {
    if (colorBy === 'technician') {
        const people = new Map();
        tasks.forEach((t) => people.set(String(t.assigned_staff_id || ''), t.assigned_staff_name || 'No technician'));
        const ids = [...people.keys()].filter(Boolean).sort((a, b) => Number(a) - Number(b));
        const tone = (id) => (id ? PALETTE[ids.indexOf(id) % PALETTE.length] : 'grey');
        return {
            toneOf: (t) => tone(String(t.assigned_staff_id || '')),
            legend: [...ids, ...(people.has('') ? [''] : [])].map((id) => ({ tone: tone(id), label: people.get(id) })),
        };
    }
    if (colorBy === 'priority') {
        const tones = { low: 'grey', standard: 'blue', high: 'amber', urgent: 'rose' };
        return {
            toneOf: (t) => tones[t.priority] || 'blue',
            legend: [['blue', 'Standard'], ['grey', 'Low'], ['amber', 'High'], ['rose', 'Urgent']].map(([tone, label]) => ({ tone, label })),
        };
    }
    const tones = { scheduled: 'blue', in_progress: 'amber', completed: 'teal' };
    return {
        toneOf: (t) => tones[t.status] || 'blue',
        legend: [['blue', 'Booked'], ['amber', 'In progress'], ['teal', 'Finished']].map(([tone, label]) => ({ tone, label })),
    };
};

/** Side-by-side lanes for bookings that overlap in the day view. */
export const placeInLanes = (tasks) => {
    const placed = [];
    let cluster = [];
    let clusterEnd = -1;
    const close = () => {
        const lanes = Math.max(0, ...cluster.map((c) => c.lane + 1));
        cluster.forEach((c) => { c.lanes = lanes; });
        cluster = [];
    };
    tasks
        .map((task) => {
            const start = toMinutes(task.start_time, 540);
            return { task, start, end: Math.max(toMinutes(task.end_time, start + 60), start + 30) };
        })
        .sort((a, b) => a.start - b.start || a.end - b.end)
        .forEach((item) => {
            if (item.start >= clusterEnd) close();
            const taken = cluster.filter((c) => c.end > item.start).map((c) => c.lane);
            item.lane = 0;
            while (taken.includes(item.lane)) item.lane += 1;
            cluster.push(item);
            clusterEnd = cluster.length === 1 ? item.end : Math.max(clusterEnd, item.end);
            placed.push(item);
        });
    close();
    return placed;
};
