"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getAuthConfig, type AuthConfig } from "@/lib/api";
import { continueWithGoogle, isSignedIn, safeNext, signIn, signUp } from "@/lib/auth";
import { FormError, MIN_PASSWORD_LENGTH, PasswordField, TextField } from "./fields";

/** Log in and sign up: the same page with one more field. */
export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const creating = mode === "sign-up";
  const params = useSearchParams();
  const plan = params.get("plan");
  // New people choose Start Free or a plan first; the choice made on the landing page is kept.
  const next = safeNext(params.get("next"), creating ? `/welcome${plan ? `?plan=${encodeURIComponent(plan)}` : ""}` : "/dashboard");
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [busy, setBusy] = useState<"form" | "google" | null>(null);
  const [error, setError] = useState<string | null>(params.get("error") ? googleError(params.get("error")!) : null);

  useEffect(() => {
    getAuthConfig().then(
      async (c) => {
        setConfig(c);
        // Already signed in, or a server without accounts: nothing to do here.
        if (c.mode === "dev" || (await isSignedIn())) window.location.replace(next);
      },
      () => setError("CreatorSync's server can't be reached. Try again in a moment."),
    );
  }, [next]);

  const run = async (kind: "form" | "google", action: () => Promise<unknown>) => {
    setBusy(kind);
    setError(null);
    try {
      await action();
      // A full load, so nothing remembered from before signing in is shown.
      if (kind === "form") window.location.assign(next);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    void run("form", () => (creating ? signUp(text("name").trim(), text("email").trim(), text("password")) : signIn(text("email").trim(), text("password"), form.has("remember"))));
  };
  const other = params.size ? `?${params}` : "";

  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight">{creating ? "Create your account" : "Welcome back"}</h1>
      <p className="mt-1.5 text-sm text-muted-foreground">{creating ? "Start with 10 free minutes a month. No card needed." : "Log in to carry on editing."}</p>

      {config?.google && (
        <>
          <Button variant="outline" className="mt-7 h-11 w-full bg-card" disabled={!!busy} onClick={() => void run("google", () => continueWithGoogle(next))}>
            {busy === "google" ? <Loader2 className="animate-spin" /> : <GoogleMark />} Continue with Google
          </Button>
          <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">or</div>
        </>
      )}

      <form onSubmit={submit} className={config?.google ? "space-y-4" : "mt-7 space-y-4"}>
        {creating && <TextField label="Name" name="name" autoComplete="name" required maxLength={80} />}
        <TextField label="Email" name="email" type="email" autoComplete="email" required maxLength={254} />
        <PasswordField label="Password" name="password" autoComplete={creating ? "new-password" : "current-password"} required minLength={creating ? MIN_PASSWORD_LENGTH : 1} maxLength={128} hint={creating ? `At least ${MIN_PASSWORD_LENGTH} characters` : undefined} />
        {!creating && (
          <div className="flex items-center justify-between text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" name="remember" defaultChecked className="size-4 accent-primary" /> Keep me logged in
            </label>
            <Link href="/forgot-password" className="font-medium underline-offset-4 hover:underline">
              Forgot password?
            </Link>
          </div>
        )}
        <FormError>{error}</FormError>
        <Button type="submit" className="h-11 w-full text-base" disabled={!!busy}>
          {busy === "form" && <Loader2 className="animate-spin" />} {creating ? "Create account" : "Log in"}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        {creating ? "Already have an account?" : "New to CreatorSync?"}{" "}
        <Link href={`${creating ? "/sign-in" : "/sign-up"}${other}`} className="font-semibold text-foreground underline-offset-4 hover:underline">
          {creating ? "Log in" : "Create an account"}
        </Link>
      </p>
    </>
  );
}

function googleError(code: string): string {
  if (code === "account_not_linked") return "This email already has a password here. Log in with the password instead.";
  if (code === "access_denied") return "Google sign-in was cancelled.";
  return "Google sign-in didn't work. Try again, or use your email.";
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.1h6.6a5.7 5.7 0 0 1-2.4 3.7v3h3.9c2.3-2.1 3.4-5.2 3.4-8.6Z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.4 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.2v3.1A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.3 14.3a7.4 7.4 0 0 1 0-4.6V6.6H1.2a12 12 0 0 0 0 10.8l4.1-3.1Z" />
      <path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.4-3.3A12 12 0 0 0 1.2 6.6l4.1 3.1c1-2.9 3.6-5 6.7-5Z" />
    </svg>
  );
}
