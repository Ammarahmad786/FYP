"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { isSignedIn } from "@/lib/auth";

const LINKS = [
  { href: "#features", label: "Features" },
  { href: "#how", label: "How it works" },
  { href: "#editor", label: "Editor" },
  { href: "#pricing", label: "Pricing" },
  { href: "#faq", label: "FAQ" },
];

export function LandingNav() {
  const [open, setOpen] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => void isSignedIn().then(setSignedIn), []);

  return (
    <header className="sticky top-3 z-50 mx-auto w-full max-w-5xl px-4">
      <div className="flex items-center justify-between rounded-full border bg-card/90 py-2 pr-2 pl-4 shadow-lg shadow-[#8a5a00]/8 backdrop-blur">
        <Link href="/" className="rounded-lg" aria-label="CreatorSync home">
          <BrandMark />
        </Link>
        <nav className="hidden items-center gap-1 text-sm md:flex" aria-label="Page">
          {LINKS.map((l) => (
            <a key={l.href} href={l.href} className="rounded-full px-3 py-1.5 transition-colors hover:bg-accent">
              {l.label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-1.5">
          {signedIn ? (
            <Button asChild className="h-9 rounded-full px-4">
              <Link href="/dashboard">Open dashboard</Link>
            </Button>
          ) : (
            <>
              <Button asChild variant="ghost" className="h-9 rounded-full px-4 max-sm:hidden">
                <Link href="/sign-in">Log in</Link>
              </Button>
              <Button asChild className="h-9 rounded-full px-4">
                <Link href="/sign-up">Get started</Link>
              </Button>
            </>
          )}
          <Button variant="ghost" size="icon-lg" className="rounded-full md:hidden" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <X /> : <Menu />}
          </Button>
        </div>
      </div>
      <AnimatePresence>
        {open && (
          <motion.nav initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }} className="absolute inset-x-4 mt-2 grid rounded-3xl border bg-card p-2 shadow-xl md:hidden" aria-label="Page">
            {[...LINKS, ...(signedIn ? [] : [{ href: "/sign-in", label: "Log in" }])].map((l) => (
              <a key={l.href} href={l.href} onClick={() => setOpen(false)} className="rounded-2xl px-4 py-3 hover:bg-accent">
                {l.label}
              </a>
            ))}
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
