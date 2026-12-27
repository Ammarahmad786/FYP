import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, AudioLines, Captions, Crop, FileText, FolderLock, Image as ImageIcon, Keyboard, Languages, Layers, Magnet, MicVocal, MousePointerClick, MoveHorizontal, Save, Scissors, Sparkles, Type, Undo2, type LucideIcon } from "lucide-react";
import { DUB_LANGUAGES } from "@creatorsync/core/dub";
import { CAPTION_LIBRARY } from "@creatorsync/core/captions/presets";
import { PLANS, PUBLIC_PLANS } from "@creatorsync/core/plans";
import { PlanCard } from "@/components/billing/plan-card";
import { BrandMark } from "@/components/brand-mark";
import { Faq } from "@/components/landing/faq";
import { HeroEditor } from "@/components/landing/hero-editor";
import { LandingNav } from "@/components/landing/nav";
import { CaptionShowcase } from "@/components/landing/showcase";
import { SmoothScroll } from "@/components/landing/smooth-scroll";
import { Reveal, Stagger, StaggerItem } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const languages = DUB_LANGUAGES.length;
const styles = CAPTION_LIBRARY.length;

const STEPS = [
  { title: "Upload your video", text: "Drop in a reel, a podcast or a lesson. CreatorSync writes down every word and when it was said." },
  { title: "Edit on the timeline", text: "Cut, move and trim clips. Add titles, pictures and music. Your work saves as you go." },
  { title: "Caption or dub it", text: "Pick a caption style, or have your video spoken in another language with matching lips." },
  { title: "Export and post", text: "Download a vertical, square or widescreen video, plus subtitle files if you need them." },
];

const EDITING: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: Scissors, title: "Split and trim", text: "Cut at the playhead or drag either end of a clip." },
  { icon: MoveHorizontal, title: "Drag to reorder", text: "Move one clip or several, and the rest close up." },
  { icon: MousePointerClick, title: "Edit one thing at a time", text: "Every clip, title, picture and sound is its own piece." },
  { icon: Layers, title: "Layers", text: "Put titles, pictures and videos above your footage." },
  { icon: AudioLines, title: "Music and volume", text: "Add sound tracks and set the level of each clip." },
  { icon: Magnet, title: "Snapping and align", text: "Edges line up with clips and the playhead." },
  { icon: Undo2, title: "Undo and redo", text: "Step back through your changes, one at a time." },
  { icon: Keyboard, title: "Keyboard shortcuts", text: "Split, trim, copy and play without the mouse." },
];

const WORKFLOW: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: Sparkles, title: "Clipper", text: "Finds the strongest moments in a long video and suggests different openings for each." },
  { icon: FileText, title: "Edit by text", text: "Delete a sentence from the transcript and it leaves the video too." },
  { icon: AudioLines, title: "Clean up speech", text: "Remove filler words and long pauses in one click." },
  { icon: Crop, title: "Follows the speaker", text: "Keeps faces in frame when wide footage becomes vertical." },
  { icon: Save, title: "Saves as you work", text: "Close the tab and carry on later, from any computer." },
  { icon: FolderLock, title: "Private projects", text: "Your videos and projects are only open to your account." },
];

const FAQ = [
  { q: "What is CreatorSync?", a: "A video editor in your browser that also does the slow parts for you: writing captions, finding short clips in long videos, and dubbing your video into another language." },
  { q: "Can I use it for free?", a: `Yes. The Free plan gives you ${PLANS.FREE.includedSeconds! / 60} minutes of uploads every month with the full timeline editor, captions and clips. Exports are 720p and carry a small CreatorSync mark. You don't need a card.` },
  { q: "What do I get with a paid plan?", a: `Dubbing with lip sync, exports up to 4K, no watermark and more minutes: ${PLANS.PRO.includedSeconds! / 60} a month on Pro and ${PLANS.BUSINESS.includedSeconds! / 60} on Business.` },
  { q: "What uses up my minutes?", a: "Uploading a video uses its length once. Editing it and exporting it again never use any. Unused minutes don't carry over to the next month." },
  { q: "Which languages can I dub into?", a: `${languages} languages, including English, Urdu, Hindi, Arabic and Spanish. Quality differs between languages, so watch the result before you post it.` },
  { q: "Does the dub sound like me?", a: "It copies the tone of your voice from your video and redraws your mouth to match the new words. It works best with one clear speaker facing the camera." },
  { q: "Do I need to install anything?", a: "No. It runs in your browser. A computer is best for long edits, and it works on phones and tablets too." },
];

