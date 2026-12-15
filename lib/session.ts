import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

export const SESSION_COOKIE_NAME = "gb_session";
const EVAL_NAMESPACE = "ns_eval-gold-set";

function getSigningSecret(): string {
  const secret = process.env.SESSION_SECRET || process.env.PINECONE_API_KEY;
  if (!secret) {
    throw new Error("Server session signing key is not configured.");
  }
  return secret;
}

function signSessionId(sessionId: string): string {
  const hmac = createHmac("sha256", getSigningSecret())
    .update(sessionId)
    .digest("hex");
  return `${sessionId}.${hmac}`;
}

function verifySignedSession(rawCookie: string | undefined): string | null {
  if (!rawCookie) return null;
  const dotIdx = rawCookie.lastIndexOf(".");
  if (dotIdx <= 0) return null;

  const sessionId = rawCookie.slice(0, dotIdx);
  const providedSig = rawCookie.slice(dotIdx + 1);
  if (!sessionId || !providedSig) return null;

  const expectedSig = createHmac("sha256", getSigningSecret())
    .update(sessionId)
    .digest("hex");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length) return null;

  return timingSafeEqual(providedBuf, expectedBuf) ? sessionId : null;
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
  namespace: string;
  cookieToSet: string | null;
  isEval: boolean;
}

/**
 * Resolves the Pinecone namespace strictly on the server via an HMAC-signed
 * HttpOnly cookie (or verified x-eval-secret header for automated benchmarks).
 */
export function resolveServerSession(
  req: NextRequest,
  options: { createIfMissing: boolean }
): ResolvedSession | null {
  if (isValidEvalRequest(req)) {
    return {
      namespace: EVAL_NAMESPACE,
      cookieToSet: null,
      isEval: true,
    };
  }

  const rawCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const verifiedId = verifySignedSession(rawCookie);

  if (verifiedId) {
    return {
      namespace: `ns_${verifiedId}`,
      cookieToSet: null,
      isEval: false,
    };
  }

  if (!options.createIfMissing) {
    return null;
  }

  const newSessionId = randomUUID();
  return {
    namespace: `ns_${newSessionId}`,
    cookieToSet: signSessionId(newSessionId),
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
    maxAge: 60 * 60 * 24 * 7,
  });

  return res;
}
