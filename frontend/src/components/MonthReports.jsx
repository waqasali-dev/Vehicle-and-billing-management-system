import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { API_BASE_URL } from '../config/api';
import { PAYMENT_METHODS, methodLabel } from './PaymentDialog';
import { dayText, downloadCsv, moneyFor, plural } from '../utils/reportFormat';
import './css/MonthReports.css';

const WAYS = [...PAYMENT_METHODS.map((m) => ({ id: m.id, label: m.label })), { id: 'unknown', label: 'Not recorded' }];
const STATUS = {
    received: 'Received', scheduled: 'Booked in', diagnosed: 'Waiting for approval', approved: 'Approved', in_progress: 'Being repaired',
    quality_check: 'Final check', ready: 'Ready to collect', completed: 'Delivered', cancelled: 'Cancelled',
};
const GROUPS = { bills: 'Rent and bills', people: 'Staff pay', other: 'Other costs' };
const shortDay = (d) => dayText(d, { day: 'numeric', month: 'short' });

// One sentence that says how the month compares with the one before.
const compare = (now, before, month, money) => {
    if (before <= 0) return '';
    const diff = now - before;
    const than = month.ongoing ? `the same days of ${month.previous_label}` : month.previous_label;
    if (Math.abs(diff) < before * 0.005) return `About the same as ${than}.`;
    return `${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than ${than}.`;
};

function Headline({ label, value, tone, children }) {
    return <div className="mr-headline"><span>{label}</span><strong className={tone}>{value}</strong>{children && <p>{children}</p>}</div>;
}

// What an admin still has to enter before the month's numbers are complete.
function StillMissing({ todo, money }) {
    const owner = todo.scope.can_choose_garage, month = todo.month.label;
    if (!todo.items.length) return <p className="mr-done rpt-no-print"><span className="material-symbols-outlined">check_circle</span>Nothing is missing for {month}.</p>;
    const jobs = (list) => <div>{list.slice(0, 8).map((x, i) => (owner ? <span key={i}>{x.label} ({x.id})</span> : <Link key={i} to={`/work-orders/${x.id}`}>{x.label} ({x.id})</Link>))}{list.length > 8 && <span>and {list.length - 8} more</span>}</div>;
    const line = {
        payment: (x) => <>{plural(x.count, 'paid invoice')} ({money(x.amount)}) {x.count === 1 ? 'does' : 'do'} not say how the customer paid, so cash and bank are too low. {owner ? 'The garage admin can add it on the Invoices page.' : <Link to="/invoices?status=unrecorded">Add it</Link>}</>,
        invoice: (x) => <>{plural(x.count, 'finished job')} {x.count === 1 ? 'has' : 'have'} no invoice, so {x.count === 1 ? 'it is' : 'they are'} not in the sales. {jobs(x.list)}</>,
        cost: (x) => <>{plural(x.count, 'part')} on invoices {x.count === 1 ? 'has' : 'have'} no cost, so the profit looks too high. {jobs(x.list)}</>,
        stock: (x) => <>Used parts with a cost of 0 in Inventory: {x.list.map((p) => p.label).join(', ')}. {!owner && <Link to="/inventory">Correct the cost</Link>}</>,
        regular: (x) => <>{x.category}: recorded last month, not yet for {month}. <Link to="/expenses?new=1">Record it</Link></>,
        cash: (x) => <>The cash in the box at the start is not set{owner ? ` for ${x.list.map((g) => g.label).join(', ')}` : ''}. {owner ? 'Choose the garage, then enter it under Cash and expenses.' : <Link to="/reports?tab=cash">Enter it once</Link>}</>,
    };
    return <details className="mr-todo rpt-no-print"><summary><span className="material-symbols-outlined">edit_note</span>{plural(todo.items.length, 'thing')} still to fill in for {month}<span className="material-symbols-outlined more">expand_more</span></summary>
        <ul>{todo.items.map((x, i) => <li key={i}>{line[x.id](x)}</li>)}</ul></details>;
}

