"use client";

import { useId, useState, type ComponentProps } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export const MIN_PASSWORD_LENGTH = 8; // Also enforced by the server (packages/backend/src/auth.ts).

export function TextField({ label, hint, className, ...props }: { label: string; hint?: string } & ComponentProps<"input">) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} className={cn("h-11 bg-card px-3", className)} aria-describedby={hint ? `${id}-hint` : undefined} {...props} />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

export function PasswordField(props: { label: string; hint?: string } & ComponentProps<"input">) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <div className="relative">
      <TextField {...props} type={shown ? "text" : "password"} className="pr-11" />
      <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? "Hide password" : "Show password"} className="absolute top-[22px] right-0 grid size-11 place-items-center text-muted-foreground hover:text-foreground">
        <Icon className="size-4" />
      </button>
    </div>
  );
}

export function FormError({ children }: { children?: string | null }) {
  return children ? (
    <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
      {children}
    </p>
  ) : null;
}
