"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2, MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getAuthConfig, type AuthConfig } from "@/lib/api";
import { requestPasswordReset, resetPassword } from "@/lib/auth";
import { FormError, MIN_PASSWORD_LENGTH, PasswordField, TextField } from "./fields";

export function ForgotPasswordForm() {
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void getAuthConfig().then(setConfig, () => {}), []);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email")).trim();
    setBusy(true);
    setError(null);
    try {
      await requestPasswordReset(email);
      setSentTo(email);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  if (sentTo) {
    return (
      <>
        <MailCheck className="size-10 text-primary" />
        <h1 className="mt-4 text-3xl font-bold tracking-tight">Check your email</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          If {sentTo} has an account, a link to choose a new password is on its way. It works once and expires in an hour.
          {config?.email === "console" && " Email isn't set up on this server yet, so the link is in the API's log."}
        </p>
        <Button asChild variant="outline" className="mt-6 h-11">
          <Link href="/sign-in">Back to log in</Link>
        </Button>
      </>
    );
  }
  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight">Reset your password</h1>
      <p className="mt-1.5 text-sm text-muted-foreground">Enter your email and we&apos;ll send you a link to choose a new one.</p>
      <form onSubmit={submit} className="mt-7 space-y-4">
        <TextField label="Email" name="email" type="email" autoComplete="email" required maxLength={254} />
        <FormError>{config?.email === "off" ? "Email isn't set up on this server, so links can't be sent. Ask the administrator to reset your password." : error}</FormError>
        <Button type="submit" className="h-11 w-full text-base" disabled={busy || config?.email === "off"}>
          {busy && <Loader2 className="animate-spin" />} Send link
        </Button>
      </form>
      <Link href="/sign-in" className="mt-6 text-center text-sm font-medium underline-offset-4 hover:underline">
        Back to log in
      </Link>
    </>
  );
}

export function ResetPasswordForm() {
  const params = useSearchParams();
  const token = params.get("token");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password"));
    if (password !== form.get("again")) return setError("The two passwords don't match.");
    setBusy(true);
    setError(null);
    try {
      await resetPassword(token!, password);
      setDone(true);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  if (!token || params.get("error") || done) {
    return (
      <>
        <h1 className="text-3xl font-bold tracking-tight">{done ? "Password changed" : "This link doesn't work"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{done ? "Every device has been logged out. Log in with your new password." : "It has expired or was already used. Ask for a new one."}</p>
        <Button asChild className="mt-6 h-11">
          <Link href={done ? "/sign-in" : "/forgot-password"}>{done ? "Log in" : "Get a new link"}</Link>
        </Button>
      </>
    );
  }
  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight">Choose a new password</h1>
      <form onSubmit={submit} className="mt-7 space-y-4">
        <PasswordField label="New password" name="password" autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH} maxLength={128} hint={`At least ${MIN_PASSWORD_LENGTH} characters`} />
        <PasswordField label="Type it again" name="again" autoComplete="new-password" required maxLength={128} />
        <FormError>{error}</FormError>
        <Button type="submit" className="h-11 w-full text-base" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} Change password
        </Button>
      </form>
    </>
  );
}