// ---- Daily income ----------------------------------------------------------
function Income({ r, money }) {
    const t = r.totals;
    const [open, setOpen] = useState([...r.days].reverse().find((d) => d.received || d.unpaid)?.day);
    const max = Math.max(1, ...r.days.map((d) => d.received + d.unpaid));
    const ways = WAYS.filter((w) => w.id !== 'unknown' || t.unknown);
    return <>
        <Headline label={`Money received in ${r.month.label}${r.month.ongoing ? ' so far' : ''}`} value={money(t.received)}>{compare(t.received, r.previous.received, r.month, money)}</Headline>
        {t.received > 0 && <div className="mr-split" aria-hidden="true">{ways.map((w) => t[w.id] > 0 && <i key={w.id} className={w.id} style={{ flexGrow: t[w.id] }} />)}</div>}
        <div className="mr-tiles">
            {ways.map((w) => <div key={w.id} className={`mr-tile ${w.id}`}><span><i />{w.label}</span><strong>{money(t[w.id])}</strong><small>{t.received ? `${Math.round((t[w.id] / t.received) * 100)}% of the money received` : 'Nothing yet'}</small></div>)}
            <div className="mr-tile unpaid"><span><i />Not paid yet</span><strong>{money(t.unpaid)}</strong><small>{plural(t.unpaid_count, 'invoice')} this month{r.older_unpaid.invoices ? `, and ${money(r.older_unpaid.amount)} from before` : ''}</small></div>
        </div>

        <h2 className="mr-h2">Day by day</h2>
        <p className="mr-hint rpt-no-print">Press a day to see who paid and how.</p>
        <ul className="mr-days rpt-no-print">
            {[...r.days].reverse().map((d) => {
                const quiet = !d.received && !d.unpaid, on = open === d.day;
                return <li key={d.day} className={`${quiet ? 'quiet' : ''} ${on ? 'on' : ''}`}>
                    <button type="button" disabled={quiet} aria-expanded={quiet ? undefined : on} onClick={() => setOpen(on ? null : d.day)}>
                        <b>{d.day === r.month.today ? 'Today' : dayText(d.day)}</b>
                        {quiet ? <span className="none">No payments</span> : <>
                            <span className="bar" aria-hidden="true">{[...WAYS.map((w) => w.id), 'unpaid'].map((k) => d[k] > 0 && <i key={k} className={k} style={{ width: `${(d[k] / max) * 100}%` }} />)}</span>
                            <span className="sum"><strong>{money(d.received)}</strong>{d.unpaid > 0 && <small>{money(d.unpaid)} not paid</small>}</span>
                            <span className="material-symbols-outlined">{on ? 'expand_less' : 'expand_more'}</span></>}
                    </button>
                    {on && !quiet && <div className="mr-day-open">
                        {d.received > 0 && <div className="mr-two">
                            <dl><dt>How it was paid</dt>{WAYS.filter((w) => d[w.id] > 0).map((w) => <dd key={w.id}><span>{w.label}</span><b>{money(d[w.id])}</b></dd>)}</dl>
                            <dl><dt>What it was for</dt><dd><span>Labour</span><b>{money(d.labour)}</b></dd><dd><span>Parts</span><b>{money(d.parts)}</b></dd>{d.vat > 0 && <dd><span>VAT</span><b>{money(d.vat)}</b></dd>}{d.discount > 0 && <dd><span>Discount given</span><b>{money(-d.discount)}</b></dd>}</dl>
                        </div>}
                        <ul className="mr-lines">{r.invoices.filter((i) => i.day === d.day).map((i) => <li key={i.invoice_id}>
                            <div><b>{i.customer}</b><small>{i.car} · {i.plate}{r.scope.combined ? ` · ${i.garage}` : ''}</small></div>
                            <span className={`mr-tag ${i.paid ? i.payment_method || 'unknown' : 'unpaid'}`}>{i.paid ? methodLabel(i.payment_method) : 'Not paid yet'}</span><strong>{money(i.total)}</strong></li>)}</ul>
                    </div>}
                </li>;
            })}
        </ul>
        <table className="rpt-table mr-print"><thead><tr><th>Day</th>{ways.map((w) => <th key={w.id} className="r">{w.label}</th>)}<th className="r">Received</th><th className="r">Not paid yet</th></tr></thead>
            <tbody>{r.days.map((d) => <tr key={d.day}><td>{dayText(d.day)}</td>{ways.map((w) => <td key={w.id} className="r">{d[w.id] ? money(d[w.id]) : '–'}</td>)}<td className="r"><b>{d.received ? money(d.received) : '–'}</b></td><td className="r">{d.unpaid ? money(d.unpaid) : '–'}</td></tr>)}
                <tr className="mr-sum"><td>Total</td>{ways.map((w) => <td key={w.id} className="r">{money(t[w.id])}</td>)}<td className="r">{money(t.received)}</td><td className="r">{money(t.unpaid)}</td></tr></tbody></table>
        <p className="rpt-note">A payment counts on the day the customer paid. Amounts include VAT. “Not paid yet” sits on the day the invoice was made.</p>
    </>;
}

