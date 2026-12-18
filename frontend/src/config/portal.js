// ==============================================================================
// COMPANY PORTALS
// Every garage company has its own address: kashi.localhost:3000 in development,
// kashi.<REACT_APP_PORTAL_ROOT_DOMAIN> in production. The main address (localhost:3000
// or the bare root domain) stays the platform's own site.
// ==============================================================================

const configuredRootDomain = (process.env.REACT_APP_PORTAL_ROOT_DOMAIN || '').trim().toLowerCase();
const pageHost = typeof window === 'undefined' ? 'localhost' : window.location.hostname.toLowerCase();
const onLocalhost = pageHost === 'localhost' || pageHost.endsWith('.localhost') || pageHost === '127.0.0.1';
export const PORTAL_ROOT_DOMAIN = configuredRootDomain || 'localhost';
// Portals need wildcard subdomains: localhost in development, or a custom domain
// set as REACT_APP_PORTAL_ROOT_DOMAIN (e.g. on Vercel with *.yourdomain.com).
// On a plain *.vercel.app address they run as test links (see below).
export const portalsEnabled = Boolean(configuredRootDomain) || onLocalhost;

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

// Test links: without wildcard subdomains (a plain *.vercel.app address) a
// portal opens as ?garage=<slug> instead. The choice is remembered in this
// browser, like being on the subdomain, until the main site is opened with
// ?garage= (empty). Switches off by itself once REACT_APP_PORTAL_ROOT_DOMAIN is set.
export const testLinksEnabled = !portalsEnabled;
const TEST_PORTAL_KEY = 'garage_test_portal';

const readTestPortalSlug = () => {
    try {
        const params = new URLSearchParams(window.location.search);
        if (params.has('garage')) {
            const value = String(params.get('garage') || '').trim().toLowerCase();
            if (SLUG_PATTERN.test(value)) localStorage.setItem(TEST_PORTAL_KEY, value);
            else localStorage.removeItem(TEST_PORTAL_KEY);
            // Keep the address tidy; the choice is stored now.
            params.delete('garage');
            const query = params.toString();
            window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
        }
        const stored = localStorage.getItem(TEST_PORTAL_KEY);
        return stored && SLUG_PATTERN.test(stored) ? stored : null;
    } catch (_) {
        return null;
    }
};

const readPortalSlug = () => {
    if (typeof window === 'undefined') return null;
    if (testLinksEnabled) return readTestPortalSlug();
    const host = window.location.hostname.toLowerCase();
    const suffix = `.${PORTAL_ROOT_DOMAIN}`;
    if (!host.endsWith(suffix)) return null;
    const label = host.slice(0, -suffix.length);
    if (!label || label.includes('.') || label === 'www') return null;
    return SLUG_PATTERN.test(label) ? label : null;
};

// The slug of the company portal this page was opened on, or null on the main site.
export const PORTAL_SLUG = readPortalSlug();
export const isPortal = Boolean(PORTAL_SLUG);

const portOf = () => (typeof window !== 'undefined' && window.location.port ? `:${window.location.port}` : '');
const protocolOf = () => (typeof window !== 'undefined' ? window.location.protocol : 'http:');
const originOf = () => (typeof window !== 'undefined' ? window.location.origin : '');

// Full address of a company's portal (optionally a page in it), e.g.
// http://kashi.localhost:3000/login, or https://app.vercel.app/login?garage=kashi as a test link.
export const portalUrl = (slug, path = '') => (testLinksEnabled
    ? `${originOf()}${path || '/'}?garage=${encodeURIComponent(slug)}`
    : `${protocolOf()}//${slug}.${PORTAL_ROOT_DOMAIN}${portOf()}${path}`);
// Address without the protocol, for display.
export const portalHost = (slug) => portalUrl(slug).replace(/^https?:\/\//, '');
// What follows the slug field while typing a new portal name ('' for test links).
export const portalAffix = () => (testLinksEnabled ? '' : `.${PORTAL_ROOT_DOMAIN}${portOf()}`);
// The platform's main site, for links out of a portal.
export const mainSiteUrl = (path = '/') => (testLinksEnabled
    ? `${originOf()}${path}?garage=`
    : `${protocolOf()}//${PORTAL_ROOT_DOMAIN}${portOf()}${path}`);

// Same rules the server applies; the server stays the authority.
export const portalSlugHint = '3 to 40 lowercase letters, numbers or hyphens.';
export const cleanPortalSlugInput = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
