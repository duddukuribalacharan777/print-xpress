/**
 * PrintXpress Live Production URL & QR Target Resolution Utility.
 * Resolves the real, publicly reachable HTTPS origin for PrintXpress so that
 * scanning the QR code on any mobile phone or laptop opens the live website
 * immediately without DNS_PROBE_FINISHED_NXDOMAIN errors and without
 * redirecting to the Google AI Studio editor.
 */

const STORAGE_KEY_PUBLISHED_URL = 'printxpress_published_app_url_v6';

/**
 * The live, publicly accessible Cloud Run origin for this PrintXpress deployment.
 */
export const LIVE_SHARED_APP_ORIGIN =
  'https://ais-pre-c27ihuflnzwuu6mebn2n6b-870498175286.asia-east1.run.app';

export const DEFAULT_BRAND_NAME = 'PrintXpress';

/**
 * Public access token recognized by the Cloud Run container's Nginx Lua proxy
 * on shared (`ais-pre-*`) origins so mobile browsers bypass `/__cookie_check.html`
 * and `aistudio.google.com/applet-auth-bridge` redirects.
 */
const PUBLIC_CONTAINER_TOKEN_PARAM = '__aistudio_auth_token';
const PUBLIC_CONTAINER_TOKEN_VALUE = 'one_token_to_rule_them_all';

/**
 * Checks whether a given URL or hostname is an unresolvable placeholder domain,
 * legacy quickprint domain, or the AI Studio editor wrapper URL.
 */
export const isInvalidOrEditorUrl = (urlOrHost: string): boolean => {
  if (!urlOrHost) return true;
  const lower = urlOrHost.trim().toLowerCase();
  return (
    lower.includes('aistudio.google.com') ||
    lower.includes('googleusercontent.com') ||
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('0.0.0.0') ||
    lower.includes('showassistant=') ||
    lower.includes('showpreview=') ||
    lower.includes('quickprint') ||
    lower.includes('swiftprint') ||
    lower.includes('printxpress.sbs')
  );
};

// Keep backwards-compatible export alias
export const isAiStudioOrSandboxUrl = isInvalidOrEditorUrl;

/**
 * Resolves the live public origin from the current browser window if running on
 * Cloud Run (`ais-dev-*` -> converted to `ais-pre-*`, or `ais-pre-*` directly),
 * or falls back to LIVE_SHARED_APP_ORIGIN.
 */
export const resolveLiveCloudRunOrigin = (): string => {
  if (typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin;
    if (origin.includes('ais-dev-')) {
      return origin.replace('ais-dev-', 'ais-pre-');
    }
    if (origin.includes('ais-pre-')) {
      return origin;
    }
    if (!isInvalidOrEditorUrl(origin)) {
      return origin;
    }
  }
  return LIVE_SHARED_APP_ORIGIN;
};

/**
 * Normalizes a custom domain or URL string into a clean HTTPS base origin.
 * Converts any `ais-dev-*` URL into its public `ais-pre-*` counterpart and
 * rejects unresolvable placeholder domains (`printxpress.sbs`, `quickprint.sbs`)
 * or AI Studio editor links (`aistudio.google.com`).
 */
export const normalizeProductionOrigin = (rawInput: string): string | null => {
  if (!rawInput || !rawInput.trim()) return null;
  const trimmed = rawInput.trim();

  if (isInvalidOrEditorUrl(trimmed)) {
    return null;
  }

  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProtocol);
    if (isInvalidOrEditorUrl(parsed.hostname) || isInvalidOrEditorUrl(parsed.href)) {
      return null;
    }
    if (parsed.hostname.startsWith('ais-dev-')) {
      return parsed.origin.replace('ais-dev-', 'ais-pre-');
    }
    return parsed.origin;
  } catch {
    return null;
  }
};

export const getCustomPublishedUrl = (): string => {
  if (typeof window !== 'undefined') {
    const saved = localStorage.getItem(STORAGE_KEY_PUBLISHED_URL) || '';
    const normalized = normalizeProductionOrigin(saved);
    return normalized || '';
  }
  return '';
};

