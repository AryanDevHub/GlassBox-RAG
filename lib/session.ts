import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

export const SESSION_COOKIE_NAME = "gb_session";
export const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const EVAL_NAMESPACE = "ns_eval-gold-set";

function getSigningSecret(): string {
  const configured = process.env.SESSION_SECRET || process.env.PINECONE_API_KEY;
  if (configured) {
    return configured;
  }
  // Safe deterministic dev-only fallback when neither env var is set
  return createHash("sha256")
    .update(`glassbox-local-dev-${process.cwd()}`)
    .digest("hex");
}

export function buildVersionedNamespace(sessionId: string, version: string): string {
  return version === "0" ? `ns_${sessionId}` : `ns_${sessionId}_${version}`;
}

export function createSignedSessionCookie(
  sessionId: string,
  version: string,
  ttlSeconds = DEFAULT_SESSION_TTL_SECONDS,
  nowSec = Math.floor(Date.now() / 1000)
): string {
  const exp = nowSec + ttlSeconds;
  const payload = `${sessionId}.${version}.${exp}`;
  const signature = createHmac("sha256", getSigningSecret())
    .update(payload)
    .digest("hex");
  return `${payload}.${signature}`;
}

export interface VerifiedSessionToken {
  sessionId: string;
  version: string;
  exp: number;
}

/**
 * Verifies <uuid>.<version>.<exp>.<signature> HMAC-SHA256 token and rejects
 * tampered or expired payloads.
 */
export function verifySignedSessionCookie(
  rawCookie: string | undefined,
  nowSec = Math.floor(Date.now() / 1000)
): VerifiedSessionToken | null {
  if (!rawCookie) return null;
  const parts = rawCookie.split(".");
  if (parts.length !== 4) return null;

  const [sessionId, version, expStr, providedSig] = parts;
  if (!sessionId || !version || !expStr || !providedSig) return null;

  const exp = Number(expStr);
  if (!Number.isInteger(exp) || exp <= nowSec) {
    return null;
  }

  const payload = `${sessionId}.${version}.${expStr}`;
  const expectedSig = createHmac("sha256", getSigningSecret())
    .update(payload)
    .digest("hex");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length) return null;

  if (!timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }

  return { sessionId, version, exp };
}

export function computeExpectedEvalSecret(): string {
  if (process.env.EVAL_SECRET) {
    return process.env.EVAL_SECRET;
  }
  return createHmac("sha256", getSigningSecret())
    .update("glassbox-eval-suite")
    .digest("hex");
}

export function isValidEvalRequest(req: NextRequest): boolean {
  const headerVal = req.headers.get("x-eval-secret");
  if (!headerVal) return false;
  const expected = computeExpectedEvalSecret();
  const a = Buffer.from(headerVal, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface ResolvedSession {
  sessionId: string;
  version: string;
  namespace: string;
  isEval: boolean;
}

/**
 * Resolves the active session strictly from the server-signed HttpOnly cookie
 * (or x-eval-secret header for automated benchmarks).
 */
export function resolveServerSession(
  req: NextRequest,
  options: { createIfMissing: boolean }
): ResolvedSession | null {
  if (isValidEvalRequest(req)) {
    return {
      sessionId: "eval-gold-set",
      version: "0",
      namespace: EVAL_NAMESPACE,
      isEval: true,
    };
  }

  const rawCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const verified = verifySignedSessionCookie(rawCookie);

  if (verified) {
    return {
      sessionId: verified.sessionId,
      version: verified.version,
      namespace: buildVersionedNamespace(verified.sessionId, verified.version),
      isEval: false,
    };
  }

  if (!options.createIfMissing) {
    return null;
  }

  const newSessionId = randomUUID();
  return {
    sessionId: newSessionId,
    version: "0",
    namespace: buildVersionedNamespace(newSessionId, "0"),
    isEval: false,
  };
}

export function attachSessionCookie(
  res: NextResponse,
  cookieValue: string | null
): NextResponse {
  if (!cookieValue) return res;

  res.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: cookieValue,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: DEFAULT_SESSION_TTL_SECONDS,
  });

  return res;
}
