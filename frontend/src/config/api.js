// ==============================================================================
// BACKEND API CONFIGURATION & GLOBAL REQUEST DEDUPLICATION
// ==============================================================================

import { PORTAL_SLUG } from './portal';

const rawUrl = process.env.REACT_APP_API_URL || process.env.REACT_APP_API_BASE_URL;

const formatApiUrl = (url) => {
    if (!url) return '';
    const clean = url.trim().replace(/\/+$/, '');
    return clean.endsWith('/api') ? clean : `${clean}/api`;
};

const configuredApiUrl = rawUrl ? formatApiUrl(rawUrl) : 'http://localhost:5000/api';
// In production set REACT_APP_API_URL to the backend, e.g. https://garage-api.onrender.com
// (at build time: on Vercel, under Project Settings > Environment Variables).
if (process.env.NODE_ENV === 'production' && !rawUrl) {
    console.error('REACT_APP_API_URL is not set: the app is calling http://localhost:5000/api.');
}

export const API_BASE_URL = configuredApiUrl;


// ==============================================================================
// 🛡️ GLOBAL IN-FLIGHT MUTEX & AUTH / IDEMPOTENCY INTERCEPTOR
// ==============================================================================
// Intercepts window.fetch across the entire application to guarantee:
// 1. Automatic Authorization Bearer token & session headers injection from localStorage
// 2. In-flight request deduplication (prevents rapid double-clicks from firing duplicate requests)
// 3. Automatic X-Idempotency-Key header injection on mutating requests (POST, PUT, PATCH, DELETE)
// 4. Response stream cloning so duplicate concurrent callers safely resolve identical responses

const inFlightRequests = new Map();

const cloneResponseSafely = (res) => (res && typeof res.clone === 'function' ? res.clone() : res);

const isBinaryOrStreamBody = (body) => {
    if (!body) return false;
    if (typeof FormData !== 'undefined' && body instanceof FormData) return true;
    if (typeof Blob !== 'undefined' && body instanceof Blob) return true;
    if (typeof ArrayBuffer !== 'undefined' && (body instanceof ArrayBuffer || ArrayBuffer.isView(body))) return true;
    if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return true;
    return typeof ReadableStream !== 'undefined' && body instanceof ReadableStream;
};

const serializeBodyForSignature = (body) => {
    if (!body) return '';
    if (typeof body === 'string') return body;
    try {
        return JSON.stringify(body);
    } catch (_) {
        return String(Date.now());
    }
};

if (typeof window !== 'undefined' && window.fetch) {
    const originalFetch = window.fetch.bind(window);

    window.fetch = async function (input, init = {}) {
        const isRequestObj = typeof Request !== 'undefined' && input instanceof Request;
        const method = (init.method || (isRequestObj ? input.method : 'GET')).toUpperCase();
        const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');

        // Merge Request headers (if any) with explicit init.headers
        const headers = new Headers(init.headers || (isRequestObj ? input.headers : undefined));

        try {
            const savedUser = JSON.parse(localStorage.getItem('garage_auth_user') || 'null');
            if (savedUser?.company_id && !headers.has('X-Company-ID')) {
                headers.set('X-Company-ID', String(savedUser.company_id));
            }
            if (savedUser?.location_id && !headers.has('X-Location-ID')) {
                headers.set('X-Location-ID', String(savedUser.location_id));
            }
        } catch (_) {}
        if (PORTAL_SLUG && !headers.has('X-Portal-Slug')) {
            headers.set('X-Portal-Slug', PORTAL_SLUG);
        }

        // Automatically inject Authorization Bearer token if present and not manually provided
        if (!headers.has('Authorization') && !headers.has('authorization')) {
            try {
                const token = localStorage.getItem('garage_auth_token');
                if (token) {
                    headers.set('Authorization', `Bearer ${token}`);
                }
            } catch (e) {
                // Ignore localStorage errors
            }
        }

        const rawBody = init.body !== undefined ? init.body : undefined;
        const isAuthRoute = typeof url === 'string' && /\/auth(\/|$|\?)/i.test(url);

        // Deduplicate & idempotency-guard JSON/empty mutating requests outside /auth/*
        if (
            ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) &&
            url &&
            !isAuthRoute &&
            !isBinaryOrStreamBody(rawBody)
        ) {
            const bodyStr = serializeBodyForSignature(rawBody);
            const requestSignature = `${method}:${url}:${bodyStr}`;

            if (inFlightRequests.has(requestSignature)) {
                console.warn(`[API CLIENT] Suppressed duplicate click: In-flight mutex locked for ${method} ${url}`);
                return inFlightRequests.get(requestSignature).then(cloneResponseSafely);
            }

            if (!headers.has('X-Idempotency-Key')) {
                const uniqueKey = `req_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
                headers.set('X-Idempotency-Key', uniqueKey);
            }

            const enhancedInit = {
                ...init,
                credentials: init.credentials || 'include',
                headers,
            };

            const fetchPromise = (async () => {
                try {
                    return await originalFetch(input, enhancedInit);
                } finally {
                    // Release mutex after request completes with a short debounce window
                    setTimeout(() => {
                        inFlightRequests.delete(requestSignature);
                    }, 350);
                }
            })();

            inFlightRequests.set(requestSignature, fetchPromise);
            // Always return cloned streams so concurrent callers never race on Response.bodyUsed
            return fetchPromise.then(cloneResponseSafely);
        }

        const enhancedInit = {
            ...init,
            credentials: init.credentials || 'include',
            headers,
        };

        return originalFetch(input, enhancedInit);
    };
}

export default API_BASE_URL;
