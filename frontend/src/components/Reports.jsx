import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Sidebar from './Sidebar';
import { API_BASE_URL } from '../config/api';
import MonthReports from './MonthReports';
import { downloadCsv } from '../utils/reportFormat';
import './css/Reports.css';

// One tab for each question a garage asks.
const VIEWS = [
    { id: 'overview', label: 'Overview', icon: 'dashboard' },
    { id: 'income', label: 'Daily income', icon: 'calendar_month' },
    { id: 'cash', label: 'Cash and expenses', icon: 'payments' },
    { id: 'profit', label: 'Profit and loss', icon: 'trending_up' },
    { id: 'jobs', label: 'Jobs', icon: 'directions_car' },
];
const TABS = [
    { id: 'daily', label: 'Daily' },
    { id: 'weekly', label: 'Weekly' },
    { id: 'monthly', label: 'Monthly' },
];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const STATUS_LABEL = (s) => String(s || '').replaceAll('_', ' ').replace(/^\w/, (c) => c.toUpperCase());
const PERIOD_WORD = { daily: 'yesterday', weekly: 'last week', monthly: 'last month' };
const ADMIN_EVENT = {
    GARAGE_ADMIN_ADDED: 'Admin added', GARAGE_ADMIN_REPLACED: 'Admin replaced', GARAGE_ADMIN_DISABLED: 'Admin disabled',
    GARAGE_ADMIN_ENABLED: 'Admin enabled', GARAGE_ADMIN_REMOVED: 'Admin removed', GARAGE_ADMIN_PASSWORD_RESET: 'Password reset',
};

const count = (v) => Number(v || 0).toLocaleString();
const hours = (v) => (v === null || v === undefined ? '—' : Number(v) >= 48 ? `${(Number(v) / 24).toFixed(1)} days` : `${Number(v).toFixed(1)} h`);
const dateText = (v) => (v ? new Date(v).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

// Change against the previous period. `lowerIsBetter` for costs.
function Delta({ now, before, lowerIsBetter, word }) {
    const a = Number(now || 0), b = Number(before || 0);
    if (a === 0 && b === 0) return <span className="rpt-delta flat">No change {word}</span>;
    if (b === 0) return <span className="rpt-delta flat">New {word ? `vs ${word}` : ''}</span>;
    const pct = ((a - b) / Math.abs(b)) * 100;
    const up = pct > 0;
    const good = Math.abs(pct) < 0.5 ? null : (up !== Boolean(lowerIsBetter));
    return <span className={`rpt-delta ${good === null ? 'flat' : good ? 'good' : 'bad'}`}>
        {up ? '▲' : pct < 0 ? '▼' : ''} {Math.abs(pct).toFixed(Math.abs(pct) < 10 ? 1 : 0)}% vs {word}
    </span>;
}

function Bars({ data, valueKey, labelKey, format, height = 140, secondKey, secondLabel, firstLabel }) {
    const max = Math.max(1, ...data.map((d) => Math.max(Number(d[valueKey] || 0), secondKey ? Number(d[secondKey] || 0) : 0)));
    const w = 100 / Math.max(data.length, 1);
    return <div className="rpt-bars">
        {secondKey && <div className="rpt-legend"><span><i className="a" />{firstLabel}</span><span><i className="b" />{secondLabel}</span></div>}
        <svg viewBox={`0 0 100 ${height / 2}`} preserveAspectRatio="none" style={{ height }} role="img" aria-label="Chart">
            {data.map((d, i) => {
                const v1 = Math.max(0, Number(d[valueKey] || 0)), v2 = secondKey ? Math.max(0, Number(d[secondKey] || 0)) : 0;
                const bw = secondKey ? w * 0.32 : w * 0.56;
                const x = i * w + (w - (secondKey ? bw * 2 + w * 0.04 : bw)) / 2;
                const h1 = (v1 / max) * (height / 2 - 2), h2 = (v2 / max) * (height / 2 - 2);
                return <g key={i}>
                    <rect x={x} y={height / 2 - h1} width={bw} height={h1} className="a"><title>{`${d[labelKey]}: ${format(v1)}`}</title></rect>
                    {secondKey && <rect x={x + bw + w * 0.04} y={height / 2 - h2} width={bw} height={h2} className="b"><title>{`${d[labelKey]}: ${format(v2)}`}</title></rect>}
                </g>;
            })}
        </svg>
        <div className="rpt-bar-labels">{data.map((d, i) => <span key={i} style={{ width: `${w}%` }}>{d[labelKey]}</span>)}</div>
    </div>;
}

function Section({ title, kicker, children, empty, link }) {
    return <section className="rpt-section">
        <header><div><span>{kicker}</span><h2>{title}</h2></div>{link}</header>
        {empty ? <p className="rpt-empty">Nothing recorded this period.</p> : children}
    </section>;
}

function Figures({ items }) {
    return <dl className="rpt-figures">{items.map(([label, value, note]) => <div key={label}><dt>{label}</dt><dd>{value}</dd>{note && <small>{note}</small>}</div>)}</dl>;
}

function Table({ head, rows: body, align = [] }) {
    if (!body.length) return null;
    return <div className="rpt-table-wrap"><table className={`rpt-table ${head.length > 4 ? 'stack-table' : ''}`}>
        <thead><tr>{head.map((h, i) => <th key={h} className={align[i] === 'r' ? 'r' : ''}>{h}</th>)}</tr></thead>
        <tbody>{body.map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci} data-label={head[ci]} data-place={ci === 0 ? 'title' : undefined} className={align[ci] === 'r' ? 'r' : ''}>{c}</td>)}</tr>)}</tbody>
    </table></div>;
}

