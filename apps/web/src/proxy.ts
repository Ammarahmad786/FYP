import { NextResponse, type NextRequest } from "next/server";

// A quick check that keeps signed-out visitors out of the app's pages. It only looks for the cookie;
// the API verifies the session on every request, so this protects the experience, not the data.
const SESSION_COOKIES = ["creatorsync.session_token", "__Secure-creatorsync.session_token"];
const MODE_TTL_MS = 60_000;
let known: { dev: boolean; at: number } | null = null;

/** With AUTH_MODE=dev the API treats everyone as the local developer, so there is nothing to sign in to. */
async function devMode(): Promise<boolean> {
  if (known && Date.now() - known.at < MODE_TTL_MS) return known.dev;
  try {
    const res = await fetch(`${process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000"}/v1/auth/config`, { signal: AbortSignal.timeout(2000) });
    known = { dev: ((await res.json()) as { mode?: string }).mode === "dev", at: Date.now() };
    return known.dev;
  } catch {
    return false;
  }
}

export default async function proxy(req: NextRequest) {
  if (SESSION_COOKIES.some((name) => req.cookies.has(name)) || (await devMode())) return NextResponse.next();
  const url = new URL("/sign-in", req.url);
  url.searchParams.set("next", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/dashboard/:path*", "/projects/:path*", "/clipper/:path*", "/studio/:path*", "/billing/:path*", "/settings/:path*", "/admin/:path*", "/welcome/:path*"],
};
