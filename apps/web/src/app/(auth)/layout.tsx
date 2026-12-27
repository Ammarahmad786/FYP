import Link from "next/link";
import { Captions, Languages, Scissors } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";

const POINTS = [
  { icon: Scissors, text: "Cut, move and trim every clip on a real timeline" },
  { icon: Captions, text: "Captions timed to each word, in dozens of styles" },
  { icon: Languages, text: "Dub your video into another language, in your own voice" },
];

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="grid min-h-svh lg:grid-cols-[1fr_1.05fr]">
      <main className="flex flex-col px-5 py-6 sm:px-10">
        <Link href="/" className="self-start rounded-lg" aria-label="CreatorSync home">
          <BrandMark />
        </Link>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">{children}</div>
      </main>
      <aside className="relative hidden overflow-hidden bg-primary p-12 text-primary-foreground lg:flex lg:flex-col lg:justify-end">
        <Tracks />
        <h2 className="relative max-w-md text-4xl leading-[1.05] font-bold tracking-tight">Record once. Publish everywhere.</h2>
        <ul className="relative mt-8 space-y-4">
          {POINTS.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-center gap-3 font-medium">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-foreground text-[#f5b700]">
                <Icon className="size-4" />
              </span>
              {text}
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

/** Timeline tracks as decoration. */
function Tracks() {
  const rows = [
    [18, 30, 22],
    [40, 26],
    [12, 24, 34, 16],
    [52, 20],
    [26, 38],
  ];
  return (
    <div aria-hidden className="absolute inset-x-0 top-0 -rotate-6 space-y-4 pt-10 opacity-90">
      {rows.map((row, i) => (
        <div key={i} className="flex gap-3" style={{ marginLeft: `${(i % 3) * 7 - 6}%` }}>
          {row.map((w, k) => (
            <span key={k} className={(i + k) % 3 ? "h-12 rounded-xl bg-white/35" : "h-12 rounded-xl bg-foreground/90"} style={{ width: `${w}%` }} />
          ))}
        </div>
      ))}
    </div>
  );
}
