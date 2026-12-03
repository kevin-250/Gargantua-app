import type { OnboardingExtra, StoreData } from '../shared/model';

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The one registration call, sent after onboarding. No keys or secrets: the endpoint is public. */
export function registerPayload(data: Pick<StoreData, 'installId' | 'settings' | 'onboarding'>, version: string, osName: string) {
  return {
    app: 'gargantua',
    installId: data.installId,
    version,
    os: osName,
    email: data.settings.email.trim().toLowerCase(),
    name: data.settings.userName?.trim() || undefined,
    theme: data.settings.theme,
    extra: data.onboarding?.extra ?? ({} as OnboardingExtra),
    github: data.onboarding?.github,
    signIn: data.onboarding?.github ? 'github' : 'email',
    // Sent once right after GitHub sign-in (false) and again when onboarding is finished (true): shows where people stop.
    onboarded: !!data.onboarding?.done,
  };
}

/** Completed onboarding that the server has not confirmed yet (sent again on every launch until it is). */
export const registerPending = (data: Pick<StoreData, 'onboarding'>) => !!data.onboarding?.done && !!data.onboarding.completedAt && !data.onboarding.registeredAt;

/** Daily check-in for daily-active-user counts: no email or other personal data. */
export const heartbeatPayload = (data: Pick<StoreData, 'installId'>, version: string, osName: string) => ({ app: 'gargantua', installId: data.installId, version, os: osName });

/** Due once per local day, and only after the user finished onboarding (where registering is disclosed). */
export const heartbeatDue = (data: Pick<StoreData, 'onboarding' | 'lastHeartbeat'>, day: string) =>
  !!data.onboarding?.done && !data.onboarding.migrated && data.lastHeartbeat !== day;

/** True when version a (e.g. "1.2.0") is newer than b. Non-numeric parts count as 0. */
export function isNewer(a: string, b: string) {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

/** POST with a 10 s timeout; throws on network errors and non-2xx answers. */
export async function postJson(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

export type Asset = { name: string; browser_download_url: string; size: number };

/**
 * The release file this install can update itself from, or null = only tell the user (system packages).
 * Windows: the .exe installer. macOS: the .zip for this chip. Linux: the AppImage, only when running as one.
 */
export function pickAsset(assets: Asset[], platform: string, arch: string, appImage: boolean): Asset | null {
  const n = (a: Asset) => a.name.toLowerCase();
  if (platform === 'win32') return assets.find((a) => n(a).endsWith('.exe')) ?? null;
  if (platform === 'darwin') return assets.find((a) => n(a).endsWith('.zip') && n(a).includes(`darwin-${arch}`)) ?? null;
  if (platform === 'linux' && appImage) return assets.find((a) => n(a).endsWith('.appimage')) ?? null;
  return null;
}
