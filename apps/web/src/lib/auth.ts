// Browser side of sign-in. Every call goes to /api/auth/* on this site (app/api/auth).

export class AuthError extends Error {
  constructor(
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "That email and password don't match.",
  USER_ALREADY_EXISTS: "There's already an account with this email. Log in instead.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "There's already an account with this email. Log in instead.",
  INVALID_TOKEN: "This link has expired or was already used. Ask for a new one.",
  INVALID_PASSWORD: "Your current password isn't right.",
};

async function post<T>(path: string, body: unknown = {}): Promise<T> {
  const res = await fetch(`/api/auth/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => null)) as (T & { code?: string; message?: string }) | null;
  if (res.ok) return data as T;
  if (res.status === 429) throw new AuthError("RATE_LIMITED", "Too many attempts. Wait a minute and try again.");
  throw new AuthError(data?.code, MESSAGES[data?.code ?? ""] ?? data?.message ?? "Something went wrong. Try again.");
}

export const signUp = (name: string, email: string, password: string) => post("sign-up/email", { name, email, password });
export const signIn = (email: string, password: string, rememberMe: boolean) => post("sign-in/email", { email, password, rememberMe });
export const requestPasswordReset = (email: string) => post("request-password-reset", { email, redirectTo: "/reset-password" });
export const resetPassword = (token: string, newPassword: string) => post("reset-password", { token, newPassword });
export const changePassword = (currentPassword: string, newPassword: string) => post("change-password", { currentPassword, newPassword, revokeOtherSessions: true });

/** Whether this browser has a live session. Unlike the API, it answers signed-out visitors without an error. */
export async function isSignedIn(): Promise<boolean> {
  const res = await fetch("/api/auth/get-session").catch(() => null);
  return !!res?.ok && (await res.json().catch(() => null)) !== null;
}

/** Goes to Google and comes back signed in at `next`. */
export async function continueWithGoogle(next: string) {
  const { url } = await post<{ url: string }>("sign-in/social", { provider: "google", callbackURL: next, newUserCallbackURL: next, errorCallbackURL: "/sign-in" });
  window.location.assign(url);
}

/** A full page load afterwards drops everything held in memory about the account. */
export async function signOut() {
  await post("sign-out");
  window.location.assign("/");
}

/** Only paths on this site: `?next=https://elsewhere` must not become an open redirect. */
export function safeNext(next: string | null | undefined, fallback = "/dashboard"): string {
  const site = "http://site.invalid";
  if (!next?.startsWith("/") || !URL.canParse(next, site)) return fallback;
  const url = new URL(next, site);
  return url.origin === site ? url.pathname + url.search + url.hash : fallback;
}