// A number the garage sets itself, saved from inside the report.
function SetupForm({ fields, garageId, onSaved, onCancel }) {
    const [values, setValues] = useState(Object.fromEntries(fields.map((f) => [f.name, f.value ?? ''])));
    const [state, setState] = useState({});
    const save = async (e) => {
        e.preventDefault(); setState({ saving: true });
        try {
            const res = await fetch(`${API_BASE_URL}/reports/setup`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...values, garage_id: garageId }) });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || 'That could not be saved.');
            onSaved();
        } catch (err) { setState({ error: err.message }); }
    };
    return <form className="mr-setup rpt-no-print" onSubmit={save}>
        {fields.map((f) => <label key={f.name}>{f.label}<input type={f.type} {...(f.type === 'number' ? { step: 'any', min: 0, inputMode: 'decimal' } : { max: f.max })} value={values[f.name]} required={!f.optional} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} /></label>)}
        <div><button className="rpt-btn primary" disabled={state.saving}>{state.saving ? 'Saving…' : 'Save'}</button>{onCancel && <button type="button" className="rpt-btn" onClick={onCancel}>Cancel</button>}</div>
        {state.error && <p role="alert">{state.error}</p>}
    </form>;
}

// ---- Cash and expenses -----------------------------------------------------
function Cash({ r, money, reload }) {
    const b = r.box;
    const [editing, setEditing] = useState(false);
    const [open, setOpen] = useState(null);
    const [only, setOnly] = useState('all');
    const [showAll, setShowAll] = useState(false);
    const one = !r.scope.combined;
    const known = b.opening !== null;
    const startsLater = !known && one && b.missing[0]?.start_month;
    const asking = one && (editing || (!known && !startsLater));
    const steps = [
        known && { label: `In the box on 1 ${r.month.label.split(' ')[0]}`, value: b.opening, kind: 'start' },
        { label: 'Cash from customers', value: b.received, kind: 'in' },
        b.added > 0 && { label: 'Cash added to the box', value: b.added, kind: 'in' },
        { label: 'Spent on expenses', value: b.expenses, kind: 'out' },
        b.stock > 0 && { label: 'Parts bought', value: b.stock, kind: 'out' },
        b.to_bank > 0 && { label: 'Moved to the bank', value: b.to_bank, kind: 'out' },
    ].filter(Boolean);
    const key = only === 'all' ? 'total' : only;
    const cats = r.categories.filter((c) => c[key] > 0).sort((x, y) => y[key] - x[key]);
    const max = Math.max(1, ...cats.map((c) => c[key]));
    const line = (e) => [e.vendor, e.description, e.reference && `No. ${e.reference}`, !one && e.garage].filter(Boolean).join(' · ') || 'No note';
    const end = known ? b.closing : b.change;
    return <>
        <div className="mr-cash">
            <section>
                <h2 className="mr-h2">The cash box</h2>
                <ol className="mr-ladder">
                    {steps.map((s) => <li key={s.label} className={s.kind}><span>{s.label}</span><b>{{ in: '+ ', out: '− ' }[s.kind]}{money(s.value)}</b></li>)}
                    <li className="end"><span>{!known ? 'Change in cash this month' : r.month.ongoing ? 'Should be in the box now' : 'Left at the end of the month'}</span><strong className={end < 0 ? 'bad' : ''}>{money(end)}</strong></li>
                </ol>
                {known && one && !editing && <p className="rpt-note rpt-no-print">Count the box. If it does not match, an entry is missing. <button type="button" className="rpt-link" onClick={() => setEditing(true)}>Change the starting cash</button></p>}
                {!known && !one && <p className="rpt-note">To see what should be in the box, choose one garage and enter its starting cash. Still missing: {b.missing.map((m) => m.name).join(', ')}.</p>}
                {startsLater && !editing && <p className="rpt-note">The cash box is counted from {dayText(`${startsLater}-01`, { month: 'long', year: 'numeric' })}. <button type="button" className="rpt-link rpt-no-print" onClick={() => setEditing(true)}>Change this</button></p>}
                {asking && <div className="mr-ask rpt-no-print">
                    <b>How much cash was in the box at the start of the month?</b><p>Enter it once. From then on the app works out the balance for you.</p>
                    <SetupForm garageId={r.scope.garage_id} onSaved={() => { setEditing(false); reload(); }} onCancel={editing ? () => setEditing(false) : undefined}
                        fields={[{ name: 'cash_start_month', label: 'Start of', type: 'month', value: r.setup?.cash_start_month || r.month.id, max: r.month.today.slice(0, 7) }, { name: 'cash_start_amount', label: 'Cash in the box', type: 'number', value: r.setup?.cash_start_amount }]} /></div>}
            </section>
            <section>
                <div className="mr-row"><h2 className="mr-h2">Where the money went</h2><Link className="rpt-btn rpt-no-print" to="/expenses?new=1"><span className="material-symbols-outlined">add</span>Record</Link></div>
                <div className="rpt-tabs mr-mini rpt-no-print">{[['all', 'Everything'], ['cash', 'Paid in cash'], ['other', 'Paid by bank']].map(([id, label]) => <button key={id} type="button" aria-pressed={only === id} className={only === id ? 'on' : ''} onClick={() => setOnly(id)}>{label}</button>)}</div>
                <p className="mr-total"><strong>{money(r.spent[key])}</strong> spent on expenses{{ all: '', cash: ' in cash', other: ' by bank' }[only]}</p>
                {!cats.length && <p className="rpt-empty">No expenses recorded here for {r.month.label}.</p>}
                <ul className="mr-bars">{cats.map((c) => <li key={c.category}>
                    <button type="button" aria-expanded={open === c.category} onClick={() => setOpen(open === c.category ? null : c.category)}>
                        <span>{c.category}</span><b>{money(c[key])}</b><i style={{ width: `${Math.max(1.5, (c[key] / max) * 100)}%` }} /></button>
                    {open === c.category && <ul className="mr-lines">{r.entries.filter((e) => e.entry_type === 'expense' && e.category === c.category && (only === 'all' || e.cash === (only === 'cash'))).map((e) => <li key={e.expense_id}><div><b>{line(e)}</b><small>{dayText(e.day)} · {e.payment_method || 'Payment not recorded'}</small></div><strong>{money(e.amount)}</strong></li>)}</ul>}
                </li>)}</ul>
            </section>
        </div>
        {r.entries.length > 0 && <>
            <button type="button" className="rpt-btn rpt-no-print mr-more" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? 'Hide the full list' : `Show the full list (${plural(r.entries.length, 'entry', 'entries')})`}</button>
            <div className={`rpt-table-wrap ${showAll ? '' : 'mr-print'}`}><table className="rpt-table stack-table"><thead><tr><th>Date</th><th>What for</th><th>Details</th><th>Paid with</th><th className="r">Amount</th></tr></thead>
                <tbody>{[...r.entries].reverse().map((e) => <tr key={e.expense_id}><td data-label="Date" data-place="top">{shortDay(e.day)}</td><td data-label="What for" data-place="id">{e.category}</td><td data-label="Details" data-place="full">{line(e)}</td><td data-label="Paid with">{e.payment_method || 'Not recorded'}</td><td data-label="Amount" className="r">{e.entry_type === 'cash_in' ? '+ ' : ''}{money(e.amount)}</td></tr>)}</tbody></table></div></>}
    </>;
}

