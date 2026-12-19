import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { API_BASE_URL } from '../config/api';
import { AUTH_TOKEN_KEY } from './AuthContext';
import { useAuth } from './AuthContext';

const CurrencyContext = createContext(null);

export const CURRENCY_PRESETS = [
    { code: 'OMR', symbol: 'OMR', name: 'Omani Rial (ر.ع.)', decimals: 3 },
    { code: 'USD', symbol: '$', name: 'US Dollar ($)', decimals: 2 },
    { code: 'EUR', symbol: '€', name: 'Euro (€)', decimals: 2 },
    { code: 'GBP', symbol: '£', name: 'British Pound (£)', decimals: 2 },
    { code: 'AED', symbol: 'AED', name: 'UAE Dirham (د.إ)', decimals: 2 },
    { code: 'SAR', symbol: 'SAR', name: 'Saudi Riyal (﷼)', decimals: 2 },
    { code: 'QAR', symbol: 'QAR', name: 'Qatari Riyal (ر.ق)', decimals: 2 },
    { code: 'KWD', symbol: 'KWD', name: 'Kuwaiti Dinar (د.ك)', decimals: 3 },
    { code: 'BHD', symbol: 'BHD', name: 'Bahraini Dinar (ب.د)', decimals: 3 },
    { code: 'CAD', symbol: 'CA$', name: 'Canadian Dollar ($)', decimals: 2 },
    { code: 'AUD', symbol: 'A$', name: 'Australian Dollar ($)', decimals: 2 },
    { code: 'INR', symbol: '₹', name: 'Indian Rupee (₹)', decimals: 2 },
];

const LOCAL_STORAGE_SETTINGS_KEY = 'garage_workshop_settings';

const DEFAULT_WORKING_HOURS = {
    operating_days: [1, 2, 3, 4, 5, 6],
    slot_duration_minutes: 60,
    shifts: [
        { id: 'shift-1', start: '08:00', end: '13:00', label: 'Morning Shift' },
        { id: 'shift-2', start: '16:00', end: '20:00', label: 'Evening Shift' },
    ],
};

const normalizeSettingsData = (raw = {}, fallback = {}) => {
    const parsedTax = Number(raw?.tax_percentage);
    const parsedDecimals = Number(raw?.currency_decimals);
    return {
        tax_percentage:
            raw?.tax_percentage !== null && raw?.tax_percentage !== undefined && Number.isFinite(parsedTax)
                ? parsedTax
                : (Number.isFinite(Number(fallback.tax_percentage)) ? Number(fallback.tax_percentage) : 5.0),
        currency_code: raw?.currency_code || fallback.currency_code || 'USD',
        currency_symbol: raw?.currency_symbol || fallback.currency_symbol || '$',
        currency_decimals:
            raw?.currency_decimals !== null && raw?.currency_decimals !== undefined && Number.isInteger(parsedDecimals)
                ? Math.max(0, Math.min(4, parsedDecimals))
                : (Number.isInteger(Number(fallback.currency_decimals)) ? Number(fallback.currency_decimals) : 2),
        workshop_name: raw?.brand_name || raw?.workshop_name || fallback.workshop_name || 'Precision Garage',
        logo_path: raw?.logo_path || fallback.logo_path || null,
        valuation_method: raw?.valuation_method || fallback.valuation_method || 'fifo',
        working_hours: raw?.working_hours || fallback.working_hours || DEFAULT_WORKING_HOURS,
        schedule_layout: raw?.schedule_layout || fallback.schedule_layout || null,
    };
};

