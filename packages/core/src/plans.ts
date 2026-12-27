// Plan catalogue shared by the API (enforcement), billing (Stripe sync) and the web pricing page.
// Credits are seconds of source media processed; exports and re-renders are free.

export type PlanTier = "FREE" | "PRO" | "BUSINESS" | "ENTERPRISE";

export interface Plan {
  tier: PlanTier;
  name: string;
  /** USD per month; null = contact sales. */
  priceUsd: number | null;
  /** Monthly allowance in seconds; null = unlimited. */
  includedSeconds: number | null;
  maxExportHeight: 720 | 1080 | 2160;
  watermarkRequired: boolean;
  features: string[];
}

export const PLANS: Record<PlanTier, Plan> = {
  FREE: {
    tier: "FREE",
    name: "Free",
    priceUsd: 0,
    includedSeconds: 10 * 60,
    maxExportHeight: 720,
    watermarkRequired: true,
    features: ["10 upload minutes a month", "Full timeline editor", "AI clips and captions", "720p exports", "CreatorSync watermark"],
  },
  PRO: {
    tier: "PRO",
    name: "Pro",
    priceUsd: 19,
    includedSeconds: 60 * 60,
    maxExportHeight: 2160,
    watermarkRequired: false,
    features: ["60 upload minutes a month", "AI dubbing with lip sync", "Exports up to 4K", "No watermark", "Everything in Free"],
  },
  BUSINESS: {
    tier: "BUSINESS",
    name: "Business",
    priceUsd: 49,
    includedSeconds: 300 * 60,
    maxExportHeight: 2160,
    watermarkRequired: false,
    features: ["300 upload minutes a month", "AI dubbing with lip sync", "Exports up to 4K", "No watermark", "Everything in Pro"],
  },
  ENTERPRISE: {
    tier: "ENTERPRISE",
    name: "Enterprise",
    priceUsd: null,
    includedSeconds: null,
    maxExportHeight: 2160,
    watermarkRequired: false,
    features: ["Unlimited upload minutes", "AI dubbing with lip sync", "Exports up to 4K", "No watermark"],
  },
};

/** Plans people can choose themselves. Enterprise is given by an administrator. */
export const PUBLIC_PLANS: PlanTier[] = ["FREE", "PRO", "BUSINESS"];

export const PLAN_ORDER: PlanTier[] = ["FREE", "PRO", "BUSINESS", "ENTERPRISE"];

/** Credits are charged per started second, so a 59.2 s upload costs 60 s. */
export function billableSeconds(durationMs: number): number {
  return Math.max(1, Math.ceil(durationMs / 1000));
}

export const WATERMARK_TEXT = "Made with CreatorSync";
