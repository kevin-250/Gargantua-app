/**
 * "Continue with GitHub" via GitHub's device flow: no server, no redirect URL, no client secret.
 * The token is used once to read the name and email, then dropped (never saved).
 */

type Json = Record<string, unknown>;
const post = async (url: string, body: Json): Promise<Json> => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
  return res.json();
};
const api = async (token: string, p: string) => {
  const res = await fetch(`https://api.github.com${p}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'Gargantua' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
  return res.json();
};

/** What to do with one access_token poll answer. */
export function pollStep(r: Json, intervalS: number): { token: string } | { waitS: number } | { error: string } {
  if (typeof r.access_token === 'string') return { token: r.access_token };
  if (r.error === 'authorization_pending') return { waitS: intervalS };
  // GitHub asks us to poll slower; it sends the new interval (or add 5 s as its docs say).
  if (r.error === 'slow_down') return { waitS: typeof r.interval === 'number' ? r.interval : intervalS + 5 };
  if (r.error === 'access_denied') return { error: 'You cancelled the GitHub sign-in.' };
  if (r.error === 'expired_token') return { error: 'The code expired. Try again.' };
  return { error: `GitHub sign-in failed (${String(r.error ?? 'unknown')}).` };
}

let pending: { clientId: string; deviceCode: string; intervalS: number; expiresAt: number } | null = null;

/** Step 1: get a code for the user to enter at github.com/login/device. */
export async function githubStart(clientId: string) {
  if (!clientId) throw new Error('GitHub sign-in is not set up');
  const r = await post('https://github.com/login/device/code', { client_id: clientId, scope: 'read:user user:email' });
  if (typeof r.device_code !== 'string' || typeof r.user_code !== 'string') throw new Error('GitHub sign-in failed');
  pending = { clientId, deviceCode: r.device_code, intervalS: Number(r.interval) || 5, expiresAt: Date.now() + (Number(r.expires_in) || 900) * 1000 };
  return { userCode: r.user_code, url: String(r.verification_uri ?? 'https://github.com/login/device') };
}

/** Public profile facts sent with the registration, so the admin knows who signed up. */
export type GithubProfile = import('../shared/model').GithubProfile;
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const s = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
export const profileOf = (u: Record<string, unknown>): GithubProfile => ({
  login: String(u.login ?? ''),
  id: n(u.id),
  name: s(u.name),
  avatarUrl: s(u.avatar_url),
  company: s(u.company),
  blog: s(u.blog),
  location: s(u.location),
  followers: n(u.followers),
  publicRepos: n(u.public_repos),
  createdAt: s(u.created_at),
});

/** Step 2: wait until the user approves, then return their name, primary verified email and public profile. */
export async function githubWait(): Promise<{ name: string; email: string; profile: GithubProfile }> {
  const p = pending;
  if (!p) throw new Error('Start GitHub sign-in first');
  let wait = p.intervalS;
  while (pending === p && Date.now() < p.expiresAt) {
    await new Promise((r) => setTimeout(r, wait * 1000));
    if (pending !== p) break; // a newer sign-in replaced this one
    const step = pollStep(
      await post('https://github.com/login/oauth/access_token', {
        client_id: p.clientId,
        device_code: p.deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
      wait,
    );
    if ('waitS' in step) {
      wait = step.waitS;
      continue;
    }
    pending = null;
    if ('error' in step) throw new Error(step.error);
    const [user, emails] = await Promise.all([api(step.token, '/user'), api(step.token, '/user/emails')]);
    const primary = (emails as { email: string; primary: boolean; verified: boolean }[]).find((e) => e.primary && e.verified);
    // No verified primary email: use the GitHub no-reply address so registration still has one.
    const email = primary?.email ?? `${user.id}+${user.login}@users.noreply.github.com`;
    return { name: String(user.name || user.login || ""), email, profile: profileOf(user) };
  }
  throw new Error(pending === p ? 'The code expired. Try again.' : 'Cancelled');
}
