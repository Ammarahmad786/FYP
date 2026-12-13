import { exportSPKI, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";

// Clerk session tokens are RS256 JWTs; with CLERK_JWT_KEY the API verifies them without a network
// call. A local key pair stands in for the Clerk instance.
let sign: (claims: Record<string, unknown>, expiresIn?: string) => Promise<string>;
let verifyClerkToken: (token: string) => Promise<string | null>;

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  Object.assign(process.env, {
    DATABASE_URL: "postgresql://unused",
    SIGNING_SECRET: "test-secret-0123456789",
    AUTH_MODE: "clerk",
    CLERK_JWT_KEY: await exportSPKI(publicKey),
    WEB_ORIGIN: "https://app.creatorsync.test",
  });
  sign = (claims, expiresIn = "5m") =>
    new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "ins_test" }).setIssuedAt().setNotBefore("0s").setExpirationTime(expiresIn).sign(privateKey);
  ({ verifyClerkToken } = await import("../auth"));
});

describe("Clerk token verification", () => {
  it("accepts a valid session token from an authorised origin", async () => {
    expect(await verifyClerkToken(await sign({ sub: "user_123", azp: "https://app.creatorsync.test", sid: "sess_1" }))).toBe("user_123");
  });

  it("rejects expired tokens, foreign origins and other signers", async () => {
    expect(await verifyClerkToken(await sign({ sub: "user_123", azp: "https://app.creatorsync.test" }, "-1m"))).toBeNull();
    expect(await verifyClerkToken(await sign({ sub: "user_123", azp: "https://evil.example" }))).toBeNull();
    const other = await generateKeyPair("RS256");
    const forged = await new SignJWT({ sub: "user_123", azp: "https://app.creatorsync.test" }).setProtectedHeader({ alg: "RS256" }).setIssuedAt().setExpirationTime("5m").sign(other.privateKey);
    expect(await verifyClerkToken(forged)).toBeNull();
    expect(await verifyClerkToken("not-a-jwt")).toBeNull();
  });
});
