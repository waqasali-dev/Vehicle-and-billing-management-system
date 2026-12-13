import React, { useState } from 'react';
import { describeLogEntry, eventTone } from '../utils/activityLog';
import './css/ActivityFeed.css';

const formatWhen = (createdAt) => {
    if (!createdAt) return 'Recently';
    const d = new Date(createdAt);
    if (Number.isNaN(d.getTime())) return 'Recently';
    return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

/**
 * Readable activity history for a work order (or any list of audit rows).
 * entries: [{ log_id, event_type, description, payload_json, created_at, staff_name }]
 * limit:   show at most this many (the parent handles "see all")
 * collapsible: when set to a number, show that many with a "Show all" toggle
 */
export default function ActivityFeed({ entries = [], limit, collapsible, emptyText = 'No activity recorded yet.' }) {
    const [expanded, setExpanded] = useState(false);
    const list = Array.isArray(entries) ? entries : [];

    if (list.length === 0) {
        return <p className="activity-feed-empty">{emptyText}</p>;
    }

    let visible = list;
    if (typeof limit === 'number') visible = list.slice(0, limit);
    if (typeof collapsible === 'number' && !expanded) visible = visible.slice(0, collapsible);

    return (
        <div className="activity-feed">
            <ol className="activity-feed-list">
                {visible.map((entry, idx) => {
                    const { label, summary, details, isNote } = describeLogEntry(entry, { hideIds: true });
                    const tone = isNote ? 'note' : eventTone(entry.event_type);
                    return (
                        <li key={entry.log_id || idx} className={`activity-item ${idx === 0 ? 'is-latest' : ''}`}>
                            <span className={`activity-dot tone-${tone}`} aria-hidden="true"></span>
                            <div className="activity-body">
                                <div className="activity-meta">
                                    <span className={`activity-chip tone-${tone}`}>{label}</span>
                                    <span className="activity-when">{formatWhen(entry.created_at)}</span>
                                </div>
                                <p className={`activity-summary ${isNote ? 'is-note' : ''}`}>{summary}</p>
                                {details.length > 0 && (
                                    <dl className="activity-details">
                                        {details.map((d) => (
                                            <div key={d.label} className="activity-detail">
                                                <dt>{d.label}</dt>
                                                <dd>{d.value}</dd>
                                            </div>
                                        ))}
                                    </dl>
                                )}
                                <span className="activity-author">by {entry.staff_name || 'System'}</span>
                            </div>
                        </li>
                    );
                })}
            </ol>
            {typeof collapsible === 'number' && list.length > collapsible && (
                <button type="button" className="activity-toggle" onClick={() => setExpanded((v) => !v)}>
                    {expanded ? 'Show less' : `Show all ${list.length} entries`}
                </button>
            )}
        </div>
    );
}