export default function Reports() {
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [params, setParams] = useSearchParams();
    const view = VIEWS.find((v) => v.id === params.get('tab')) || VIEWS[0];
    const overview = view.id === 'overview';
    const [month, setMonth] = useState('');
    const [monthReady, setMonthReady] = useState(false);
    const monthCsv = useRef(null);
    const tabBar = useRef(null);
    // On a phone the row of tabs is wider than the screen: keep the open one in sight.
    useEffect(() => {
        const show = () => { const bar = tabBar.current, on = bar?.querySelector('.on'); if (on) bar.scrollLeft = on.offsetLeft - bar.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2; };
        show(); document.fonts?.ready.then(show);
    }, [view.id]);
    const [showDetails, setShowDetails] = useState(false);
    const [period, setPeriod] = useState('daily');
    const [date, setDate] = useState('');
    const [garage, setGarage] = useState('all');
    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const load = useCallback(async () => {
        setLoading(true); setError('');
        try {
            const qs = new URLSearchParams({ period, garage });
            if (date) qs.set('date', date);
            const res = await fetch(`${API_BASE_URL}/reports?${qs}`);
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || 'The report could not be loaded.');
            setReport(json);
        } catch (e) { setError(e.message); } finally { setLoading(false); }
    }, [period, date, garage]);

    useEffect(() => { if (overview) load(); }, [load, overview]);

    const cur = report?.currency;
    const money = useCallback((v) => {
        if (!cur || cur.mixed) return Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
        const d = Number(cur.decimals ?? 2);
        return `${cur.symbol || cur.code || ''} ${Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })}`.trim();
    }, [cur]);

    const c = report?.current || {};
    const p = report?.previous || {};
    const d = report?.details || {};
    const word = PERIOD_WORD[period];

    const buildCsv = () => {
        if (!report) return [];
        const lines = [['Section', 'Item', 'Value']];
        const add = (s, k, v) => lines.push([s, k, v]);
        add('Report', 'Period', report.period.label); add('Report', 'Garage', report.scope.garage_name);
        [['Revenue (excl. VAT)', 'revenue'], ['VAT', 'vat'], ['Collected', 'collected'], ['Parts revenue', 'parts_revenue'],
            ['Labour revenue', 'labour_revenue'], ['Parts cost', 'parts_cost'], ['Gross profit', 'gross_profit'], ['Expenses', 'expenses'],
            ['Net profit', 'net_profit'], ['Parts bought', 'purchases'], ['Invoices', 'invoices'], ['Jobs opened', 'jobs_opened'],
            ['Jobs completed', 'jobs_completed'], ['Jobs cancelled', 'jobs_cancelled'], ['New customers', 'new_customers'], ['New cars', 'new_cars'],
            ['Bookings made', 'bookings'], ['New staff', 'new_staff'], ['Staff who left', 'staff_left']].forEach(([k, key]) => add('Summary', k, c[key]));
        (d.expenses?.by_category || []).forEach((r) => add('Expenses by category', r.category, r.amount));
        (d.purchases?.suppliers || []).forEach((r) => add('Purchases by supplier', r.supplier, r.cost));
        (d.purchases?.top_parts || []).forEach((r) => add('Top parts bought', `${r.part_name} (${r.sku})`, r.cost));
        (d.sales?.top_services || []).forEach((r) => add('Top services', r.description, r.revenue));
        (d.team?.technicians || []).forEach((r) => add('Team', r.full_name, `${r.jobs_completed} jobs; ${r.labour_hours} h; ${r.revenue}`));
        (report.comparison || []).forEach((g) => add('Garage comparison', g.name, `revenue ${g.revenue}; net ${g.net_profit}; jobs ${g.jobs_completed}`));
        return lines;
    };

    const exportCsv = () => (overview ? downloadCsv(`report-${report.period.type}-${report.period.start}-${report.scope.garage_name}`, buildCsv()) : monthCsv.current?.());
    const canExport = overview ? Boolean(report) && !loading : monthReady;

    const pickTab = (id) => { setPeriod(id); setDate(''); };
    const bookingsByStatus = Object.fromEntries((d.bookings?.by_status || []).map((r) => [r.status, Number(r.bookings)]));
    const bookingsBySource = Object.fromEntries((d.bookings?.by_source || []).map((r) => [r.booked_by, Number(r.bookings)]));
    const weekday = WEEKDAYS.map((label, i) => ({ label, bookings: Number((d.bookings?.by_weekday || []).find((r) => r.dow === i + 1)?.bookings || 0) }));
    const mixed = cur?.mixed;

    return <div className="reports-layout">
        <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        <div className="reports-main">
            <header className="reports-header rpt-no-print">
                <div className="header-left">
                    <button type="button" className="rpt-menu" aria-label="Open navigation" onClick={() => setSidebarOpen(true)}>☰</button>
                    <div><span className="rpt-kicker">Insights</span><h1>Reports</h1></div>
                </div>
                <div className="header-right">
                    <Link className="rpt-btn" aria-label="Expenses" to="/expenses"><span className="material-symbols-outlined">payments</span><span>Expenses</span></Link>
                    <button type="button" className="rpt-btn" aria-label="Export CSV" onClick={exportCsv} disabled={!canExport}><span className="material-symbols-outlined">download</span><span>Export CSV</span></button>
                    <button type="button" className="rpt-btn primary" aria-label="Print or save as PDF" onClick={() => window.print()} disabled={!canExport}><span className="material-symbols-outlined">print</span><span>Print / PDF</span></button>
                </div>
            </header>

            <main className="reports-content">
                <nav ref={tabBar} className="rpt-views rpt-no-print" aria-label="Reports">{VIEWS.map((v) => <button key={v.id} type="button" aria-current={view.id === v.id ? 'page' : undefined} className={view.id === v.id ? 'on' : ''}
                    onClick={() => setParams(v.id === 'overview' ? {} : { tab: v.id })}><span className="material-symbols-outlined">{v.icon}</span>{v.label}</button>)}</nav>
                {!overview ? <MonthReports view={view.id} title={view.label} month={month} setMonth={setMonth} garage={garage} setGarage={setGarage} exportRef={monthCsv} setReady={setMonthReady} /> : <>
                <div className="rpt-controls rpt-no-print">
                    <div className="rpt-tabs" role="tablist">{TABS.map((t) => <button key={t.id} role="tab" aria-selected={period === t.id} className={period === t.id ? 'on' : ''} onClick={() => pickTab(t.id)}>{t.label}</button>)}</div>
                    <div className="rpt-nav">
                        <button type="button" aria-label="Previous period" onClick={() => report && setDate(report.period.prev_date)} disabled={!report}>‹</button>
                        <input type="date" value={date || report?.period.start || ''} max={report?.period.next_date ? undefined : report?.period.through} onChange={(e) => setDate(e.target.value)} aria-label="Report date" />
                        <button type="button" aria-label="Next period" onClick={() => report?.period.next_date && setDate(report.period.next_date)} disabled={!report?.period.next_date}>›</button>
                        {date && <button type="button" className="rpt-link" onClick={() => setDate('')}>Current</button>}
                    </div>
                    {report?.scope.can_choose_garage && <label className="rpt-garage">Garage
                        <select value={garage} onChange={(e) => setGarage(e.target.value)}>
                            <option value="all">All garages (combined)</option>
                            {report.scope.garages.map((g) => <option key={g.garage_id} value={g.garage_id}>{g.name}</option>)}
                        </select></label>}
                </div>

                {error && <div className="rpt-alert" role="alert">{error}</div>}
                {loading && !report ? <div className="rpt-loading">Preparing the report…</div> : report && <article className={`rpt-sheet ${loading ? 'is-loading' : ''}`}>
                    <div className="rpt-letterhead">
                        <div>
                            <span className="rpt-kicker">{TABS.find((t) => t.id === period)?.label} report</span>
                            <h2>{report.company.display_name || 'Company'}</h2>
                            <p>{report.scope.garage_name}{report.scope.garage_phone ? ` · ${report.scope.garage_phone}` : ''}</p>
                        </div>
                        <div className="rpt-period">
                            <strong>{report.period.label}</strong>
                            {report.period.ongoing && <small>So far, up to {dateText(report.period.through)}. Compared with the same days of {word}.</small>}
                            <small>Generated {new Date(report.generated_at).toLocaleString()}</small>
                        </div>
                    </div>
                    {mixed && <div className="rpt-alert soft">These garages use different currencies ({report.currency.codes.join(', ')}), so money totals are not added together here. Choose a single garage, or see the garage comparison below.</div>}

                    <div className="rpt-kpis">
                        {[
                            ['Revenue', money(c.revenue), <Delta now={c.revenue} before={p.revenue} word={word} />, 'Excl. VAT, after discounts'],
                            ['Net profit', money(c.net_profit), <Delta now={c.net_profit} before={p.net_profit} word={word} />, `Gross ${money(c.gross_profit)} − expenses ${money(c.expenses)}`],
                            ['Cars serviced', count(c.jobs_completed), <Delta now={c.jobs_completed} before={p.jobs_completed} word={word} />, `${count(c.jobs_opened)} new jobs opened`],
                            ['New customers', count(c.new_customers), <Delta now={c.new_customers} before={p.new_customers} word={word} />, `${count(c.new_cars)} new cars`],
                            ['Parts bought', money(c.purchases), <Delta now={c.purchases} before={p.purchases} word={word} lowerIsBetter />, `${count(c.units_bought)} units received`],
                            ['Expenses', money(c.expenses), <Delta now={c.expenses} before={p.expenses} word={word} lowerIsBetter />, `${(d.expenses?.by_category || []).length} categories`],
                        ].map(([label, value, delta, note]) => <div key={label} className="rpt-kpi"><span>{label}</span><strong>{mixed && !['Cars serviced', 'New customers'].includes(label) ? '—' : value}</strong>{delta}<small>{note}</small></div>)}
                    </div>

                    {report.comparison && <Section kicker="All garages" title="Garage comparison">
                        <Table head={['Garage', 'Revenue', 'Gross profit', 'Expenses', 'Net profit', 'Jobs done', 'New customers', 'Open jobs']} align={['', 'r', 'r', 'r', 'r', 'r', 'r', 'r']}
                            rows={report.comparison.map((g) => {
                                const m = (v) => `${g.currency_symbol || ''} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`.trim();
                                const best = (key) => Math.max(...report.comparison.map((x) => Number(x[key] || 0)));
                                const mark = (key, text) => (Number(g[key]) > 0 && Number(g[key]) === best(key) && report.comparison.length > 1 ? <b className="rpt-best">{text}</b> : text);
                                return [g.name, mark('revenue', m(g.revenue)), mark('gross_profit', m(g.gross_profit)), m(g.expenses), mark('net_profit', m(g.net_profit)),
                                    mark('jobs_completed', count(g.jobs_completed)), mark('new_customers', count(g.new_customers)), count(g.open_jobs)];
                            })} />
                        <p className="rpt-note">Highest figure in each column is in bold. Customers are shared across garages, so a customer who visited two garages counts once in the combined total.</p>
                    </Section>}

                    {report.trend && <Section kicker="Last 6 months" title="Revenue and net profit">
                        <Bars data={report.trend.map((t) => ({ ...t, label: new Date(`${t.month}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short' }) }))}
                            valueKey="revenue" secondKey="net_profit" labelKey="label" format={money} firstLabel="Revenue" secondLabel="Net profit" />
                    </Section>}

                    <div className="rpt-details-toggle rpt-no-print"><button type="button" className="rpt-btn" aria-expanded={showDetails} onClick={() => setShowDetails(!showDetails)}>
                        <span className="material-symbols-outlined">{showDetails ? 'expand_less' : 'expand_more'}</span>{showDetails ? 'Hide the details' : 'Show the details'}</button></div>
                    {showDetails && <>
                    <div className="rpt-grid">
                        <Section kicker="Sells" title="Sales" empty={!c.invoices && !c.collected}>
                            <Figures items={[
                                ['Invoices issued', count(c.invoices)], ['Invoiced (incl. VAT)', money(c.invoiced)], ['VAT charged', money(c.vat)],
                                ['Collected', money(c.collected), 'Payments received this period'], ['Labour', money(c.labour_revenue)], ['Parts', money(c.parts_revenue)],
                                ['Average invoice', money(c.invoices ? c.revenue / c.invoices : 0)], ['Referral discounts', money(c.discounts)],
                            ]} />
                            <Table head={['Top services', 'Times', 'Revenue']} align={['', 'r', 'r']} rows={(d.sales?.top_services || []).map((r) => [r.description || '—', count(r.times), money(r.revenue)])} />
                        </Section>

                        <Section kicker="Margins" title="Profit" empty={!c.revenue && !c.expenses}>
                            <Figures items={[
                                ['Revenue (excl. VAT)', money(c.revenue)], ['Cost of parts used', money(c.parts_cost)],
                                ['Gross profit', money(c.gross_profit), c.gross_margin === null ? '' : `${(c.gross_margin * 100).toFixed(1)}% margin`],
                                ['Expenses', money(c.expenses)], ['Net profit', money(c.net_profit), c.revenue ? `${((c.net_profit / c.revenue) * 100).toFixed(1)}% of revenue` : ''],
                            ]} />
                            <p className="rpt-note">Wages count once they are recorded as expenses (Salaries and wages).</p>
                        </Section>

                        <Section kicker="Buys" title="Purchases" empty={!c.purchases}>
                            <Figures items={[['Spent on parts', money(c.purchases)], ['Units received', count(c.units_bought)], ['Price changes', count(d.purchases?.price_changes)]]} />
                            <Table head={['Supplier', 'Deliveries', 'Cost']} align={['', 'r', 'r']} rows={(d.purchases?.suppliers || []).map((r) => [r.supplier, count(r.deliveries), money(r.cost)])} />
                            <Table head={['Top parts bought', 'Qty', 'Cost']} align={['', 'r', 'r']} rows={(d.purchases?.top_parts || []).map((r) => [`${r.part_name} · ${r.sku}`, count(r.quantity), money(r.cost)])} />
                        </Section>

                        <Section kicker="Running costs" title="Expenses" empty={!c.expenses} link={<Link className="rpt-link rpt-no-print" to="/expenses">Record expenses →</Link>}>
                            <Table head={['Category', 'Entries', 'Amount', 'Share']} align={['', 'r', 'r', 'r']} rows={(d.expenses?.by_category || []).map((r) => [r.category, count(r.entries), money(r.amount), `${((Number(r.amount) / (c.expenses || 1)) * 100).toFixed(0)}%`])} />
                            <Table head={['Largest expenses', 'Date', 'Amount']} align={['', '', 'r']} rows={(d.expenses?.largest || []).slice(0, 5).map((r) => [`${r.category}${r.description ? ` · ${r.description}` : ''}${report.scope.combined ? ` · ${r.garage}` : ''}`, dateText(r.expense_date), money(r.amount)])} />
                        </Section>

                        <Section kicker="Workshop" title="Services and work orders">
                            <Figures items={[
                                ['Jobs opened', count(c.jobs_opened)], ['Jobs completed', count(c.jobs_completed)], ['Jobs cancelled', count(c.jobs_cancelled)],
                                ['Average turnaround', hours(d.services?.avg_turnaround_hours), 'Check-in to completed'], ['Labour hours billed', count(c.labour_hours)],
                            ]} />
                            <Table head={['Open now', 'Jobs']} align={['', 'r']} rows={(d.services?.open_by_status || []).map((r) => [STATUS_LABEL(r.status), count(r.jobs)])} />
                            {d.services?.open_aging && <p className="rpt-note">Open jobs by age: {count(d.services.open_aging.under_2_days)} under 2 days, {count(d.services.open_aging.days_2_to_7)} from 2 to 7 days, {count(d.services.open_aging.over_7_days)} over 7 days.</p>}
                        </Section>

                        <Section kicker="Incoming" title="Cars and customers">
                            <Figures items={[
                                ['New customers', count(c.new_customers)], ['New cars', count(c.new_cars)], ['Customers served', count(d.customers?.served)],
                                ['Returning customers', count(d.customers?.returning), d.customers?.served ? `${Math.round((d.customers.returning / d.customers.served) * 100)}% of those served` : ''],
                                ['Cars removed by customers', count(d.customers?.cars_removed)],
                            ]} />
                            <Table head={['Makes and models in', 'Jobs']} align={['', 'r']} rows={(d.customers?.top_makes || []).map((r) => [`${r.make} ${r.model}`, count(r.jobs)])} />
                            {d.top_customers && <Table head={['Top customers', 'Phone', 'Invoices', 'Spent']} align={['', '', 'r', 'r']} rows={d.top_customers.map((r) => [r.full_name, r.phone_number || '—', count(r.invoices), money(r.spent)])} />}
                        </Section>

                        <Section kicker="Appointments" title="Bookings">
                            <Figures items={[
                                ['Bookings made', count(c.bookings)], ['By customers online', count(bookingsBySource.customer)], ['By the garage', count((bookingsBySource.admin || 0) + (bookingsBySource.staff || 0))],
                                ['Kept (in bay or done)', count((bookingsByStatus.in_bay || 0) + (bookingsByStatus.completed || 0))], ['Cancelled', count(bookingsByStatus.cancelled)], ['No-shows', count(bookingsByStatus.no_show)],
                            ]} />
                            {period !== 'daily' && weekday.some((w) => w.bookings) && <><h3 className="rpt-sub">Busiest days</h3><Bars data={weekday} valueKey="bookings" labelKey="label" format={count} height={100} /></>}
                            {d.next_day_bookings && <Table head={['Booked for the next day', 'Car', 'Customer']} rows={d.next_day_bookings.map((r) => [`${String(r.start_time).slice(0, 5)}–${String(r.end_time).slice(0, 5)} · ${r.bay_id}`, `${r.make || ''} ${r.model || ''} ${r.license_plate ? `· ${r.license_plate}` : ''}`, r.full_name || '—'])} />}
                        </Section>

                        <Section kicker="People" title="Team">
                            <Figures items={[['Active staff', count(d.team?.active_staff)], ['Joined', count(c.new_staff)], ['Left', count(c.staff_left)]]} />
                            <Table head={['Technician', 'Jobs done', 'Labour h', 'Revenue']} align={['', 'r', 'r', 'r']} rows={(d.team?.technicians || []).filter((t) => Number(t.jobs_completed) || Number(t.revenue)).map((r) => [`${r.full_name} · ${r.role}`, count(r.jobs_completed), count(r.labour_hours), money(r.revenue)])} />
                            {[...(d.team?.joined || []).map((r) => [r.full_name, r.role, `Joined ${dateText(r.created_at)}`]), ...(d.team?.left || []).map((r) => [r.full_name, r.role, `Left ${dateText(r.left_at)}`])].length > 0 &&
                                <Table head={['Staff changes', 'Role', 'When']} rows={[...(d.team?.joined || []).map((r) => [r.full_name, r.role, `Joined ${dateText(r.created_at)}`]), ...(d.team?.left || []).map((r) => [r.full_name, r.role, `Left ${dateText(r.left_at)}`])]} />}
                        </Section>

                        <Section kicker="Stock" title="Inventory health">
                            <Figures items={[
                                ['Stock value (at cost)', money(d.inventory?.stock_value), 'As of now'], ['Part types', count(d.inventory?.part_types)],
                                ['Low stock', count(d.inventory?.low_stock)], ['Out of stock', count(d.inventory?.out_of_stock)],
                            ]} />
                            <Table head={['Needs reordering', 'In stock', 'Reorder at']} align={['', 'r', 'r']} rows={(d.inventory?.low_stock_items || []).map((r) => [`${r.part_name} · ${r.sku}`, count(r.stock_quantity), count(r.reorder_threshold)])} />
                            <Table head={['Not used in 60 days', 'In stock', 'Value']} align={['', 'r', 'r']} rows={(d.inventory?.slow_movers || []).map((r) => [`${r.part_name} · ${r.sku}`, count(r.stock_quantity), money(r.value)])} />
                        </Section>

                        <Section kicker="Access" title="Admins and security" empty={!(d.admins?.events || []).length}>
                            <Table head={['When', 'Change', 'Admin']} rows={(d.admins?.events || []).map((r) => [new Date(r.created_at).toLocaleString(), ADMIN_EVENT[r.event_type] || r.event_type, r.admin_name || r.admin_login || '—'])} />
                        </Section>

                        <Section kicker="Word of mouth" title="Referrals" empty={!Number(d.referrals?.new_referrals) && !Number(d.referrals?.confirmed) && !d.referrals?.rewards_issued}>
                            <Figures items={[['New referrals', count(d.referrals?.new_referrals)], ['Confirmed', count(d.referrals?.confirmed)], ['Rewards issued', count(d.referrals?.rewards_issued)], ['Rewards used', count(d.referrals?.rewards_redeemed)]]} />
                        </Section>
                    </div>

                    {d.revenue_by_week && d.revenue_by_week.length > 0 && <Section kicker="This month" title="Revenue by week">
                        <Table head={['Week starting', 'Invoices', 'Revenue']} align={['', 'r', 'r']} rows={d.revenue_by_week.map((r) => [dateText(r.week_start), count(r.invoices), money(r.revenue)])} />
                    </Section>}
                    </>}

                    <footer className="rpt-footer">
                        <span>{report.company.legal_name || report.company.display_name}{report.company.vat_number ? ` · VAT ${report.company.vat_number}` : ''}{report.company.cr_number ? ` · CR ${report.company.cr_number}` : ''}</span>
                        <span>Times in {report.period.timezone}. Weeks run Monday to Sunday. Figures exclude cancelled invoices.</span>
                    </footer>
                </article>}
                </>}
            </main>
        </div>
    </div>;
}