export function CurrencyProvider({ children }) {
    const { user } = useAuth();
    const storageKey = `${LOCAL_STORAGE_SETTINGS_KEY}:${user?.company_id || 'local'}:${user?.location_id || 'all'}`;
    const [settings, setSettings] = useState(() => {
        try {
            const cached = localStorage.getItem(storageKey);
            if (cached) {
                return normalizeSettingsData(JSON.parse(cached));
            }
        } catch (e) {
            console.warn('Failed to parse cached workshop settings:', e);
        }
        return normalizeSettingsData();
    });

    const [isLoadingSettings, setIsLoadingSettings] = useState(false);
    const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);

    // Fetch settings from server
    const fetchSettings = useCallback(async () => {
        try {
            setIsLoadingSettings(true);
            const res = await fetch(`${API_BASE_URL}/settings`);
            if (res.ok) {
                const json = await res.json();
                if (json.success && json.data) {
                    const data = normalizeSettingsData(json.data);
                    setSettings(data);
                    try {
                        localStorage.setItem(storageKey, JSON.stringify(data));
                    } catch (e) {}
                }
            }
        } catch (err) {
            console.warn('Could not fetch workshop settings, using cached/defaults:', err.message);
        } finally {
            setIsLoadingSettings(false);
        }
    }, [storageKey]);

    useEffect(() => {
        fetchSettings();
    }, [fetchSettings]);

    // Format currency amount based on current workshop settings
    const formatCurrency = useCallback((amount, options = {}) => {
        if (amount === undefined || amount === null || amount === '') return '--';
        const num = typeof amount === 'number' ? amount : parseFloat(amount);
        if (!Number.isFinite(num)) return '--';

        const parsedOptDecimals = Number(options.decimals);
        const parsedSettingDecimals = Number(settings.currency_decimals);
        const decimals =
            options.decimals !== undefined && options.decimals !== null && Number.isInteger(parsedOptDecimals)
                ? parsedOptDecimals
                : (Number.isInteger(parsedSettingDecimals) ? parsedSettingDecimals : 2);

        const formattedNum = num.toLocaleString('en-US', {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
        });

        const symbol = options.symbol !== undefined ? options.symbol : (settings.currency_symbol || settings.currency_code || '$');

        // If symbol is single special char like $, €, £, ₹
        if (['$', '€', '£', '₹', '¥'].includes(symbol)) {
            return `${symbol}${formattedNum}`;
        }

        // For multi-character codes like OMR, AED, SAR, USD, CA$
        if (options.symbolSuffix) {
            return `${formattedNum} ${symbol}`;
        }
        return `${symbol} ${formattedNum}`;
    }, [settings.currency_decimals, settings.currency_symbol, settings.currency_code]);

    // Format raw number without currency symbol
    const formatRaw = useCallback((amount, customDecimals) => {
        const parsedCustom = Number(customDecimals);
        const parsedSetting = Number(settings.currency_decimals);
        const decimals =
            customDecimals !== undefined && customDecimals !== null && Number.isInteger(parsedCustom)
                ? parsedCustom
                : (Number.isInteger(parsedSetting) ? parsedSetting : 2);

        if (amount === undefined || amount === null || amount === '') return (0).toFixed(decimals);
        const num = typeof amount === 'number' ? amount : parseFloat(amount);
        if (!Number.isFinite(num)) return (0).toFixed(decimals);

        return num.toFixed(decimals);
    }, [settings.currency_decimals]);

    // Update settings via backend API (Admin only)
    const updateSettings = useCallback(async (newSettings) => {
        const token = localStorage.getItem(AUTH_TOKEN_KEY);
        const res = await fetch(`${API_BASE_URL}/settings`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify(newSettings),
        });

        const json = await res.json();
        if (!res.ok || !json.success) {
            throw new Error(json.error || 'Failed to update workshop settings');
        }

        const data = normalizeSettingsData(json.data, {
            valuation_method: newSettings.valuation_method || settings.valuation_method || 'fifo',
            working_hours: newSettings.working_hours || settings.working_hours,
            schedule_layout: settings.schedule_layout,
        });
        setSettings(data);
        try {
            localStorage.setItem(storageKey, JSON.stringify(data));
        } catch (e) {}

        return json;
    }, [settings.working_hours, settings.valuation_method, settings.schedule_layout, storageKey]);

    // Save how this garage's scheduling screen looks (Admin only)
    const saveScheduleLayout = useCallback(async (layout) => {
        const res = await fetch(`${API_BASE_URL}/settings/schedule-layout`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(layout),
            keepalive: true,
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) throw new Error(json.error || 'The layout could not be saved');
        setSettings((prev) => {
            const next = { ...prev, schedule_layout: json.data };
            try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch (e) {}
            return next;
        });
    }, [storageKey]);

    const currency = {
        code: settings.currency_code,
        symbol: settings.currency_symbol,
        decimals: settings.currency_decimals,
    };

    return (
        <CurrencyContext.Provider
            value={{
                settings,
                currency,
                taxPercentage: settings.tax_percentage,
                workshopName: settings.workshop_name,
                workingHours: settings.working_hours,
                valuationMethod: settings.valuation_method || 'fifo',
                formatCurrency,
                formatRaw,
                fetchSettings,
                updateSettings,
                saveScheduleLayout,
                isLoadingSettings,
                isSettingsModalOpen,
                setIsSettingsModalOpen,
                openSettingsModal: () => setIsSettingsModalOpen(true),
                closeSettingsModal: () => setIsSettingsModalOpen(false),
            }}
        >
            {children}
        </CurrencyContext.Provider>
    );
}

export function useCurrency() {
    const context = useContext(CurrencyContext);
    if (!context) {
        throw new Error('useCurrency must be used within a CurrencyProvider');
    }
    return context;
}
