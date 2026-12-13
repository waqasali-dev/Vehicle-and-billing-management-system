import React, { useEffect, useState } from 'react';

// Business details shown beside a company portal's sign-in form:
// open/closed right now, address, contact and the weekly hours.

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const toMinutes = (hhmm) => {
    const [h, m] = String(hhmm || '').split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};

// Day (1 = Mon … 7 = Sun) and minutes since midnight in the workshop's time zone.
const nowIn = (timeZone) => {
    try {
        const parts = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
        const get = (type) => parts.find((p) => p.type === type)?.value;
        return { day: DAY_NAMES.indexOf(get('weekday')) + 1, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
    } catch (_) {
        const d = new Date();
        return { day: d.getDay() === 0 ? 7 : d.getDay(), minutes: d.getHours() * 60 + d.getMinutes() };
    }
};

const shiftsFor = (hours, day) => {
    if (!hours || !hours.operating_days.includes(day)) return [];
    const override = hours.daily_overrides?.[day] || hours.daily_overrides?.[String(day)];
    const shifts = Array.isArray(override) && override.length ? override : hours.shifts;
    return (shifts || []).filter((s) => toMinutes(s.start) !== null && toMinutes(s.end) !== null)
        .sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
};

const openStatus = (hours, timeZone) => {
    if (!hours) return null;
    const { day, minutes } = nowIn(timeZone);
    const today = shiftsFor(hours, day);
    const current = today.find((s) => minutes >= toMinutes(s.start) && minutes < toMinutes(s.end));
    if (current) return { open: true, text: `Open now · until ${current.end}` };
    const later = today.find((s) => toMinutes(s.start) > minutes);
    if (later) return { open: false, text: `Closed · opens at ${later.start}` };
    for (let step = 1; step <= 7; step += 1) {
        const nextDay = ((day - 1 + step) % 7) + 1;
        const next = shiftsFor(hours, nextDay)[0];
        if (next) return { open: false, text: `Closed · opens ${step === 1 ? 'tomorrow' : DAY_NAMES[nextDay - 1]} at ${next.start}` };
    }
    return { open: false, text: 'Closed' };
};

// Group consecutive days with identical hours: "Mon–Sat  08:00–13:00, 16:00–20:00".
const weekRows = (hours) => {
    const rows = [];
    for (let day = 1; day <= 7; day += 1) {
        const label = shiftsFor(hours, day).map((s) => `${s.start}–${s.end}`).join(', ') || 'Closed';
        const last = rows[rows.length - 1];
        if (last && last.label === label && last.to === day - 1) last.to = day;
        else rows.push({ from: day, to: day, label });
    }
    return rows.map((r) => ({ days: r.from === r.to ? DAY_NAMES[r.from - 1] : `${DAY_NAMES[r.from - 1]}–${DAY_NAMES[r.to - 1]}`, label: r.label }));
};

const cleanWebsite = (url) => String(url || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');
const websiteHref = (url) => (/^https?:\/\//i.test(url) ? url : `https://${url}`);

export default function PortalInfo({ portal }) {
    const location = portal.locations?.[0] || null;
    const hours = location?.hours || null;
    const [status, setStatus] = useState(() => openStatus(hours, location?.timezone));

    useEffect(() => {
        setStatus(openStatus(hours, location?.timezone));
        const timer = setInterval(() => setStatus(openStatus(hours, location?.timezone)), 60 * 1000);
        return () => clearInterval(timer);
    }, [hours, location?.timezone]);

    const others = (portal.locations || []).slice(1).filter((l) => l.address || l.name);

    return (
        <div className="portal-info">
            {status && <span className={`portal-status ${status.open ? 'is-open' : 'is-closed'}`}><i aria-hidden="true" />{status.text}</span>}

            <dl className="portal-facts">
                {location?.address && <div>
                    <dt><span className="material-symbols-outlined" aria-hidden="true">location_on</span>Workshop</dt>
                    <dd>{location.address}<a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${portal.display_name} ${location.address}`)}`} target="_blank" rel="noreferrer">Get directions</a></dd>
                </div>}
                {portal.phone && <div>
                    <dt><span className="material-symbols-outlined" aria-hidden="true">call</span>Phone</dt>
                    <dd><a href={`tel:${portal.phone.replace(/[^\d+]/g, '')}`}>{portal.phone}</a></dd>
                </div>}
                {portal.email && <div>
                    <dt><span className="material-symbols-outlined" aria-hidden="true">mail</span>Email</dt>
                    <dd><a href={`mailto:${portal.email}`}>{portal.email}</a></dd>
                </div>}
                {portal.website && <div>
                    <dt><span className="material-symbols-outlined" aria-hidden="true">language</span>Website</dt>
                    <dd><a href={websiteHref(portal.website)} target="_blank" rel="noreferrer">{cleanWebsite(portal.website)}</a></dd>
                </div>}
            </dl>

            {hours && <div className="portal-hours">
                <span className="portal-hours-title">Opening hours</span>
                <ul>{weekRows(hours).map((row) => <li key={row.days} className={row.label === 'Closed' ? 'is-closed' : ''}><span>{row.days}</span><span>{row.label}</span></li>)}</ul>
            </div>}

            {others.length > 0 && <p className="portal-more-locations">Also at {others.map((l) => l.name || l.address).join(', ')}</p>}
        </div>
    );
}
