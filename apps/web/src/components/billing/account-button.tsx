"use client";

import { UserButton } from "@clerk/nextjs";
import { useMe } from "@/hooks/use-me";
import { clerkEnabled } from "@/lib/auth-config";

/** Clerk's account menu when auth is on; otherwise a label for the local dev user. */
export function AccountButton() {
  const me = useMe();
  if (clerkEnabled) return <UserButton showName appearance={{ elements: { userButtonBox: "flex-row-reverse text-sm" } }} />;
  return (
    <div className="flex items-center gap-2 px-2 text-xs text-muted-foreground">
      <span className="grid size-6 place-items-center rounded-full bg-muted font-medium text-foreground">{me?.user.name?.[0] ?? "D"}</span>
      <span className="truncate">{me?.user.email ?? "dev user"}</span>
    </div>
  );
}