// ---- Profit and loss -------------------------------------------------------
function Profit({ r, money, reload }) {
    const c = r.current;
    const loss = c.net_profit < 0;
    const [open, setOpen] = useState(null);
    const [editing, setEditing] = useState(false);
    const one = !r.scope.combined;
    const part = r.target ? Math.max(0, Math.min(100, (c.net_profit / r.target) * 100)) : 0;
    const sub = (label, value) => (value ? <li className="sub"><span>{label}</span><span>{money(value)}</span></li> : null);
    return <>
        <Headline tone={loss ? 'bad' : 'good'} label={`${loss ? 'Loss' : 'Profit'} in ${r.month.label}${r.month.ongoing ? ' so far' : ''}`} value={money(Math.abs(c.net_profit))}>
            {loss ? 'Costs were higher than sales. ' : c.revenue > 0 ? `You keep ${Math.round((c.net_profit / c.revenue) * 100)} out of every 100 you sell. ` : ''}{!loss && compare(c.net_profit, r.previous.net_profit, r.month, money)}</Headline>
        <div className="mr-cash">
            <section>
                <h2 className="mr-h2">How we got there</h2>
                <ul className="mr-state">
                    <li><span>Sales</span><b>{money(c.revenue)}</b></li>
                    {sub('Labour', c.labour_revenue)}{sub('Parts', c.parts_revenue)}{sub('Other work', c.other_revenue)}{sub('Discounts given', -c.discounts)}
                    <li className="minus"><span>Cost of parts and outside work</span><b>− {money(c.parts_cost)}</b></li>
                    <li className="line"><span>Profit from the work</span><b>{money(c.gross_profit)}</b></li>
                    {r.groups.map((g) => <React.Fragment key={g.id}>
                        <li className="minus">{g.categories.length
                            ? <button type="button" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? null : g.id)}><span>{GROUPS[g.id]}<span className="material-symbols-outlined">{open === g.id ? 'expand_less' : 'expand_more'}</span></span><b>− {money(g.total)}</b></button>
                            : <><span>{GROUPS[g.id]}</span><b>{money(0)}</b></>}</li>
                        {g.categories.map((cat) => <React.Fragment key={cat.category}>
                            <li className={`sub ${open === g.id ? '' : 'mr-print'}`}><span>{cat.category}</span><span>{money(cat.total)}</span></li>
                            {cat.lines.length > 1 && cat.lines.map((l) => <li key={l.label} className={`sub deep ${open === g.id ? '' : 'mr-print'}`}><span>{l.label}</span><span>{money(l.amount)}</span></li>)}</React.Fragment>)}
                    </React.Fragment>)}
                    <li className="end"><span>{loss ? 'Loss' : 'What is left for you'}</span><strong className={loss ? 'bad' : 'good'}>{money(c.net_profit)}</strong></li>
                </ul>
            </section>
            <section>
                <h2 className="mr-h2">Monthly goal</h2>
                {r.target && !editing ? <div className="mr-goal">
                    <p><strong>{money(Math.max(0, c.net_profit))}</strong> of {money(r.target)}</p>
                    <div className="track" role="img" aria-label={`${Math.round(part)} percent of the goal`}><i className={part >= 100 ? 'done' : ''} style={{ width: `${part}%` }} /></div>
                    <p className={part >= 100 ? 'good' : ''}>{part >= 100 ? 'Goal reached.' : `${money(r.target - c.net_profit)} ${r.month.ongoing ? 'to go' : 'short of the goal'}.`}</p>
                    {one && <button type="button" className="rpt-link rpt-no-print" onClick={() => setEditing(true)}>Change the goal</button>}
                </div> : one ? <div className="mr-ask rpt-no-print"><b>What profit do you aim for each month?</b><p>The report then shows how close you are.</p>
                    <SetupForm garageId={r.scope.garage_id} onSaved={() => { setEditing(false); reload(); }} onCancel={editing ? () => setEditing(false) : undefined} fields={[{ name: 'monthly_profit_target', label: 'Monthly goal', type: 'number', value: r.target, optional: editing }]} /></div>
                    : <p className="rpt-empty">Shown when every garage has a goal. Choose one garage to set it.</p>}
                <h2 className="mr-h2">Good to know</h2>
                <ul className="mr-notes">
                    {r.unpaid.invoices > 0 && <li>{plural(r.unpaid.invoices, 'invoice')} from this month ({money(r.unpaid.amount)} with VAT) {r.unpaid.invoices === 1 ? 'is' : 'are'} not paid yet, but already counted as sales here.</li>}
                    <li>Sales are the invoices made this month, without VAT.</li>
                    <li>Parts count as a cost when they are used on a car, not when you buy them.</li>
                    <li>Rent, pay and bills count once you <Link to="/expenses?new=1">record them</Link>.</li>
                </ul>
            </section>
        </div>
    </>;
}

