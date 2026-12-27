// Sign-in lives on the web app's own address, so the session cookie does too. Requests are passed to
// the API, which runs Better Auth (packages/backend/src/auth.ts).

const api = () => process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const PASS_ON = ["accept", "content-type", "cookie", "origin", "referer", "user-agent", "x-forwarded-for"];

async function forward(req: Request): Promise<Response> {
  const { pathname, search } = new URL(req.url);
  const headers = new Headers();
  for (const name of PASS_ON) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  let res: Response;
  try {
    res = await fetch(`${api()}${pathname}${search}`, { method: req.method, headers, body: req.method === "GET" ? undefined : await req.text(), redirect: "manual", cache: "no-store" });
  } catch {
    return Response.json({ message: "CreatorSync's server can't be reached. Try again in a moment." }, { status: 502 });
  }
  const out = new Headers();
  for (const name of ["content-type", "location", "retry-after"]) {
    const value = res.headers.get(name);
    if (value) out.set(name, value);
  }
  for (const cookie of res.headers.getSetCookie()) out.append("set-cookie", cookie);
  return new Response(res.body, { status: res.status, headers: out });
}

export { forward as GET, forward as POST };