export default function LandingPage() {
  return (
    <div className="overflow-x-clip">
      <SmoothScroll />
      <LandingNav />

      <main>
        <section className="mx-auto max-w-6xl px-4 pt-16 pb-20 text-center sm:pt-24">
          <Reveal y={16}>
            <h1 className="mx-auto max-w-4xl text-5xl leading-[1.02] font-extrabold tracking-[-0.035em] text-balance sm:text-7xl">
              Cut it, caption it, say it in{" "}
              <span className="relative inline-block px-2 whitespace-nowrap">
                <span aria-hidden className="absolute inset-x-0 inset-y-[6%] -rotate-1 rounded-2xl bg-primary" />
                <span className="relative">{languages} languages</span>
              </span>
            </h1>
          </Reveal>
          <Reveal delay={0.08} y={16}>
            <p className="mx-auto mt-6 max-w-xl text-lg text-muted-foreground">CreatorSync is a video editor that writes your captions, finds your best clips and dubs you in your own voice.</p>
          </Reveal>
          <Reveal delay={0.16} y={16} className="mt-8 flex flex-wrap justify-center gap-3">
            <Cta>Get started free</Cta>
            <Button asChild variant="outline" className="h-12 rounded-full bg-card px-6 text-base">
              <a href="#how">See how it works</a>
            </Button>
          </Reveal>
          <Reveal delay={0.24} y={40} className="mx-auto mt-14 max-w-4xl text-left">
            <HeroEditor />
          </Reveal>
        </section>

        <Section id="features" title="One upload, everything you post" text="Most creators move a video between four apps before it's ready. CreatorSync keeps the whole job in one place.">
          <div className="grid gap-4 lg:grid-cols-6">
            <Feature className="lg:col-span-3" icon={Captions} title={`Captions in ${styles} styles`} text="Timed to each word, in the right script and font for the language. Fix any word by typing.">
              <CaptionShowcase />
            </Feature>
            <Feature className="lg:col-span-3" icon={MicVocal} title="Dubbing in your own voice" text="Your words are translated and spoken in a copy of your voice, then your lips are matched to it.">
              <Dub />
            </Feature>
            <Feature className="lg:col-span-2" icon={Sparkles} title="Clips picked for you" text="A long video becomes a short list of moments, each with a score.">
              <Clips />
            </Feature>
            <Feature className="lg:col-span-2" icon={Crop} title="Every shape" text="Vertical, square or widescreen, with the speaker kept in frame.">
              <Shapes />
            </Feature>
            <Feature className="lg:col-span-2" icon={Languages} title="Right-to-left done right" text="Urdu, Arabic and Hebrew captions read and highlight in the correct order.">
              <div dir="rtl" className="grid h-40 place-items-center rounded-2xl bg-[#1c1608] px-4 text-center font-[family-name:var(--font-nastaliq)] text-3xl leading-[2.1] text-white">
                <span>
                  ہر لفظ <span className="rounded-lg bg-primary px-2 text-primary-foreground">اہم</span> ہے
                </span>
              </div>
            </Feature>
          </div>
        </Section>

        <section id="how" className="scroll-mt-24 bg-primary py-24 text-primary-foreground">
          <div className="mx-auto max-w-6xl px-4">
            <Reveal>
              <h2 className="max-w-2xl text-4xl font-bold tracking-tight sm:text-5xl">From raw video to posted in four steps</h2>
            </Reveal>
            <Stagger className="mt-14 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((s, i) => (
                <StaggerItem key={s.title} className="border-t-2 border-foreground pt-5">
                  <span className="font-heading text-5xl font-extrabold">{i + 1}</span>
                  <h3 className="mt-5 text-xl font-semibold">{s.title}</h3>
                  <p className="mt-2">{s.text}</p>
                </StaggerItem>
              ))}
            </Stagger>
          </div>
        </section>

        <Section id="editor" title="A real editor, not just a trimmer" text="Tracks for video, captions, text, pictures and sound. Pick any single piece and change it without touching the rest.">
          <Reveal>
            <TimelinePicture />
          </Reveal>
          <Stagger className="mt-12 grid gap-x-8 gap-y-9 sm:grid-cols-2 lg:grid-cols-4">
            {EDITING.map(({ icon: Icon, title, text }) => (
              <StaggerItem key={title}>
                <Icon className="size-6 text-primary" />
                <h3 className="mt-3 font-semibold">{title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{text}</p>
              </StaggerItem>
            ))}
          </Stagger>
        </Section>

        <section className="bg-[#1c1608] py-24 text-[#f8f1dd]">
          <div className="mx-auto grid max-w-6xl gap-14 px-4 lg:grid-cols-[1fr_1.6fr]">
            <Reveal>
              <h2 className="text-4xl font-bold tracking-tight sm:text-5xl">Less fiddling, more posting</h2>
              <p className="mt-4 text-[#b3a686]">The jobs around the edit, taken care of.</p>
              <Cta className="mt-8">Create your account</Cta>
            </Reveal>
            <Stagger className="grid gap-x-10 gap-y-9 sm:grid-cols-2">
              {WORKFLOW.map(({ icon: Icon, title, text }) => (
                <StaggerItem key={title} className="flex gap-4">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
                    <Icon className="size-5" />
                  </span>
                  <span>
                    <h3 className="font-semibold">{title}</h3>
                    <p className="mt-1 text-sm text-[#b3a686]">{text}</p>
                  </span>
                </StaggerItem>
              ))}
            </Stagger>
          </div>
        </section>

        <Section id="pricing" title="Start free. Pay when you need more." text="Prices are in US dollars, billed monthly. Cancel whenever you like.">
          <Stagger className="grid gap-5 lg:grid-cols-3">
            {PUBLIC_PLANS.map((tier) => (
              <StaggerItem key={tier} className="h-full">
                <PlanCard tier={tier}>
                  <Button asChild variant={tier === "PRO" ? "default" : "outline"} className="h-11 w-full text-base">
                    <Link href={tier === "FREE" ? "/sign-up" : `/sign-up?plan=${tier}`}>{tier === "FREE" ? "Start free" : `Choose ${PLANS[tier].name}`}</Link>
                  </Button>
                </PlanCard>
              </StaggerItem>
            ))}
          </Stagger>
          <Reveal className="mt-12 overflow-x-auto">
            <Compare />
          </Reveal>
        </Section>

        <section id="faq" className="mx-auto max-w-3xl scroll-mt-24 px-4 pb-24">
          <Reveal>
            <h2 className="mb-10 text-4xl font-bold tracking-tight sm:text-5xl">Questions people ask</h2>
            <Faq items={FAQ} />
          </Reveal>
        </section>

        <section className="px-4 pb-4">
          <Reveal className="relative mx-auto max-w-6xl overflow-hidden rounded-[2.5rem] bg-primary px-6 py-20 text-center text-primary-foreground">
            <h2 className="mx-auto max-w-2xl text-4xl font-extrabold tracking-tight text-balance sm:text-6xl">Your next video is one upload away</h2>
            <Button asChild className="mt-9 h-12 rounded-full bg-foreground px-7 text-base text-background hover:bg-foreground/85">
              <Link href="/sign-up">
                Get started free <ArrowRight />
              </Link>
            </Button>
          </Reveal>
        </section>
      </main>

      <Footer />
    </div>
  );
}

