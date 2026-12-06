export const PUBLIC_SITE_URL = 'https://kemas.sman2ciamis.sch.id';
export const VERCEL_PUBLIC_URL = PUBLIC_SITE_URL;
const LEGACY_PUBLIC_URLS = new Set([
  'https://kebun-irma-sman2ciamis.vercel.app',
  'https://kemas.vercel.app',
  'http://kemas.sman2ciamis.sch.id',
]);
export const AI_STUDIO_SHARED_URL =
  'https://ais-pre-bwkk7wuf7lf3mdlqjljh2h-576365272641.asia-east1.run.app';

const QR_BASE_STORAGE_KEY = 'irma_qr_public_base_url';

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return PUBLIC_SITE_URL;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function isPrivatePreviewOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.startsWith('ais-dev-')
  );
}

export function getQrBaseUrl(): string {
  if (typeof window === 'undefined') return PUBLIC_SITE_URL;
  try {
    const saved = window.localStorage.getItem(QR_BASE_STORAGE_KEY);
    if (saved && /^https?:\/\//i.test(saved) && !saved.includes('ais-dev-')) {
      const normalized = normalizeBaseUrl(saved);
      if (LEGACY_PUBLIC_URLS.has(normalized)) {
        window.localStorage.setItem(QR_BASE_STORAGE_KEY, PUBLIC_SITE_URL);
        return PUBLIC_SITE_URL;
      }
      return normalized;
    }
  } catch {
    // Ignore storage access errors
  }

  if (isPrivatePreviewOrigin()) {
    return PUBLIC_SITE_URL;
  }

  return normalizeBaseUrl(window.location.origin);
}

export function saveQrBaseUrl(url: string): string {
  const normalized = normalizeBaseUrl(url);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(QR_BASE_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage errors
    }
  }
  return normalized;
}

export function buildPlantQrUrl(slug: string, baseOverride?: string): string {
  const base = normalizeBaseUrl(baseOverride || getQrBaseUrl());
  return `${base}/?tanaman=${encodeURIComponent(slug)}`;
}
