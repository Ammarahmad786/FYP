import { Suspense } from "react";
import { CreditCard, FolderKanban, Palette, Scissors, Users } from "lucide-react";
import { AccountButton } from "@/components/billing/account-button";
import { UsageMeter, WorkspaceCard } from "@/components/billing/usage-meter";
import { BrandMark } from "@/components/brand-mark";
import { NavLink } from "@/components/nav-link";
import { Badge } from "@/components/ui/badge";

const NAV = [
  { href: "/projects", label: "Projects", icon: FolderKanban, ready: true },
  { href: "/clipper", label: "Clipper", icon: Scissors, ready: true },
  { href: "#", label: "Brand kits", icon: Palette, ready: false },
  { href: "#", label: "Team", icon: Users, ready: false },
  { href: "/billing", label: "Billing", icon: CreditCard, ready: true },
];

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-svh">
      <aside className="sticky top-0 hidden h-svh w-60 shrink-0 flex-col border-r bg-sidebar p-3 md:flex">
        <BrandMark className="px-2 py-1.5" />
        <WorkspaceCard />
        <nav className="mt-4 flex flex-col gap-0.5">
          {NAV.map(({ href, label, icon: Icon, ready }) =>
            ready ? (
              // The active link depends on the URL, which pages like /clipper/[projectId] only know per request.
              <Suspense key={label} fallback={<span className="px-2.5 py-2 text-sm text-muted-foreground">{label}</span>}>
                <NavLink href={href}>
                  <Icon className="size-4" />
                  {label}
                </NavLink>
              </Suspense>
            ) : (
              <span
                key={label}
                className="flex cursor-not-allowed items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-muted-foreground"
              >
                <Icon className="size-4" />
                {label}
                <Badge variant="outline" className="ml-auto text-[10px]">
                  Soon
                </Badge>
              </span>
            ),
          )}
        </nav>
        <UsageMeter />
        <div className="mt-3 border-t pt-3">
          <AccountButton />
        </div>
      </aside>
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}
