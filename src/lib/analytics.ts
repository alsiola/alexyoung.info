// Cookieless PostHog. Nothing is stored in the browser unless someone opts out,
// and then only the flag below, which records that choice.
const OPT_OUT_KEY = 'analytics-opt-out';

export function hasOptedOut(): boolean {
  try {
    return localStorage.getItem(OPT_OUT_KEY) === '1';
  } catch {
    return false; // Storage is blocked.
  }
}

/** Returns false if the browser would not save the choice. */
export function setOptOut(optOut: boolean): boolean {
  try {
    if (optOut) localStorage.setItem(OPT_OUT_KEY, '1');
    else localStorage.removeItem(OPT_OUT_KEY);
  } catch {
    return false;
  }
  if (!optOut) void startAnalytics();
  return true;
}

let started = false;

export async function startAnalytics(): Promise<void> {
  if (started || !import.meta.env.PROD || hasOptedOut()) return;
  started = true;
  const { default: posthog } = await import('posthog-js');
  posthog.init('phc_Bj6Y7aeRgYZpXCwgZNnii3arqbWnKwGsmLaRWYJyvsgz', {
    api_host: 'https://eu.i.posthog.com',
    ui_host: 'https://eu.posthog.com',
    defaults: '2026-08-30',
    // Also needs "Cookieless tracking" on in PostHog (Settings > Web analytics), or events are discarded.
    cookieless_mode: 'always',
    person_profiles: 'never',
    // The privacy policy says we don't do these, so a PostHog project setting can't switch them on.
    disable_session_recording: true,
    disable_surveys: true,
    // posthog.opt_out_capturing() does nothing in cookieless mode, so drop events here instead.
    // Checked per event, so opting out takes effect at once, in every open tab.
    before_send: (event) => (hasOptedOut() ? null : event),
  });
}
