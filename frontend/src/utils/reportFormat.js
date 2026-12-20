// Money and dates as the reports write them.
export const moneyFor = (cur) => (v) => {
    const d = Number(cur?.decimals ?? 2);
    const n = Math.round(Number(v || 0) * 1000) / 1000;
    // Whole amounts need no ".00", except in currencies with three decimals.
    const digits = d > 2 || !Number.isInteger(n) ? d : 0;
    const amount = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return `${n < 0 ? '−' : ''}${[cur?.symbol || cur?.code, amount].filter(Boolean).join(' ')}`;
};
export const dayText = (iso, options = { weekday: 'short', day: 'numeric', month: 'short' }) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', options) : '—');
export const plural = (n, one, many = `${one}s`) => `${Number(n || 0).toLocaleString('en-US')} ${Number(n) === 1 ? one : many}`;
export const downloadCsv = (name, lines) => {
    const cell = (v) => {
        // Text that starts like a formula is kept as text by spreadsheets.
        const s = typeof v === 'string' && /^[=+\-@]/.test(v) && Number.isNaN(Number(v)) ? `'${v}` : String(v ?? '');
        return `"${s.replaceAll('"', '""')}"`;
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `${name.replace(/[^a-z0-9-]+/gi, '-').toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
};
