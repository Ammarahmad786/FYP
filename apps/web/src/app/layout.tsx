import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { dark } from "@clerk/themes";
import {
  Anton,
  Archivo_Black,
  Bangers,
  Barlow_Condensed,
  Bebas_Neue,
  Black_Ops_One,
  Bungee,
  Caveat,
  Fredoka,
  Geist,
  Geist_Mono,
  Inter,
  Kanit,
  Lilita_One,
  Luckiest_Guy,
  Montserrat,
  Noto_Naskh_Arabic,
  Noto_Nastaliq_Urdu,
  Noto_Sans_Devanagari,
  Orbitron,
  Oswald,
  Pacifico,
  Permanent_Marker,
  Playfair_Display,
  Poppins,
  Righteous,
  Rubik,
  Russo_One,
  Space_Grotesk,
  Teko,
} from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { clerkEnabled } from "@/lib/auth-config";
import "./globals.css";

const geistSans = Geist({ variable: "--font-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

// Caption fonts, referenced by BUILT_IN_FONTS in @creatorsync/core/captions/presets.
const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const montserrat = Montserrat({ variable: "--font-montserrat", subsets: ["latin"] });
const poppins = Poppins({ variable: "--font-poppins", subsets: ["latin"], weight: ["600", "700", "800", "900"] });
const bebas = Bebas_Neue({ variable: "--font-bebas", subsets: ["latin"], weight: "400" });
const orbitron = Orbitron({ variable: "--font-orbitron", subsets: ["latin"] });
// The library's other fonts load only when a style uses them, so they aren't preloaded on every page.
// next/font needs literal options in each call (no shared spreads).
const anton = Anton({ subsets: ["latin"], preload: false, variable: "--font-anton", weight: "400" });
const oswald = Oswald({ subsets: ["latin"], preload: false, variable: "--font-oswald" });
const bangers = Bangers({ subsets: ["latin"], preload: false, variable: "--font-bangers", weight: "400" });
const permanentMarker = Permanent_Marker({ subsets: ["latin"], preload: false, variable: "--font-permanent-marker", weight: "400" });
const archivoBlack = Archivo_Black({ subsets: ["latin"], preload: false, variable: "--font-archivo-black", weight: "400" });
const lilita = Lilita_One({ subsets: ["latin"], preload: false, variable: "--font-lilita", weight: "400" });
const luckiest = Luckiest_Guy({ subsets: ["latin"], preload: false, variable: "--font-luckiest", weight: "400" });
const rubik = Rubik({ subsets: ["latin"], preload: false, variable: "--font-rubik" });
const righteous = Righteous({ subsets: ["latin"], preload: false, variable: "--font-righteous", weight: "400" });
const spaceGrotesk = Space_Grotesk({ subsets: ["latin"], preload: false, variable: "--font-space-grotesk" });
const playfair = Playfair_Display({ subsets: ["latin"], preload: false, variable: "--font-playfair" });
const kanit = Kanit({ subsets: ["latin"], preload: false, variable: "--font-kanit", weight: ["700", "800"] });
const barlowCondensed = Barlow_Condensed({ subsets: ["latin"], preload: false, variable: "--font-barlow-condensed", weight: ["700", "800"] });
const russo = Russo_One({ subsets: ["latin"], preload: false, variable: "--font-russo", weight: "400" });
const fredoka = Fredoka({ subsets: ["latin"], preload: false, variable: "--font-fredoka" });
const pacifico = Pacifico({ subsets: ["latin"], preload: false, variable: "--font-pacifico", weight: "400" });
const caveat = Caveat({ subsets: ["latin"], preload: false, variable: "--font-caveat" });
const bungee = Bungee({ subsets: ["latin"], preload: false, variable: "--font-bungee", weight: "400" });
const teko = Teko({ subsets: ["latin"], preload: false, variable: "--font-teko" });
const blackOps = Black_Ops_One({ subsets: ["latin"], preload: false, variable: "--font-black-ops", weight: "400" });
// Script fonts for dubbed captions.
const nastaliq = Noto_Nastaliq_Urdu({ subsets: ["arabic"], preload: false, variable: "--font-nastaliq", weight: ["400", "700"] });
const naskh = Noto_Naskh_Arabic({ subsets: ["arabic"], preload: false, variable: "--font-naskh", weight: ["400", "700"] });
const devanagari = Noto_Sans_Devanagari({ subsets: ["devanagari"], preload: false, variable: "--font-devanagari", weight: ["400", "700"] });

export const metadata: Metadata = {
  title: { default: "CreatorSync", template: "%s · CreatorSync" },
  description: "AI captions, clips and editing for creators.",
};

const fontVars = [
  geistSans,
  geistMono,
  inter,
  montserrat,
  poppins,
  bebas,
  orbitron,
  anton,
  oswald,
  bangers,
  permanentMarker,
  archivoBlack,
  lilita,
  luckiest,
  rubik,
  righteous,
  spaceGrotesk,
  playfair,
  kanit,
  barlowCondensed,
  russo,
  fredoka,
  pacifico,
  caveat,
  bungee,
  teko,
  blackOps,
  nastaliq,
  naskh,
  devanagari,
]
  .map((f) => f.variable)
  .join(" ");

export default function RootLayout({ children }: LayoutProps<"/">) {
  const app = (
    <html lang="en" className={`dark ${fontVars} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <TooltipProvider delayDuration={300}>{children}</TooltipProvider>
        <Toaster position="bottom-right" theme="dark" />
      </body>
    </html>
  );
  return clerkEnabled ? (
    <ClerkProvider appearance={{ theme: dark, variables: { colorPrimary: "oklch(0.66 0.21 293)" } }} signInUrl="/sign-in" signUpUrl="/sign-up">
      {app}
    </ClerkProvider>
  ) : (
    app
  );
}