// ---- Jobs ------------------------------------------------------------------
function Jobs({ r, money }) {
    const [filter, setFilter] = useState('month');
    const [search, setSearch] = useState('');
    const [limit, setLimit] = useState(25);
    const tests = {
        month: (j) => !j.earlier, inside: (j) => !['completed', 'cancelled', 'scheduled'].includes(j.status),
        delivered: (j) => j.delivered?.startsWith(r.month.id), unpaid: (j) => j.unpaid,
    };
    const owed = r.jobs.filter(tests.unpaid).reduce((s, j) => s + (j.amount || 0), 0);
    const tiles = [['month', 'New jobs', 'opened this month'], ['inside', 'In the garage now', 'not delivered yet'], ['delivered', 'Delivered', 'this month'], ['unpaid', 'Not paid yet', money(owed)]];
    const q = search.trim().toLowerCase();
    const list = r.jobs.filter(tests[filter]).filter((j) => !q || [j.work_order_id, j.invoice_id, j.car, j.plate, j.customer, j.phone, j.request].some((v) => String(v || '').toLowerCase().includes(q)));
    return <>
        <div className="mr-tiles mr-filters" role="group" aria-label="Show">{tiles.map(([id, label, note]) => <button key={id} type="button" aria-pressed={filter === id} className={`mr-tile ${filter === id ? 'on' : ''}`} onClick={() => { setFilter(id); setLimit(25); }}>
            <span>{label}</span><strong>{r.jobs.filter(tests[id]).length}</strong><small>{note}</small></button>)}</div>
        <input className="mr-search rpt-no-print" type="search" placeholder="Find a car, plate, customer or phone" aria-label="Find a job" value={search} onChange={(e) => setSearch(e.target.value)} />
        {!list.length ? <p className="rpt-empty">No jobs to show.</p> : <div className="rpt-table-wrap"><table className="rpt-table stack-table mr-jobs"><thead><tr><th>Received</th><th>Car</th><th>Customer</th><th>Asked for</th><th>Status</th><th className="r">Amount</th><th>Payment</th><th>Delivered</th></tr></thead>
            <tbody>{list.map((j, i) => <tr key={j.work_order_id} className={i >= limit ? 'mr-print' : ''}>
                <td data-label="Received">{shortDay(j.received)}<small>{r.scope.can_choose_garage ? j.work_order_id : <Link to={`/work-orders/${j.work_order_id}`}>{j.work_order_id}</Link>}</small></td>
                <td data-label="Car" data-place="id"><b>{j.car}</b><small>{j.plate}</small></td>
                <td data-label="Customer">{j.customer}<small>{j.phone}{r.scope.combined ? ` · ${j.garage}` : ''}</small></td>
                <td data-label="Asked for" data-place="full">{j.request || '—'}</td>
                <td data-label="Status" data-place="top"><span className={`mr-tag s-${j.status}`}>{STATUS[j.status] || j.status}</span></td>
                <td data-label="Amount" className={`r ${j.amount === null ? 'none' : ''}`}>{j.amount === null ? '—' : money(j.amount)}</td>
                <td data-label="Payment" className={j.paid || j.unpaid ? '' : 'none'}>{j.paid ? methodLabel(j.payment_method) : j.unpaid ? <span className="mr-tag unpaid">Not paid yet</span> : '—'}</td>
                <td data-label="Delivered" className={j.delivered ? '' : 'none'}>{j.delivered ? shortDay(j.delivered) : '—'}</td></tr>)}</tbody></table></div>}
        {list.length > limit && <button type="button" className="rpt-btn rpt-no-print mr-more" onClick={() => setLimit(limit + 50)}>Show more ({list.length - limit} left)</button>}
    </>;
}