function Cta({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Button asChild className={cn("group h-12 rounded-full px-6 text-base", className)}>
      <Link href="/sign-up">
        {children} <ArrowRight className="transition-transform group-hover:translate-x-1" />
      </Link>
    </Button>
  );
}

function Section({ id, title, text, children }: { id: string; title: string; text: string; children: ReactNode }) {
  return (
    <section id={id} className="mx-auto max-w-6xl scroll-mt-24 px-4 py-24">
      <Reveal className="mb-12 max-w-2xl">
        <h2 className="text-4xl font-bold tracking-tight text-balance sm:text-5xl">{title}</h2>
        <p className="mt-4 text-lg text-muted-foreground">{text}</p>
      </Reveal>
      {children}
    </section>
  );
}

function Feature({ icon: Icon, title, text, className, children }: { icon: LucideIcon; title: string; text: string; className?: string; children: ReactNode }) {
  return (
    <Reveal className={cn("flex flex-col gap-6 rounded-3xl border bg-card p-6 transition-shadow duration-300 hover:shadow-xl hover:shadow-primary/10", className)}>
      <div>
        <h3 className="flex items-center gap-2.5 text-xl font-semibold">
          <Icon className="size-5 text-primary" /> {title}
        </h3>
        <p className="mt-2 text-muted-foreground">{text}</p>
      </div>
      <div className="mt-auto flex-1">{children}</div>
    </Reveal>
  );
}

