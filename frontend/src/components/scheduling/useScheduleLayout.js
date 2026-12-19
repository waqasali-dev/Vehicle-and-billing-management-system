import { useCallback, useEffect, useRef, useState } from 'react';
import { useCurrency } from '../../context/CurrencyContext';
import { withDefaults } from './scheduleLayout';

const SAVE_DELAY_MS = 700;

/**
 * The garage's schedule layout. Changes show immediately and are saved a
 * moment later, so clicking through options sends one request, not ten.
 */
export default function useScheduleLayout() {
    const { settings, saveScheduleLayout } = useCurrency();
    const saved = settings.schedule_layout;
    const [layout, setLayout] = useState(() => withDefaults(saved));
    const [saveState, setSaveState] = useState('idle'); // idle | saving | saved | error
    const current = useRef(layout);
    const pending = useRef(null);
    const timer = useRef(null);
    const touched = useRef(false);
    const saveRef = useRef(saveScheduleLayout);
    saveRef.current = saveScheduleLayout;

    // The saved layout can arrive after the first paint; never undo a change made here
    useEffect(() => {
        if (touched.current) return;
        current.current = withDefaults(saved);
        setLayout(current.current);
    }, [saved]);

    const flush = useCallback(async () => {
        clearTimeout(timer.current);
        const next = pending.current;
        if (!next) return;
        pending.current = null;
        try {
            await saveRef.current(next);
            if (!pending.current) setSaveState('saved');
        } catch (err) {
            if (!pending.current) {
                pending.current = next;
                setSaveState('error');
            }
        }
    }, []);

    const change = useCallback((patch) => {
        touched.current = true;
        current.current = { ...current.current, ...patch };
        pending.current = current.current;
        setLayout(current.current);
        setSaveState('saving');
        clearTimeout(timer.current);
        timer.current = setTimeout(flush, SAVE_DELAY_MS);
    }, [flush]);

    const retry = useCallback(() => { setSaveState('saving'); flush(); }, [flush]);

    // Leaving the page or closing the tab still saves the last change
    useEffect(() => {
        window.addEventListener('pagehide', flush);
        return () => {
            window.removeEventListener('pagehide', flush);
            flush();
        };
    }, [flush]);

    return { layout, change, saveState, retry };
}