// ---- CSV, one layout for each tab -----------------------------------------
const csvFor = (view, r) => {
    const head = [[r.company.display_name || '', r.scope.garage_name, r.month.label, r.currency.code || ''], []];
    const t = r.totals, b = r.box, c = r.current;
    if (view === 'income') return [...head, ['Day', 'Cash', 'Bank card', 'Bank transfer', 'Not recorded', 'Received', 'Not paid yet', 'Labour', 'Parts', 'VAT', 'Discount'],
        ...[...r.days, { ...t, day: 'Total' }].map((d) => [d.day, d.cash, d.bank, d.transfer, d.unknown, d.received, d.unpaid, d.labour, d.parts, d.vat, d.discount])];
    if (view === 'cash') return [...head, ['Date', 'What for', 'Paid to', 'Note', 'Receipt number', 'Paid with', 'Amount'], ...[...r.entries].reverse().map((e) => [e.day, e.category, e.vendor, e.description, e.reference, e.payment_method, e.amount]), [],
        ['Cash at the start', b.opening ?? 'Not set'], ['Cash from customers', b.received], ['Cash added', b.added], ['Cash expenses', b.expenses], ['Parts for stock (cash)', b.stock], ['Moved to the bank', b.to_bank], ['Cash at the end', b.closing ?? 'Not set'], [],
        ...r.categories.map((x) => [x.category, x.total])];
    if (view === 'profit') return [...head, ['Sales', c.revenue], ['Labour', c.labour_revenue], ['Parts', c.parts_revenue], ['Discounts', c.discounts], ['Cost of parts and outside work', c.parts_cost], ['Profit from the work', c.gross_profit],
        ...r.groups.flatMap((g) => [[GROUPS[g.id], g.total], ...g.categories.flatMap((x) => [['', x.category, x.total], ...x.lines.map((l) => ['', '', l.label, l.amount])])]), ['Net profit', c.net_profit], ['Monthly goal', r.target ?? 'Not set']];
    return [...head, ['Received', 'Job', 'Car', 'Plate', 'Customer', 'Phone', 'Asked for', 'Status', 'Amount', 'Payment', 'Delivered', 'Invoice', 'Garage'],
        ...r.jobs.map((j) => [j.received, j.work_order_id, j.car, j.plate, j.customer, j.phone && ` ${j.phone}`, j.request, STATUS[j.status] || j.status, j.amount, j.paid ? methodLabel(j.payment_method) : j.unpaid ? 'Not paid yet' : '', j.delivered, j.invoice_id, j.garage])];
};

