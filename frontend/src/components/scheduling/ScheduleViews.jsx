import React, { useEffect, useState } from 'react';
import {
    STATUS_LABELS, dayOf, describeTask, hourLabel, monthOf, placeInLanes, toDateStr, toMinutes, weekOf,
} from './scheduleLayout';

const byTime = (a, b) =>
    (a.start_time || '').localeCompare(b.start_time || '') || String(a.task_id).localeCompare(String(b.task_id));

const timeRange = (task) => `${task.start_time || '09:00'} - ${task.end_time || '11:00'}`;

/** One booking. Shows only the details the garage picked. */
function BookingCard({ task, fields, tone, onOpen, inline = false, style }) {
    const { car, service, title } = describeTask(task);
    const has = (id) => fields.includes(id);
    const heading = (has('car') && car) || (has('service') && service) || (has('customer') && task.owner_name)
        || (has('order') && task.work_order_id) || car || title;

    const details = [
        has('service') && service && service !== heading && { key: 'service', text: service },
        has('technician') && { key: 'technician', icon: 'person', text: task.assigned_staff_name || 'No technician' },
        has('customer') && task.owner_name && task.owner_name !== heading && { key: 'customer', icon: 'account_circle', text: task.owner_name },
        has('order') && task.work_order_id && task.work_order_id !== heading && { key: 'order', text: task.work_order_id, mono: true },
    ].filter(Boolean);

    const tooltip = [timeRange(task), car, task.license_plate, service, task.assigned_staff_name, task.owner_name,
        task.work_order_id, STATUS_LABELS[task.status]].filter(Boolean).join('\n');

    return (
        <button
            type="button"
            className={`bk tone-${tone} ${inline ? 'is-inline' : ''} ${task.status === 'completed' ? 'is-done' : ''}`}
            style={style}
            title={tooltip}
            onClick={(e) => { e.stopPropagation(); onOpen(task, e); }}
        >
            {(has('time') || (has('plate') && task.license_plate)) && (
                <span className="bk-top">
                    {has('time') && <span className="bk-time">{timeRange(task)}</span>}
                    {has('plate') && task.license_plate && <span className="bk-plate">{task.license_plate}</span>}
                </span>
            )}
            <span className="bk-heading">{heading}</span>
            {details.length > 0 && (
                <span className="bk-details">
                    {details.map((d) => (
                        <span key={d.key} className={`bk-detail ${d.mono ? 'is-mono' : ''}`}>
                            {d.icon && <span className="material-symbols-outlined">{d.icon}</span>}
                            <span>{d.text}</span>
                        </span>
                    ))}
                </span>
            )}
        </button>
    );
}

const isClosed = (day, hours) => !(hours?.operating_days || [1, 2, 3, 4, 5, 6]).includes(day.isoDay);

const visibleDays = (days, { layout, hours, tasks }) =>
    layout.hide_closed_days
        ? days.filter((d) => !isClosed(d, hours) || tasks.some((t) => t.scheduled_date === d.fullDate))
        : days;

/** The rows (week) or columns (day): one per bay or per technician. */
const buildRows = ({ layout, bays, staff }, tasks) => {
    let rows;
    if (layout.group_by === 'technician') {
        rows = staff.map((s) => ({
            id: `staff-${s.staff_id}`, name: s.full_name, note: s.role, preset: { assigned_staff_id: s.staff_id },
            owns: (t) => String(t.assigned_staff_id) === String(s.staff_id),
        }));
    } else {
        rows = bays.map((b) => {
            const id = b.bay_id || b.id;
            return {
                id: `bay-${id}`, code: id, name: b.bay_name || b.label, note: `${b.opening_time || '08:00'} - ${b.closing_time || '18:00'}`,
                preset: { bay_id: id }, inactive: b.is_active === false, owns: (t) => t.bay_assigned === id,
            };
        });
    }
    // Nothing may vanish: bookings without a listed bay or technician get their own row
    if (tasks.some((t) => !rows.some((r) => r.owns(t)))) {
        const known = [...rows];
        rows.push({
            id: 'other', name: layout.group_by === 'technician' ? 'No technician' : 'No bay', preset: {},
            owns: (t) => !known.some((r) => r.owns(t)),
        });
    }
    return rows
        .map((row) => ({ ...row, tasks: tasks.filter(row.owns).sort(byTime) }))
        .filter((row) => row.tasks.length > 0 || (!layout.hide_empty_rows && !row.inactive));
};

const countLabel = (n) => `${n} ${n === 1 ? 'booking' : 'bookings'}`;

