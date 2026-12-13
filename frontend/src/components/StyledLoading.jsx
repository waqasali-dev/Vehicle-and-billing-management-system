import React from 'react';
import './css/StyledLoading.css';

// Messages written in capitals elsewhere read better in sentence case here
const tidy = (text) => {
    if (!text || typeof text !== 'string') return text;
    const trimmed = text.replace(/\.{3}$/, '').trim();
    if (trimmed === trimmed.toUpperCase() && /[A-Z]/.test(trimmed)) {
        const lower = trimmed.toLowerCase();
        return lower.charAt(0).toUpperCase() + lower.slice(1);
    }
    return trimmed;
};

const SkeletonRows = ({ rows, kind }) => (
    <div className={`ld-skeleton ld-skeleton-${kind}`} aria-hidden="true">
        {Array.from({ length: rows }).map((_, i) => (
            <div className="ld-skel-row" key={i} style={{ '--i': i }}>
                {kind === 'card' && <span className="skel ld-skel-thumb" />}
                <span className="ld-skel-lines">
                    <span className="skel ld-skel-line" style={{ width: `${[62, 48, 70, 54, 66][i % 5]}%` }} />
                    <span className="skel ld-skel-line is-short" style={{ width: `${[34, 40, 28, 38, 30][i % 5]}%` }} />
                </span>
                {kind !== 'inline' && <span className="skel ld-skel-tag" />}
            </div>
        ))}
    </div>
);

/**
 * StyledLoading: one loading language for the whole app.
 *  - fullscreen: the boot screen (graphite panel, wordmark, sweeping gauge)
 *  - card / table: skeleton rows shaped like the content that is coming
 *  - inline: a slim gauge and one line of text
 * Props are unchanged from v1 so every caller keeps working.
 */
export default function StyledLoading({
    message = 'Loading workshop records',
    subtitle = '',
    icon = 'build',
    badge = '',
    variant = 'fullscreen',
    size = 'md',
    style = {},
    className = '',
}) {
    const label = tidy(message);
    const sub = tidy(subtitle);

    const iconNode = !icon ? null : typeof icon === 'string'
        ? <span className="material-symbols-outlined">{icon}</span>
        : icon;

    if (variant === 'fullscreen') {
        return (
            <div className={`ld-root ld-boot size-${size} ${className}`} style={style} role="status" aria-live="polite">
                <div className="ld-boot-panel">
                    <span className="ld-boot-mark" aria-hidden="true">{iconNode}</span>
                    {badge && <span className="ld-boot-badge">{tidy(badge)}</span>}
                    <p className="ld-boot-title">{label}</p>
                    {sub && <p className="ld-boot-sub">{sub}</p>}
                    <span className="ld-gauge" aria-hidden="true"><span className="ld-gauge-bar" /></span>
                </div>
            </div>
        );
    }

    if (variant === 'inline') {
        return (
            <div className={`ld-root ld-inline size-${size} ${className}`} style={style} role="status" aria-live="polite">
                <span className="ld-gauge is-small" aria-hidden="true"><span className="ld-gauge-bar" /></span>
                <span className="ld-inline-text">{label}</span>
            </div>
        );
    }

    const rows = variant === 'table' ? (size === 'sm' ? 5 : 6) : (size === 'sm' ? 3 : 4);
    return (
        <div className={`ld-root ld-block ld-${variant} size-${size} ${className}`} style={style} role="status" aria-live="polite">
            <div className="ld-block-head">
                <span className="ld-gauge is-small" aria-hidden="true"><span className="ld-gauge-bar" /></span>
                <span className="ld-block-text">{label}</span>
            </div>
            <SkeletonRows rows={rows} kind={variant === 'table' ? 'table' : 'card'} />
        </div>
    );
}