const VIEWS = { income: Income, cash: Cash, profit: Profit, jobs: Jobs };

// The shell the four month reports share: month, garage, letterhead.
export default function MonthReports({ view, title, month, setMonth, garage, setGarage, exportRef, setReady }) {
    const [report, setReport] = useState(null);
    const [error, setError] = useState('');
    const [tick, setTick] = useState(0);
    const reload = useCallback(() => setTick((n) => n + 1), []);
    const asked = `${view}|${month}|${garage}`;

    useEffect(() => {
        const stop = new AbortController();
        setError('');
        (async () => {
            try {
                const qs = new URLSearchParams({ garage, ...(month ? { month } : {}) });
                const res = await fetch(`${API_BASE_URL}/reports/${view}?${qs}`, { signal: stop.signal });
                const json = await res.json();
                if (!res.ok) throw new Error(json.error || 'The report could not be loaded.');
                if (!stop.signal.aborted) setReport({ ...json, view, asked });
            } catch (e) { if (!stop.signal.aborted) setError(e.message); }
        })();
        return () => stop.abort();
    }, [view, month, garage, asked, tick]);

    // Filled in separately, so a report never waits for it.
    const [todo, setTodo] = useState(null);
    useEffect(() => {
        let live = true; setTodo(null);
        const qs = new URLSearchParams({ garage, ...(month ? { month } : {}) });
        fetch(`${API_BASE_URL}/reports/missing?${qs}`).then((res) => (res.ok ? res.json() : null)).then((json) => { if (live) setTodo(json); }).catch(() => {});
        return () => { live = false; };
    }, [month, garage, tick]);

    const r = report?.view === view ? report : null;
    const stale = r && r.asked !== asked;
    const money = useMemo(() => moneyFor(report?.currency), [report]);
    const usable = Boolean(r && !r.currency.mixed && !stale && !error);
    useEffect(() => {
        exportRef.current = usable ? () => downloadCsv(`${title}-${r.month.id}-${r.scope.garage_name}`, csvFor(view, r)) : null;
        setReady(usable);
    }, [usable, r, view, title, exportRef, setReady]);

    const m = report?.month;
    const View = VIEWS[view];
    return <>
        <div className="rpt-controls rpt-no-print">
            <div className="rpt-nav">
                <button type="button" aria-label="Month before" disabled={!m} onClick={() => setMonth(m.previous)}>‹</button>
                <input type="month" aria-label="Month" value={month || m?.id || ''} max={m?.today.slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
                <button type="button" aria-label="Month after" disabled={!m?.next} onClick={() => setMonth(m.next)}>›</button>
            </div>
            {report?.scope.can_choose_garage && <label className="rpt-garage">Garage<select value={garage} onChange={(e) => setGarage(e.target.value)}><option value="all">All garages together</option>{report.scope.garages.map((g) => <option key={g.garage_id} value={g.garage_id}>{g.name}</option>)}</select></label>}
        </div>
        {error && <div className="rpt-alert" role="alert">{error}</div>}
        {!r ? !error && <div className="rpt-loading">Preparing the report…</div> : <article className={`rpt-sheet mr ${stale && !error ? 'is-loading' : ''}`}>
            <div className="mr-letterhead"><div><b>{r.company.display_name}</b>{r.scope.garage_name !== r.company.display_name && ` · ${r.scope.garage_name}`}</div><div>{title} · {r.month.label}</div></div>
            {r.currency.mixed ? <p className="rpt-alert soft mr-alert">These garages use different currencies, so their money cannot be added together. Choose one garage above.</p> : <>{todo?.items && <StillMissing todo={todo} money={money} />}<View key={r.asked} r={r} money={money} reload={reload} /></>}
        </article>}
    </>;
}
