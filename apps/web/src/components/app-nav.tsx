"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CreditCard, FolderKanban, LayoutDashboard, Menu, Scissors, Settings, ShieldCheck } from "lucide-react";
import { AccountButton } from "@/components/billing/account-button";
import { UsageMeter } from "@/components/billing/usage-meter";
import { BrandMark } from "@/components/brand-mark";
import { NavLink } from "@/components/nav-link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useMe } from "@/hooks/use-me";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/projects", label: "My projects", icon: FolderKanban },
  { href: "/clipper", label: "Clipper", icon: Scissors },
  { href: "/billing", label: "Plan and usage", icon: CreditCard, only: "members" },
  { href: "/settings", label: "Settings", icon: Settings },
  { href: "/admin", label: "Admin", icon: ShieldCheck, only: "admins" },
] as const;

function Links({ onNavigate }: { onNavigate?: () => void }) {
  const me = useMe();
  return (
    <nav className="mt-5 flex flex-col gap-1" aria-label="Main" onClick={onNavigate}>
      {NAV.filter((n) => !("only" in n) || (me && (n.only === "admins") === me.user.isAdmin)).map(({ href, label, icon: Icon }) => (
        // The active link depends on the URL, which pages like /clipper/[projectId] only know per request.
        <Suspense key={href} fallback={<span className="px-2.5 py-2 text-sm text-muted-foreground">{label}</span>}>
          <NavLink href={href}>
            <Icon className="size-4" />
            {label}
          </NavLink>
        </Suspense>
      ))}
    </nav>
  );
}

export function Sidebar() {
  return (
    <aside className="sticky top-0 hidden h-svh w-60 shrink-0 flex-col border-r bg-sidebar p-3 md:flex">
      <BrandMark className="px-2 py-1.5" />
      <Links />
      <UsageMeter />
      <div className="mt-3 border-t pt-3">
        <AccountButton />
      </div>
    </aside>
  );
}

export function MobileBar() {
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b bg-background/90 px-3 backdrop-blur md:hidden">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="ghost" size="icon-lg" aria-label="Menu">
            <Menu />
          </Button>
        </DialogTrigger>
        <DialogContent aria-describedby={undefined} className="top-0 left-0 flex h-svh w-72 max-w-[85vw] translate-x-0 translate-y-0 flex-col gap-0 rounded-none bg-sidebar p-4">
          <DialogTitle asChild>
            <BrandMark />
          </DialogTitle>
          <Links onNavigate={() => setOpen(false)} />
          <UsageMeter />
        </DialogContent>
      </Dialog>
      <BrandMark />
      <AccountButton compact />
    </header>
  );
}

/** New accounts choose Start Free or a plan before anything else. Administrators have nothing to choose. */
export function RequireOnboarding() {
  const me = useMe();
  const router = useRouter();
  const pending = !!me && !me.user.isAdmin && !me.user.onboarded;
  useEffect(() => {
    if (pending) router.replace("/welcome");
  }, [pending, router]);
  return null;
}
