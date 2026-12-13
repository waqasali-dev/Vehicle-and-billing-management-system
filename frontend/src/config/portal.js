// ==============================================================================
// COMPANY PORTALS
// Every garage company has its own address: kashi.localhost:3000 in development,
// kashi.<REACT_APP_PORTAL_ROOT_DOMAIN> in production. The main address (localhost:3000
// or the bare root domain) stays the platform's own site.
// ==============================================================================

export const PORTAL_ROOT_DOMAIN = (process.env.REACT_APP_PORTAL_ROOT_DOMAIN || 'localhost').trim().toLowerCase();

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

const readPortalSlug = () => {
    if (typeof window === 'undefined') return null;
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

// Full address of a company's portal, e.g. http://kashi.localhost:3000
export const portalUrl = (slug) => `${protocolOf()}//${slug}.${PORTAL_ROOT_DOMAIN}${portOf()}`;
// Address without the protocol, for display.
export const portalHost = (slug) => `${slug}.${PORTAL_ROOT_DOMAIN}${portOf()}`;
// The platform's main site, for links out of a portal.
export const mainSiteUrl = (path = '/') => `${protocolOf()}//${PORTAL_ROOT_DOMAIN}${portOf()}${path}`;

// Same rules the server applies; the server stays the authority.
export const portalSlugHint = '3 to 40 lowercase letters, numbers or hyphens.';
export const cleanPortalSlugInput = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