function NothingToShow({ text, onBook }) {
    return (
        <div className="sv-empty">
            <span className="material-symbols-outlined">event_available</span>
            <p>{text}</p>
            <button type="button" className="quick-add-task-btn" onClick={onBook}>
                <span className="material-symbols-outlined">add</span><span>Book a bay</span>
            </button>
        </div>
    );
}

function RowName({ row }) {
    return (
        <>
            {row.code && <span className="bay-badge font-mono">{row.code}</span>}
            <span className="bay-label">{row.name}</span>
            {row.note && <span className="sv-note">{row.note}</span>}
        </>
    );
}

function WeekView(props) {
    const { layout, hours, tasks, selectedDate, todayStr, toneOf, onSelectDay, onOpenDay, onOpenTask, onBook, onDetails } = props;
    const week = weekOf(selectedDate);
    const inWeek = tasks.filter((t) => week.some((d) => d.fullDate === t.scheduled_date));
    const days = visibleDays(week, { layout, hours, tasks: inWeek });
    const rows = buildRows(props, inWeek);
    if (rows.length === 0 || days.length === 0) {
        return <NothingToShow text="Nothing is booked this week." onBook={() => onBook({ appointment_date: selectedDate })} />;
    }

    return (
        <div className="calendar-scroll-grid" style={{ '--days': days.length }}>
            <div className="grid-header-row">
                <div className="resource-header-cell"><span>{layout.group_by === 'technician' ? 'Technician' : 'Bay'}</span></div>
                <div className="days-header-group">
                    {days.map((day) => (
                        <button
                            key={day.fullDate}
                            type="button"
                            className={`day-cell ${selectedDate === day.fullDate ? 'active-day' : ''} ${day.fullDate === todayStr ? 'today-day' : ''}`}
                            onClick={() => onSelectDay(day.fullDate)}
                            onDoubleClick={() => onOpenDay(day.fullDate)}
                            aria-pressed={selectedDate === day.fullDate}
                            title="Click to select, double-click to open the day"
                        >
                            <span className="day-name">{day.name}{day.fullDate === todayStr ? ' · Today' : ''}</span>
                            <span className="day-number">{day.dateNumber}</span>
                        </button>
                    ))}
                </div>
            </div>
            <div className="grid-body">
                {rows.map((row) => (
                    <div key={row.id} className="bay-row">
                        <div className="bay-header-cell">
                            <RowName row={row} />
                            <span className="sv-count">{row.tasks.length ? countLabel(row.tasks.length) : 'Free all week'}</span>
                        </div>
                        <div className="bay-days-group">
                            {days.map((day) => {
                                const cellTasks = row.tasks.filter((t) => t.scheduled_date === day.fullDate);
                                return (
                                    <div
                                        key={day.fullDate}
                                        className={`day-drop-zone ${selectedDate === day.fullDate ? 'active-day-bg' : ''} ${isClosed(day, hours) ? 'is-closed' : ''}`}
                                        onClick={() => onSelectDay(day.fullDate)}
                                    >
                                        {cellTasks.map((t) => (
                                            <BookingCard key={t.task_id} task={t} fields={layout.fields} tone={toneOf(t)} onOpen={onOpenTask} />
                                        ))}
                                        {cellTasks.length > 1 && row.code && (
                                            <button type="button" className="sv-more" onClick={(e) => { e.stopPropagation(); onDetails(row, day, cellTasks); }}>
                                                See all {cellTasks.length}
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            className="sv-add"
                                            aria-label={`Book ${row.name}, ${day.name} ${day.dateNumber}`}
                                            onClick={(e) => { e.stopPropagation(); onBook({ ...row.preset, appointment_date: day.fullDate }); }}
                                        >
                                            <span className="material-symbols-outlined">add</span>
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}

function DayView(props) {
    const { layout, hours, tasks, selectedDate, todayStr, toneOf, onOpenTask, onBook } = props;
    const day = dayOf(selectedDate);
    const rows = buildRows(props, tasks.filter((t) => t.scheduled_date === selectedDate));
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const timer = setInterval(() => setNow(new Date()), 60000);
        return () => clearInterval(timer);
    }, []);

    const shifts = ((hours?.daily_overrides?.[day.isoDay] || hours?.shifts) || [])
        .map((s) => ({ start: toMinutes(s.start), end: toMinutes(s.end) || 1440 }))
        .sort((a, b) => a.start - b.start);
    if (shifts.length === 0) shifts.push({ start: 480, end: 1080 });
    const columns = rows.map((row) => ({ ...row, placed: placeInLanes(row.tasks) }));
    const placed = columns.flatMap((c) => c.placed);
    const from = Math.floor(Math.min(...shifts.map((s) => s.start), ...placed.map((p) => p.start)) / 60) * 60;
    const to = Math.ceil(Math.max(...shifts.map((s) => s.end), ...placed.map((p) => p.end)) / 60) * 60;
    const hourMarks = Array.from({ length: (to - from) / 60 }, (_, i) => from + i * 60);
    const at = (minutes) => `calc(${(minutes - from) / 60} * var(--hour))`;
    const closed = isClosed(day, hours);

    // The quiet stretches between and around shifts are shaded
    const breaks = [];
    if (closed) breaks.push({ start: from, end: to });
    else {
        let cursor = from;
        shifts.forEach((s) => {
            if (s.start > cursor) breaks.push({ start: cursor, end: s.start });
            cursor = Math.max(cursor, s.end);
        });
        if (cursor < to) breaks.push({ start: cursor, end: to });
    }

    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const showNow = selectedDate === todayStr && toDateStr(now) === todayStr && nowMinutes >= from && nowMinutes <= to;

    if (rows.length === 0) {
        return <NothingToShow text={closed ? 'The garage is closed on this day.' : 'Nothing is booked on this day.'} onBook={() => onBook({ appointment_date: selectedDate })} />;
    }

    return (
        <div className="dv" style={{ '--cols': rows.length }}>
            <div className="dv-head">
                <span className="dv-corner">{closed ? 'Closed' : 'Time'}</span>
                {columns.map((col) => (
                    <div key={col.id} className="dv-col-head">
                        <RowName row={col} />
                        <span className="sv-count">{col.tasks.length ? countLabel(col.tasks.length) : 'Free'}</span>
                    </div>
                ))}
            </div>
            <div className="dv-body" style={{ height: `calc(${hourMarks.length} * var(--hour))` }}>
                <div className="dv-hours">
                    {hourMarks.map((m) => <span key={m} style={{ top: at(m) }}>{hourLabel(m)}</span>)}
                </div>
                {columns.map((col) => (
                    <div key={col.id} className="dv-col">
                        {breaks.map((b) => (
                            <div key={b.start} className="dv-break" style={{ top: at(b.start), height: `calc(${(b.end - b.start) / 60} * var(--hour))` }} />
                        ))}
                        {hourMarks.map((m) => (
                            <button
                                key={m}
                                type="button"
                                className="dv-slot"
                                style={{ top: at(m) }}
                                aria-label={`Book ${col.name} around ${hourLabel(m)}`}
                                onClick={() => onBook({ ...col.preset, appointment_date: selectedDate })}
                            >
                                <span className="material-symbols-outlined">add</span>
                            </button>
                        ))}
                        {col.placed.map(({ task, start, end, lane, lanes }) => (
                            <BookingCard
                                key={task.task_id}
                                task={task}
                                fields={layout.fields}
                                tone={toneOf(task)}
                                onOpen={onOpenTask}
                                style={{
                                    top: at(start),
                                    height: `calc(${(end - start) / 60} * var(--hour) - 3px)`,
                                    left: `calc(${(lane / lanes) * 100}% + 4px)`,
                                    width: `calc(${100 / lanes}% - 8px)`,
                                }}
                            />
                        ))}
                    </div>
                ))}
                {showNow && <div className="dv-now" style={{ top: at(nowMinutes) }} aria-hidden="true" />}
            </div>
        </div>
    );
}

function MonthView(props) {
    const { layout, hours, tasks, selectedDate, todayStr, toneOf, isPhone, onSelectDay, onOpenDay, onOpenTask } = props;
    const all = monthOf(selectedDate);
    const { month } = dayOf(selectedDate);
    const shown = tasks.filter((t) => all.some((d) => d.fullDate === t.scheduled_date));
    // A weekday disappears only when it is closed and empty all month, so the columns stay lined up
    const weekdays = all.slice(0, 7).filter((d) =>
        !layout.hide_closed_days || !isClosed(d, hours) || shown.some((t) => dayOf(t.scheduled_date).isoDay === d.isoDay));
    const days = all.filter((d) => weekdays.some((w) => w.isoDay === d.isoDay));
    const limit = layout.density === 'compact' ? 2 : 3;

    return (
        <div className="mv" style={{ '--days': weekdays.length }}>
            <div className="mv-head">{weekdays.map((d) => <span key={d.isoDay}>{d.name}</span>)}</div>
            <div className="mv-grid">
                {days.map((day) => {
                    const dayTasks = shown.filter((t) => t.scheduled_date === day.fullDate).sort(byTime);
                    const classes = ['mv-day', day.month !== month && 'is-outside', day.fullDate === selectedDate && 'is-selected',
                        day.fullDate === todayStr && 'is-today', isClosed(day, hours) && 'is-closed'].filter(Boolean).join(' ');
                    return (
                        <div key={day.fullDate} className={classes} onClick={() => (isPhone ? onOpenDay : onSelectDay)(day.fullDate)}>
                            <button
                                type="button"
                                className="mv-date"
                                onClick={(e) => { e.stopPropagation(); onOpenDay(day.fullDate); }}
                                aria-label={`Open ${day.longName} ${day.monthName} ${day.dateNumber}, ${countLabel(dayTasks.length)}`}
                            >
                                {day.dateNumber}
                            </button>
                            {dayTasks.slice(0, limit).map((t) => {
                                const { car, title } = describeTask(t);
                                return (
                                    <button
                                        key={t.task_id}
                                        type="button"
                                        className={`mv-chip tone-${toneOf(t)}`}
                                        title={`${timeRange(t)} ${title}`}
                                        onClick={(e) => { e.stopPropagation(); onOpenTask(t, e); }}
                                    >
                                        {layout.fields.includes('time') && <span className="bk-time">{t.start_time}</span>}
                                        <span>{car || title}</span>
                                    </button>
                                );
                            })}
                            {dayTasks.length > limit && (
                                <button type="button" className="sv-more" onClick={(e) => { e.stopPropagation(); onOpenDay(day.fullDate); }}>
                                    {dayTasks.length - limit} more
                                </button>
                            )}
                            {dayTasks.length > 0 && <span className="mv-count" aria-hidden="true">{dayTasks.length}</span>}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

function ListView(props) {
    const { layout, hours, tasks, selectedDate, todayStr, toneOf, oneDay, onOpenTask, onBook } = props;
    const range = oneDay ? [dayOf(selectedDate)] : weekOf(selectedDate);
    const inRange = tasks.filter((t) => range.some((d) => d.fullDate === t.scheduled_date));
    const days = oneDay ? range : visibleDays(range, { layout, hours, tasks: inRange });

    return (
        <div className="lv">
            {days.map((day) => {
                const dayTasks = inRange.filter((t) => t.scheduled_date === day.fullDate).sort(byTime);
                const closed = isClosed(day, hours);
                return (
                    <section key={day.fullDate} className={`lv-day ${day.fullDate === todayStr ? 'is-today' : ''}`}>
                        <header>
                            <span className="day-number">{day.dateNumber}</span>
                            <span className="lv-day-name">{day.longName}</span>
                            {day.fullDate === todayStr && <span className="lv-today">Today</span>}
                        </header>
                        <div className="lv-items">
                            {dayTasks.map((t) => (
                                <div key={t.task_id} className="lv-item">
                                    <BookingCard task={t} fields={layout.fields} tone={toneOf(t)} onOpen={onOpenTask} inline />
                                    {t.bay_assigned && <span className="bay-badge font-mono">{t.bay_assigned}</span>}
                                </div>
                            ))}
                            {dayTasks.length === 0 && (closed ? <span className="lv-free">Closed</span> : (
                                <button type="button" className="lv-free" onClick={() => onBook({ appointment_date: day.fullDate })}>
                                    <span>Nothing booked</span>{day.fullDate >= todayStr && <span className="lv-free-action">Book a bay</span>}
                                </button>
                            ))}
                        </div>
                    </section>
                );
            })}
        </div>
    );
}

const PHONE = '(max-width: 720px)';
const useIsPhone = () => {
    const [isPhone, setIsPhone] = useState(() => window.matchMedia(PHONE).matches);
    useEffect(() => {
        const media = window.matchMedia(PHONE);
        const onChange = (e) => setIsPhone(e.matches);
        media.addEventListener('change', onChange);
        return () => media.removeEventListener('change', onChange);
    }, []);
    return isPhone;
};

/**
 * Draws the schedule the way the garage chose. On a phone the two wide grids
 * (day and week) become the matching list, so nothing needs sideways scrolling.
 */
export default function ScheduleViews(props) {
    const { layout, selectedDate } = props;
    const isPhone = useIsPhone();
    const { view } = layout;

    let period = weekOf(selectedDate)[0].fullDate;
    if (view === 'day') period = selectedDate;
    if (view === 'month') period = selectedDate.slice(0, 7);

    // With a row per technician, repeating the name on every booking adds nothing
    const gridLayout = layout.group_by === 'technician'
        ? { ...layout, fields: layout.fields.filter((f) => f !== 'technician') }
        : layout;

    let body;
    if (view === 'month') body = <MonthView {...props} isPhone={isPhone} />;
    else if (view === 'list' || isPhone) body = <ListView {...props} oneDay={view === 'day'} />;
    else if (view === 'day') body = <DayView {...props} layout={gridLayout} />;
    else body = <WeekView {...props} layout={gridLayout} />;

    // A new key per view and period replays the short fade, so the change is easy to follow
    return <div key={`${view}-${period}`} className={`sv is-${layout.density}`}>{body}</div>;
}