function Dub() {
  const lines = [
    { from: "Urdu", text: "آج ہم کچھ نیا بنائیں گے", rtl: true, bars: 7 },
    { from: "English", text: "Today we'll make something new", bars: 11 },
    { from: "Spanish", text: "Hoy vamos a crear algo nuevo", bars: 4 },
  ];
  return (
    <ul className="grid h-full content-center gap-2.5 rounded-2xl bg-muted p-4">
      {lines.map((l, i) => (
        <li key={l.from} className={cn("flex items-center gap-4 rounded-xl px-4 py-3", i ? "bg-card" : "bg-primary text-primary-foreground")}>
          <span className="w-14 shrink-0 text-xs font-semibold">{l.from}</span>
          <span dir={l.rtl ? "rtl" : "ltr"} className={cn("flex-1 text-sm font-medium", l.rtl && "font-[family-name:var(--font-nastaliq)] leading-loose")}>
            {l.text}
          </span>
          <span className="flex h-6 items-center gap-[3px]" aria-hidden>
            {Array.from({ length: 12 }, (_, k) => (
              <span key={k} className="w-[3px] rounded-full bg-current opacity-70" style={{ height: `${Math.round(25 + Math.abs(Math.sin(k * l.bars)) * 75)}%` }} />
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Clips() {
  return (
    <div className="flex h-40 items-end gap-1.5 rounded-2xl bg-muted p-4" aria-hidden>
      {[24, 38, 30, 82, 94, 78, 34, 22, 40, 70, 86, 36, 26].map((h, i) => (
        <span key={i} className={cn("flex-1 rounded-md", h > 60 ? "bg-primary" : "bg-foreground/15")} style={{ height: `${h}%` }} />
      ))}
    </div>
  );
}

function Shapes() {
  return (
    <div className="flex h-40 items-center justify-center gap-3 rounded-2xl bg-muted p-4" aria-hidden>
      {["h-28 w-[63px]", "size-20", "h-[54px] w-24"].map((size, i) => (
        <span key={size} className={cn("relative overflow-hidden rounded-lg", size, i === 0 ? "bg-primary" : "bg-foreground")}>
          <span className={cn("absolute bottom-0 left-1/2 h-[45%] w-10 -translate-x-1/2 rounded-t-full", i === 0 ? "bg-foreground" : "bg-primary")} />
          <span className={cn("absolute bottom-[38%] left-1/2 size-6 -translate-x-1/2 rounded-full", i === 0 ? "bg-foreground" : "bg-primary")} />
        </span>
      ))}
    </div>
  );
}

/** What the timeline looks like, track by track. */
function TimelinePicture() {
  const tracks: { icon: LucideIcon; name: string; items: { at: number; w: number; label?: string; on?: boolean }[]; look: string; tall?: boolean }[] = [
    { icon: Type, name: "Text", look: "bg-[#e58a1f] text-[#1c1608]", items: [{ at: 4, w: 20, label: "Episode 12" }, { at: 62, w: 16, label: "Follow for more" }] },
    { icon: ImageIcon, name: "Overlay", look: "bg-[#7fa6b8] text-[#1c1608]", items: [{ at: 30, w: 22, label: "chart.png" }] },
    { icon: Captions, name: "Captions", look: "bg-white/15", items: [0, 13, 25, 40, 52, 66, 80].map((at, i) => ({ at, w: [12, 11, 14, 11, 13, 13, 16][i] })) },
    { icon: Scissors, name: "Video", look: "bg-primary text-primary-foreground", tall: true, items: [{ at: 0, w: 27, label: "1" }, { at: 27.6, w: 19, label: "2", on: true }, { at: 47.2, w: 30, label: "3" }, { at: 77.8, w: 18.2, label: "4" }] },
    { icon: AudioLines, name: "Audio", look: "bg-[#8fae6b] text-[#1c1608]", items: [{ at: 0, w: 96, label: "music.mp3" }] },
  ];
  return (
    <div className="relative overflow-hidden rounded-3xl bg-[#1c1608] p-3 text-[#f8f1dd] shadow-2xl shadow-[#8a5a00]/20 sm:p-5" role="img" aria-label="A timeline with text, overlay, caption, video and audio tracks. One video clip is selected.">
      <div className="relative space-y-1.5">
        {tracks.map(({ icon: Icon, name, items, look, tall }) => (
          <div key={name} className="flex items-center gap-3">
            <span className="flex w-6 shrink-0 items-center gap-2 text-xs text-[#b3a686] sm:w-24">
              <Icon className="size-4" /> <span className="max-sm:hidden">{name}</span>
            </span>
            <div className={cn("relative flex-1 rounded-lg bg-white/4", tall ? "h-16" : "h-9")}>
              {items.map((it) => (
                <span key={it.at} className={cn("absolute inset-y-0.5 truncate rounded-md px-2 text-xs leading-8 font-medium", look, it.on && "ring-3 ring-white")} style={{ left: `${it.at}%`, width: `${it.w}%` }}>
                  {it.label}
                </span>
              ))}
            </div>
          </div>
        ))}
        <div className="pointer-events-none absolute inset-y-0 right-0 left-9 sm:left-27">
          <span className="absolute -inset-y-1 left-[38%] w-0.5 rounded-full bg-white" />
        </div>
      </div>
    </div>
  );
}

function Compare() {
  const yes = "Yes";
  const no = "No";
  const rows: [string, ...string[]][] = [
    ["Upload minutes a month", ...PUBLIC_PLANS.map((p) => String(PLANS[p].includedSeconds! / 60))],
    ["Timeline editor, captions and clips", yes, yes, yes],
    ["Dubbing with lip sync", no, yes, yes],
    ["Best export quality", ...PUBLIC_PLANS.map((p) => (PLANS[p].maxExportHeight === 2160 ? "4K" : `${PLANS[p].maxExportHeight}p`))],
    ["CreatorSync watermark", ...PUBLIC_PLANS.map((p) => (PLANS[p].watermarkRequired ? "Small mark" : "None"))],
  ];
  return (
    <table className="w-full min-w-[540px] text-sm">
      <caption className="sr-only">Plans compared</caption>
      <thead>
        <tr className="text-left">
          <th className="py-3 font-medium text-muted-foreground">Compare plans</th>
          {PUBLIC_PLANS.map((p) => (
            <th key={p} className="py-3 text-base font-semibold">
              {PLANS[p].name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, ...cells]) => (
          <tr key={label} className="border-t">
            <th className="py-3.5 pr-4 text-left font-normal">{label}</th>
            {cells.map((c, i) => (
              <td key={i} className={cn("py-3.5", c === no ? "text-muted-foreground" : "font-medium")}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Footer() {
  const columns = [
    { title: "Product", links: [["Features", "#features"], ["How it works", "#how"], ["Editor", "#editor"], ["Pricing", "#pricing"], ["Questions", "#faq"]] },
    { title: "Account", links: [["Sign up", "/sign-up"], ["Log in", "/sign-in"], ["Reset password", "/forgot-password"], ["Dashboard", "/dashboard"]] },
    { title: "Project", links: [["Source code", "https://github.com/Ammarahmad786/FYP"]] },
  ];
  return (
    <footer className="mx-auto max-w-6xl px-4 pt-16 pb-10">
      <div className="grid gap-10 sm:grid-cols-[1.6fr_1fr_1fr_1fr]">
        <div>
          <BrandMark />
          <p className="mt-3 max-w-xs text-sm text-muted-foreground">Edit, caption, clip and dub your videos in one place.</p>
        </div>
        {columns.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <h3 className="text-sm font-semibold">{c.title}</h3>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
              {c.links.map(([label, href]) => (
                <li key={label}>
                  <a href={href} className="underline-offset-4 hover:text-foreground hover:underline">
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <p className="mt-12 border-t pt-6 text-sm text-muted-foreground">© 2026 CreatorSync. A final year project.</p>
    </footer>
  );
}
