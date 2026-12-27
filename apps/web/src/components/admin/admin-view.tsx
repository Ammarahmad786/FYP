"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMe } from "@/hooks/use-me";
import { getAdminStats, getAdminUsers, updateUser, type AdminStats, type AdminUser } from "@/lib/api";
import { minutes, shortDate } from "@/lib/billing-format";
import { PLAN_ORDER, PLANS, type PlanTier } from "@creatorsync/core/plans";

const SEARCH_DELAY_MS = 250;

export function AdminView() {
  const me = useMe();
  if (!me) return <div className="mt-8 h-72 animate-pulse rounded-2xl bg-muted" />;
  // The API refuses these requests too; this only explains why.
  if (!me.user.isAdmin) return <p className="mt-8 rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">Only administrators can open this page.</p>;
  return (
    <>
      <Stats />
      <Users />
    </>
  );
}

function Stats() {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => void getAdminStats().then(setStats, () => setFailed(true)), []);
  if (failed) return <p className="mt-8 text-sm text-destructive">The totals couldn&apos;t be loaded. Reload to try again.</p>;
  const tiles = stats && [
    { label: "People", value: stats.users, detail: `${stats.newUsers} new in 30 days` },
    { label: "Projects", value: stats.projects, detail: "not counting deleted ones" },
    { label: "Exports", value: stats.exports, detail: "finished in 30 days" },
    { label: "Minutes processed", value: minutes(stats.processedSeconds), detail: "in 30 days" },
    { label: "Failed jobs", value: stats.failedJobs, detail: "in 30 days" },
  ];
  return (
    <>
      <dl className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {(tiles ?? Array.from({ length: 5 }, () => null)).map((t, i) => (
          <div key={t?.label ?? i} className="flex min-h-28 flex-col rounded-2xl border bg-card p-4">
            {t && (
              <>
                <dt className="text-sm text-muted-foreground">{t.label}</dt>
                <dd className="mt-1 text-3xl font-bold tabular-nums">{t.value}</dd>
                <dd className="mt-auto text-xs text-muted-foreground">{t.detail}</dd>
              </>
            )}
          </div>
        ))}
      </dl>
      {stats && (
        <p className="mt-3 flex flex-wrap gap-2 text-sm">
          {PLAN_ORDER.map((p) => (
            <Badge key={p} variant="outline" className="bg-card">
              {PLANS[p].name}: {stats.plans[p] ?? 0}
            </Badge>
          ))}
        </p>
      )}
    </>
  );
}

function Users() {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ users: AdminUser[]; total: number; pageSize: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await getAdminUsers(query, page));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [query, page]);
  useEffect(() => {
    const t = window.setTimeout(() => void load(), SEARCH_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [load]);

  const change = async (user: AdminUser, body: { plan?: PlanTier; suspended?: boolean }, done: string) => {
    try {
      await updateUser(user.id, body);
      toast.success(done);
      await load();
    } catch (e) {
      toast.error(`Couldn't change ${user.email}`, { description: (e as Error).message });
    }
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <section className="mt-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold tracking-tight">People</h2>
        <Input
          type="search"
          placeholder="Search by name or email"
          aria-label="Search people"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
          className="h-10 w-full bg-card sm:w-72"
        />
      </div>
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
      <div className="mt-4 overflow-x-auto rounded-2xl border bg-card">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              {["Person", "Joined", "Projects", "Used", "Plan", ""].map((h) => (
                <th key={h} className="px-4 py-2.5 font-medium">
                  {h || <span className="sr-only">Access</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!data && (
              <tr>
                <td colSpan={6} className="py-10">
                  <Loader2 className="mx-auto size-5 animate-spin text-primary" />
                </td>
              </tr>
            )}
            {data?.users.length === 0 && (
              <tr>
                <td colSpan={6} className="py-10 text-center text-muted-foreground">
                  Nobody matches “{query}”.
                </td>
              </tr>
            )}
            {data?.users.map((u) => (
              <tr key={u.id} className="border-t">
                <td className="px-4 py-3">
                  <span className="block font-medium">{u.name || "No name"}</span>
                  <span className="text-xs text-muted-foreground">{u.email}</span>
                </td>
                <td className="px-4 py-3 text-muted-foreground">{shortDate(u.createdAt)}</td>
                <td className="px-4 py-3 tabular-nums">{u.projects}</td>
                <td className="px-4 py-3 tabular-nums">{minutes(u.usedSeconds)} min</td>
                <td className="px-4 py-3">
                  {u.role === "ADMIN" ? (
                    <Badge>Administrator</Badge>
                  ) : u.paidThroughStripe ? (
                    <span title="Paid through Stripe, so it is changed there">{PLANS[u.plan].name} (paid)</span>
                  ) : (
                    <Select value={u.plan} onValueChange={(plan) => void change(u, { plan: plan as PlanTier }, `${u.email} is now on ${PLANS[plan as PlanTier].name}`)}>
                      <SelectTrigger size="sm" className="w-32" aria-label={`Plan for ${u.email}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PLAN_ORDER.map((p) => (
                          <SelectItem key={p} value={p}>
                            {PLANS[p].name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  {u.role !== "ADMIN" && (
                    <Button size="sm" variant={u.suspended ? "outline" : "destructive"} onClick={() => void change(u, { suspended: !u.suspended }, u.suspended ? `${u.email} can log in again` : `${u.email} is suspended and logged out`)}>
                      {u.suspended ? "Restore" : "Suspend"}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-end gap-2 text-sm">
          <Button variant="outline" size="icon-sm" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page">
            <ChevronLeft />
          </Button>
          {page} of {pages}
          <Button variant="outline" size="icon-sm" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page">
            <ChevronRight />
          </Button>
        </div>
      )}
    </section>
  );
}
