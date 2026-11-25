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
    theme: data.settings.theme,
    extra: data.onboarding?.extra ?? ({} as OnboardingExtra),
  };
}

/** Completed onboarding that the server has not confirmed yet (sent again on every launch until it is). */
export const registerPending = (data: Pick<StoreData, 'onboarding'>) => !!data.onboarding?.done && !!data.onboarding.completedAt && !data.onboarding.registeredAt;

/** Daily check-in for daily-active-user counts: no email or other personal data. */
export const heartbeatPayload = (data: Pick<StoreData, 'installId'>, version: string, osName: string) => ({ app: 'gargantua', installId: data.installId, version, os: osName });

/** Due once per local day, and only after the user finished onboarding (where registering is disclosed). */
export const heartbeatDue = (data: Pick<StoreData, 'onboarding' | 'lastHeartbeat'>, day: string) =>
  !!data.onboarding?.done && !data.onboarding.migrated && data.lastHeartbeat !== day;

/** POST with a 10 s timeout; throws on network errors and non-2xx answers. */
export async function postJson(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}