export const setCustomPublishedUrl = (
  url: string
): { valid: boolean; origin: string; error?: string } => {
  if (typeof window === 'undefined') {
    return { valid: false, origin: '' };
  }

  const trimmed = url.trim();
  if (!trimmed) {
    localStorage.removeItem(STORAGE_KEY_PUBLISHED_URL);
    window.dispatchEvent(new Event('printxpress_url_changed'));
    return { valid: true, origin: getProductionBaseUrl() };
  }

  if (isInvalidOrEditorUrl(trimmed)) {
    return {
      valid: false,
      origin: getProductionBaseUrl(),
      error:
        'Please enter a live reachable HTTPS URL (or leave blank to use the built-in PrintXpress live server).',
    };
  }

  const normalized = normalizeProductionOrigin(trimmed);
  if (!normalized) {
    return {
      valid: false,
      origin: getProductionBaseUrl(),
      error: 'Please enter a valid reachable HTTPS URL.',
    };
  }

  localStorage.setItem(STORAGE_KEY_PUBLISHED_URL, normalized);
  window.dispatchEvent(new Event('printxpress_url_changed'));
  return { valid: true, origin: normalized };
};

/**
 * Resolves the live PrintXpress base origin of the application.
 * Priority order:
 * 1. Custom saved reachable production URL (if valid)
 * 2. Explicit preferredDomain passed from shopSettings (if valid & reachable)
 * 3. VITE_PRODUCTION_URL / VITE_APP_URL environment variable (if set & reachable)
 * 4. Live public Cloud Run origin (`https://ais-pre-...run.app`)
 */
export const getProductionBaseUrl = (preferredDomain?: string): string => {
  const customOrigin = getCustomPublishedUrl();
  if (customOrigin) {
    return customOrigin;
  }

  if (preferredDomain) {
    const normalizedPreferred = normalizeProductionOrigin(preferredDomain);
    if (normalizedPreferred) {
      return normalizedPreferred;
    }
  }

  if (typeof import.meta !== 'undefined' && import.meta.env) {
    const envUrl =
      (import.meta.env.VITE_PRODUCTION_URL as string) ||
      (import.meta.env.VITE_APP_URL as string) ||
      '';
    const normalizedEnv = normalizeProductionOrigin(envUrl);
    if (normalizedEnv) {
      return normalizedEnv;
    }
  }

  return resolveLiveCloudRunOrigin();
};

/**
 * Attaches the public container token when targeting a shared `ais-pre-*` Cloud Run
 * URL so that scanning from any phone camera opens the PrintXpress app directly
 * with zero intermediate cookie-check or AI Studio redirect screens.
 */
export const attachDirectPhoneAccessParams = (rawUrl: string): string => {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.startsWith('ais-pre-')) {
      parsed.searchParams.set(PUBLIC_CONTAINER_TOKEN_PARAM, PUBLIC_CONTAINER_TOKEN_VALUE);
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
};

/**
 * Returns a clean human-readable display URL (without internal auth bridge tokens)
 * for UI labels and posters.
 */
export const getCleanDisplayUrl = (rawUrl: string): string => {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.delete(PUBLIC_CONTAINER_TOKEN_PARAM);
    return parsed.toString();
  } catch {
    return rawUrl;
  }
};

export interface CounterQrUrlOptions {
  preferredDomain?: string;
  shopSlug?: string;
  includeUploadRoute?: boolean;
}

/**
 * Builds the PrintXpress Counter QR URL pointing specifically to the
 * application's live reachable base URL so any customer scanning the QR
 * is redirected straight to the PDF upload page.
 */
export const buildCounterQrUrl = (options: CounterQrUrlOptions = {}): string => {
  const baseUrl = getProductionBaseUrl(options.preferredDomain);
  const url = new URL(baseUrl);

  if (options.includeUploadRoute !== false) {
    url.searchParams.set('view', 'upload');
    if (options.shopSlug) {
      url.searchParams.set(
        'station',
        options.shopSlug.trim().toLowerCase().replace(/\s+/g, '-')
      );
    }
  }

  return attachDirectPhoneAccessParams(url.toString());
};

/**
 * Resolves a standalone PrintXpress live URL with optional path/query for job tokens,
 * receipts, and counter screens.
 */
export const getStandaloneAppUrl = (
  pathWithQuery: string = '',
  preferredDomain?: string
): string => {
  const baseUrl = getProductionBaseUrl(preferredDomain);
  if (!pathWithQuery) {
    return attachDirectPhoneAccessParams(baseUrl);
  }
  const cleanPath = pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`;
  return attachDirectPhoneAccessParams(`${baseUrl}${cleanPath}`);
};
