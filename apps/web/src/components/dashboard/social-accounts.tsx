"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { connectSocial, disconnectSocial, getSocial, type SocialPlatform, type SocialState } from "@/lib/api";

/** Connects the accounts that finished videos can be published to. */
export function SocialAccounts() {
  const [state, setState] = useState<SocialState | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    getSocial().then(
      (s) => !stale && setState(s),
      () => !stale && setFailed(true),
    );
    // The platform sends people back here with the result in the address.
    const url = new URL(window.location.href);
    const connected = url.searchParams.get("connected");
    const error = url.searchParams.get("social_error");
    if (connected || error) {
      url.searchParams.delete("connected");
      url.searchParams.delete("social_error");
      window.history.replaceState(null, "", url);
      if (connected) toast.success(`${connected} connected`);
      else toast.error("Couldn't connect the account", { description: error });
    }
    return () => {
      stale = true;
    };
  }, []);

  const connect = async (platform: SocialPlatform) => {
    setBusy(platform);
    try {
      window.location.assign((await connectSocial(platform)).url);
    } catch (e) {
      toast.error("Couldn't connect the account", { description: (e as Error).message });
      setBusy(null);
    }
  };
  const disconnect = async (id: string) => {
    setBusy(id);
    try {
      await disconnectSocial(id);
      setState((s) => s && { ...s, accounts: s.accounts.filter((a) => a.id !== id) });
    } catch (e) {
      toast.error("Couldn't disconnect the account", { description: (e as Error).message });
    }
    setBusy(null);
  };

  if (failed) return <p className="text-sm text-destructive">Couldn&apos;t load your accounts. Reload the page to try again.</p>;
  if (!state) return <div className="h-32 animate-pulse rounded-lg bg-muted" />;
  return (
    <ul className="divide-y">
      {state.platforms.map(({ platform, name, configured }) => (
        <li key={platform} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
          <div className="min-w-0 space-y-1.5 text-sm">
            <p className="font-medium">{name}</p>
            {state.accounts
              .filter((a) => a.platform === platform)
              .map((a) => (
                <p key={a.id} className="flex items-center gap-2 text-muted-foreground">
                  <span className="truncate">{a.displayName}</span>
                  <Button size="xs" variant="ghost" disabled={!!busy} onClick={() => void disconnect(a.id)} aria-label={`Disconnect ${a.displayName}`}>
                    <Unplug /> Disconnect
                  </Button>
                </p>
              ))}
            {!configured && <p className="text-xs text-muted-foreground">Not set up on this site yet. The site owner needs to add the {name} app keys.</p>}
          </div>
          <Button variant="outline" size="sm" disabled={!configured || !!busy} onClick={() => void connect(platform)}>
            {busy === platform ? <Loader2 className="animate-spin" /> : <Plus />} Connect
          </Button>
        </li>
      ))}
    </ul>
  );
}
