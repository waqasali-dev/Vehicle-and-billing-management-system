import React, { useEffect, useRef } from 'react';
import { CARD_FIELDS, DEFAULT_LAYOUT } from './scheduleLayout';

function Choice({ label, name, value, options, onChange }) {
    return (
        <fieldset className="lp-group">
            <legend>{label}</legend>
            <div className="lp-segments">
                {options.map((o) => (
                    <label key={o.id} className={value === o.id ? 'is-on' : ''}>
                        <input type="radio" name={name} checked={value === o.id} onChange={() => onChange({ [name]: o.id })} />
                        {o.label}
                    </label>
                ))}
            </div>
        </fieldset>
    );
}

function Switch({ label, hint, checked, onChange }) {
    return (
        <label className="lp-switch">
            <span>
                <span className="lp-switch-label">{label}</span>
                <span className="lp-hint">{hint}</span>
            </span>
            <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        </label>
    );
}

const SAVE_TEXT = {
    idle: 'Changes save for this garage',
    saving: 'Saving...',
    saved: 'Saved for this garage',
};

/** The options beside the schedule. Every change shows at once and saves itself. */
export default function ScheduleLayoutPanel({ layout, onChange, onClose, saveState, onRetry }) {
    const closeRef = useRef(null);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    useEffect(() => {
        closeRef.current?.focus();
        const onKey = (e) => { if (e.key === 'Escape') onCloseRef.current(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);

    const toggleField = (id) => onChange({
        fields: CARD_FIELDS.map((f) => f.id).filter((f) => (f === id ? !layout.fields.includes(id) : layout.fields.includes(f))),
    });
    const isGrid = layout.view === 'week' || layout.view === 'day';
    const byBay = layout.group_by === 'bay';

    return (
        <aside className="lp" role="dialog" aria-label="Customize the schedule">
            <header className="lp-head">
                <h3>Customize</h3>
                <button ref={closeRef} type="button" className="lp-close" onClick={onClose} aria-label="Close options">
                    <span className="material-symbols-outlined">close</span>
                </button>
            </header>
            <div className="lp-body">
                <fieldset className="lp-group">
                    <legend>Show on each booking</legend>
                    <div className="lp-chips">
                        {CARD_FIELDS.map((f) => {
                            const on = layout.fields.includes(f.id);
                            return (
                                <button key={f.id} type="button" className={on ? 'is-on' : ''} aria-pressed={on} onClick={() => toggleField(f.id)}>
                                    <span className="material-symbols-outlined">{on ? 'check' : 'add'}</span>{f.label}
                                </button>
                            );
                        })}
                    </div>
                </fieldset>

                {isGrid && (
                    <Choice
                        label="Arrange by" name="group_by" value={layout.group_by} onChange={onChange}
                        options={[{ id: 'bay', label: 'Bay' }, { id: 'technician', label: 'Technician' }]}
                    />
                )}
                <Choice
                    label="Color by" name="color_by" value={layout.color_by} onChange={onChange}
                    options={[{ id: 'status', label: 'Status' }, { id: 'priority', label: 'Priority' }, { id: 'technician', label: 'Technician' }]}
                />
                <Choice
                    label="Spacing" name="density" value={layout.density} onChange={onChange}
                    options={[{ id: 'comfortable', label: 'Roomy' }, { id: 'compact', label: 'Compact' }]}
                />

                <div className="lp-group">
                    <Switch
                        label="Finished jobs" hint="Keep completed bookings on the schedule"
                        checked={layout.show_finished} onChange={(v) => onChange({ show_finished: v })}
                    />
                    {layout.view !== 'day' && (
                        <Switch
                            label="Closed days" hint="Show days the garage doesn't open"
                            checked={!layout.hide_closed_days} onChange={(v) => onChange({ hide_closed_days: !v })}
                        />
                    )}
                    {isGrid && (
                        <Switch
                            label={byBay ? 'Empty bays' : 'Free technicians'} hint={byBay ? 'Show bays with nothing booked' : 'Show technicians with nothing booked'}
                            checked={!layout.hide_empty_rows} onChange={(v) => onChange({ hide_empty_rows: !v })}
                        />
                    )}
                    <Switch
                        label="Side panel" hint="Day list and cars waiting for a bay"
                        checked={layout.show_side_panel} onChange={(v) => onChange({ show_side_panel: v })}
                    />
                </div>
            </div>
            <footer className="lp-foot">
                {saveState === 'error' ? (
                    <span className="lp-save is-error" role="alert">
                        Not saved. <button type="button" onClick={onRetry}>Try again</button>
                    </span>
                ) : (
                    <span className="lp-save" role="status">
                        {saveState === 'saved' && <span className="material-symbols-outlined">check_circle</span>}
                        {SAVE_TEXT[saveState]}
                    </span>
                )}
                <button type="button" className="lp-reset" onClick={() => onChange(DEFAULT_LAYOUT)}>Reset</button>
            </footer>
        </aside>
    );
}
