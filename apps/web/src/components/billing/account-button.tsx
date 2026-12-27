"use client";

import Link from "next/link";
import { ChevronsUpDown, CreditCard, LogOut, Settings } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMe } from "@/hooks/use-me";
import { signOut } from "@/lib/auth";
import { cn } from "@/lib/utils";

/** Who is signed in, with settings and log out. */
export function AccountButton({ compact }: { compact?: boolean }) {
  const me = useMe();
  if (!me) return <div className={cn("animate-pulse rounded-full bg-muted", compact ? "size-8" : "h-10 w-full rounded-lg")} />;
  const { user } = me;
  const label = user.name || user.email;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="Account" className={cn("flex items-center gap-2.5 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring", !compact && "w-full px-2 py-1.5 transition-colors hover:bg-sidebar-accent")}>
        <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-foreground text-sm font-semibold text-background">
          {user.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- Google profile picture
            <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-full object-cover" />
          ) : (
            label[0]?.toUpperCase()
          )}
        </span>
        {!compact && (
          <>
            <span className="min-w-0 flex-1 text-xs">
              <span className="block truncate font-medium">{label}</span>
              <span className="block truncate text-muted-foreground">{user.isAdmin ? "Administrator" : user.email}</span>
            </span>
            <ChevronsUpDown className="size-3.5 text-muted-foreground" />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem asChild>
          <Link href="/settings">
            <Settings /> Settings
          </Link>
        </DropdownMenuItem>
        {!user.isAdmin && (
          <DropdownMenuItem asChild>
            <Link href="/billing">
              <CreditCard /> Plan and usage
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut().catch((e: Error) => toast.error("Couldn't log out", { description: e.message }))}>
          <LogOut /> Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
