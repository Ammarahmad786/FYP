"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ExternalLink, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getPosts, getSocial, publishExport, type PublishedPost, type SocialState } from "@/lib/api";

const waiting = (p: PublishedPost) => p.status === "SCHEDULED" || p.status === "PUBLISHING";

/** Publishes one finished MP4 to any number of connected accounts at once. */
export function PublishDialog({ exportId, title, caption = "", className }: { exportId: string; title: string; caption?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="xs" variant="outline" className={className}>
          <Send /> Publish
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Publish this video</DialogTitle>
          <DialogDescription>It goes to every account you tick, in one go.</DialogDescription>
        </DialogHeader>
        {open && <PublishForm exportId={exportId} title={title} caption={caption} />}
      </DialogContent>
    </Dialog>
  );
}

function PublishForm({ exportId, title, caption }: { exportId: string; title: string; caption: string }) {
  const [social, setSocial] = useState<SocialState | null>(null);
  const [posts, setPosts] = useState<PublishedPost[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [visibility, setVisibility] = useState<"public" | "private">("private");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checks, setChecks] = useState(0);

  useEffect(() => {
    let stale = false;
    Promise.all([getSocial(), getPosts(exportId)]).then(
      ([s, p]) => {
        if (stale) return;
        setSocial(s);
        setPosts(p.posts);
        // Ticks every account this video hasn't gone to yet.
        const sent = new Set(p.posts.filter((x) => x.status !== "FAILED").map((x) => x.accountId));
        setChosen(s.accounts.filter((a) => !sent.has(a.id)).map((a) => a.id));
      },
      (e: Error) => !stale && setError(e.message),
    );
    return () => {
      stale = true;
    };
  }, [exportId]);

  // Instagram has no private posts, so it only counts when the video is for everyone.
  const allowed = (platform: string) => platform !== "INSTAGRAM" || visibility === "public";
  const accountIds = chosen.filter((id) => allowed(social?.accounts.find((a) => a.id === id)?.platform ?? ""));

  const pending = posts.some(waiting);
  useEffect(() => {
    if (!pending) return;
    let stale = false;
    const timer = window.setTimeout(async () => {
      const next = await getPosts(exportId).catch(() => null);
      if (stale) return;
      if (next) setPosts(next.posts);
      setChecks((n) => n + 1);
    }, 2000);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [exportId, pending, checks]);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await publishExport({ exportId, accountIds, title: String(form.get("title")), caption: String(form.get("caption")), visibility });
      setPosts((await getPosts(exportId)).posts);
      setChosen([]);
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  };

  if (!social) return error ? <p className="text-sm text-destructive">{error}</p> : <div className="h-40 animate-pulse rounded-lg bg-muted" />;
  const nameOf = (platform: string) => social.platforms.find((p) => p.platform === platform)?.name ?? platform;
  return (
    <div className="space-y-4">
      {social.accounts.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No accounts are connected yet.{" "}
          <Link href="/settings#social" className="font-medium text-foreground underline">
            Connect YouTube, Instagram or TikTok
          </Link>{" "}
          in Settings first.
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-sm font-medium">Accounts</legend>
            {social.accounts.map((a) => (
              <label key={a.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-primary" disabled={!allowed(a.platform)} checked={accountIds.includes(a.id)} onChange={(e) => setChosen((c) => (e.target.checked ? [...c, a.id] : c.filter((x) => x !== a.id)))} />
                {nameOf(a.platform)} <span className="truncate text-muted-foreground">{allowed(a.platform) ? a.displayName : "always public, so choose Everyone"}</span>
              </label>
            ))}
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="publish-title">Title</Label>
            <Input id="publish-title" name="title" required maxLength={100} defaultValue={title.slice(0, 100)} dir="auto" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="publish-caption">Text and hashtags</Label>
            <textarea id="publish-caption" name="caption" maxLength={2200} rows={4} defaultValue={caption} dir="auto" className="w-full rounded-md border bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          </div>
          <fieldset className="flex gap-4 text-sm">
            <legend className="mb-1.5 text-sm font-medium">Who can see it</legend>
            {(["private", "public"] as const).map((v) => (
              <label key={v} className="flex items-center gap-2">
                <input type="radio" name="visibility" className="size-4 accent-primary" checked={visibility === v} onChange={() => setVisibility(v)} /> {v === "private" ? "Only me" : "Everyone"}
              </label>
            ))}
          </fieldset>
          <p className="text-xs text-muted-foreground">YouTube and TikTok keep posts private until they have approved this site&apos;s app.</p>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" disabled={busy || !accountIds.length}>
            {busy ? <Loader2 className="animate-spin" /> : <Send />} Publish to {accountIds.length} {accountIds.length === 1 ? "account" : "accounts"}
          </Button>
        </form>
      )}
      {posts.length > 0 && (
        <ul className="space-y-2 border-t pt-3 text-sm" aria-live="polite">
          {posts.map((p) => (
            <li key={p.id}>
              <div className="flex items-center gap-2">
                <span className="truncate">
                  {nameOf(p.platform)} <span className="text-muted-foreground">{p.account}</span>
                </span>
                <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs">
                  {waiting(p) && <Loader2 className="size-3.5 animate-spin" />}
                  {waiting(p) ? "Publishing…" : p.status === "PUBLISHED" ? "Published" : "Not published"}
                  {p.url && (
                    <a href={p.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">
                      Open <ExternalLink className="size-3" />
                    </a>
                  )}
                </span>
              </div>
              {p.error && <p className="mt-0.5 text-xs break-words text-destructive">{p.error}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
