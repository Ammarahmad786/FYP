"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { Loader2, LogOut } from "lucide-react";
import { toast } from "sonner";
import { FormError, MIN_PASSWORD_LENGTH, PasswordField, TextField } from "@/components/auth/fields";
import { Button } from "@/components/ui/button";
import { refreshMe, useMe } from "@/hooks/use-me";
import { updateProfile, type Me } from "@/lib/api";
import { SocialAccounts } from "./social-accounts";
import { changePassword, signOut } from "@/lib/auth";
import { shortDate } from "@/lib/billing-format";
import { PLANS } from "@creatorsync/core/plans";

export function SettingsView() {
  const me = useMe();
  if (!me) return <div className="mt-8 h-72 animate-pulse rounded-2xl bg-muted" />;
  return (
    <div className="mt-8 space-y-6">
      <Profile me={me} />
      <Subscription me={me} />
      <div id="social" className="scroll-mt-6">
        <Card title="Social accounts" detail="Connect the accounts you publish to.">
          <SocialAccounts />
        </Card>
      </div>
      <Security me={me} />
    </div>
  );
}

function Card({ title, detail, children }: { title: string; detail?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border bg-card p-6">
      <h2 className="text-lg font-semibold">{title}</h2>
      {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Profile({ me }: { me: Me }) {
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    try {
      await updateProfile({ name: String(form.get("name")).trim(), workspaceName: String(form.get("workspaceName")).trim() });
      refreshMe();
      toast.success("Profile saved");
    } catch (e) {
      toast.error("Couldn't save your profile", { description: (e as Error).message });
    }
    setBusy(false);
  };
  return (
    <Card title="Profile">
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <TextField label="Name" name="name" defaultValue={me.user.name ?? ""} required maxLength={80} autoComplete="name" />
        <TextField label="Channel or brand name" name="workspaceName" defaultValue={me.workspace.name} required maxLength={80} hint="Used for your own watermark" />
        <TextField label="Email" value={me.user.email} readOnly className="text-muted-foreground sm:col-span-1" />
        <div className="flex items-end justify-end">
          <Button type="submit" className="h-11 px-5" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Save profile
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Subscription({ me }: { me: Me }) {
  const { usage } = me;
  return (
    <Card title="Subscription">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm">
          {usage.admin ? (
            "Administrator access: every feature, no limits and nothing to renew."
          ) : (
            <>
              You&apos;re on the <strong>{PLANS[usage.plan].name}</strong> plan.
              {usage.periodEnd && (usage.cancelAtPeriodEnd ? ` It ends on ${shortDate(usage.periodEnd)}.` : ` Your minutes reset on ${shortDate(usage.periodEnd)}.`)}
            </>
          )}
        </p>
        {!usage.admin && (
          <Button asChild variant="outline" className="h-10">
            <Link href="/billing">Plan and usage</Link>
          </Button>
        )}
      </div>
    </Card>
  );
}

function Security({ me }: { me: Me }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const form = new FormData(el);
    setBusy(true);
    setError(null);
    try {
      await changePassword(String(form.get("current")), String(form.get("password")));
      el.reset();
      toast.success("Password changed", { description: "Your other devices have been logged out." });
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <Card title="Password and login" detail={me.user.hasGoogle ? "You can log in with Google." : undefined}>
      {me.user.hasPassword ? (
        <form onSubmit={change} className="grid gap-4 sm:grid-cols-2">
          <PasswordField label="Current password" name="current" autoComplete="current-password" required maxLength={128} />
          <PasswordField label="New password" name="password" autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH} maxLength={128} hint={`At least ${MIN_PASSWORD_LENGTH} characters`} />
          <div className="sm:col-span-2">
            <FormError>{error}</FormError>
          </div>
          <Button type="submit" variant="outline" className="h-10 justify-self-start" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Change password
          </Button>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">
          This account has no password. To add one, use{" "}
          <Link href="/forgot-password" className="font-medium text-foreground underline">
            Reset your password
          </Link>
          .
        </p>
      )}
      <div className="mt-6 border-t pt-5">
        <Button variant="outline" className="h-10" onClick={() => void signOut().catch((e: Error) => toast.error("Couldn't log out", { description: e.message }))}>
          <LogOut /> Log out
        </Button>
      </div>
    </Card>
  );
}
