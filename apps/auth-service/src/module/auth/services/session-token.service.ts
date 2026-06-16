import crypto from "node:crypto";
import { Injectable } from "@nestjs/common";

const SESSION_COOKIE_NAME =
  process.env.SESSION_COOKIE_NAME ?? "seat_reservation_session";

export const ACCESS_TOKEN_COOKIE_NAME =
  process.env.ACCESS_TOKEN_COOKIE_NAME ?? `${SESSION_COOKIE_NAME}_access`;
export const REFRESH_TOKEN_COOKIE_NAME =
  process.env.REFRESH_TOKEN_COOKIE_NAME ?? `${SESSION_COOKIE_NAME}_refresh`;

const DEFAULT_ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const DEFAULT_REFRESH_TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60;

export type AccessTokenClaims = {
  type: "access";
  userId: string;
  email: string;
  sessionId: string;
  familyId: string;
  issuedAt: number;
  expiresAt: number;
  tokenId: string;
};

function configuredSeconds(
  primaryName: string,
  fallbackName: string | null,
  defaultValue: number,
) {
  const configured = Number(
    process.env[primaryName] ??
      (fallbackName ? process.env[fallbackName] : undefined) ??
      defaultValue,
  );

  return Number.isFinite(configured) && configured > 0 ? configured : defaultValue;
}

export function accessTokenTtlSeconds() {
  return configuredSeconds(
    "ACCESS_TOKEN_TTL_SECONDS",
    null,
    DEFAULT_ACCESS_TOKEN_TTL_SECONDS,
  );
}

export function refreshTokenTtlSeconds() {
  return configuredSeconds(
    "REFRESH_TOKEN_TTL_SECONDS",
    "SESSION_MAX_AGE_SECONDS",
    DEFAULT_REFRESH_TOKEN_TTL_SECONDS,
  );
}

function base64UrlEncode(input: Buffer | string) {
  return Buffer.from(input).toString("base64url");
}

function base64UrlJson(input: unknown) {
  return base64UrlEncode(JSON.stringify(input));
}

function parseJsonPart(part: string) {
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

function timingSafeEqualHex(left: string, right: string) {
  const leftBuffer = Buffer.from(left, "base64url");
  const rightBuffer = Buffer.from(right, "base64url");

  return (
    leftBuffer.length === rightBuffer.length &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer)
  );
}

function accessTokenSecret() {
  const secret =
    process.env.ACCESS_TOKEN_SECRET ??
    process.env.SESSION_SECRET ??
    (process.env.NODE_ENV === "production"
      ? undefined
      : "local-dev-access-token-secret");

  if (!secret) {
    throw new Error(
      "ACCESS_TOKEN_SECRET or SESSION_SECRET is required in production.",
    );
  }

  return secret;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isAccessTokenClaims(value: unknown): value is AccessTokenClaims {
  return (
    isRecord(value) &&
    value.type === "access" &&
    typeof value.userId === "string" &&
    typeof value.email === "string" &&
    typeof value.sessionId === "string" &&
    typeof value.familyId === "string" &&
    typeof value.issuedAt === "number" &&
    typeof value.expiresAt === "number" &&
    typeof value.tokenId === "string"
  );
}

@Injectable()
export class SessionTokenService {
  createRefreshToken() {
    return crypto.randomBytes(48).toString("base64url");
  }

  createFamilyId() {
    return crypto.randomUUID();
  }

  hashRefreshToken(token: string) {
    return crypto.createHash("sha256").update(token).digest("hex");
  }

  refreshTokenExpiresAt() {
    return new Date(Date.now() + refreshTokenTtlSeconds() * 1000);
  }

  accessTokenExpiresAt() {
    return new Date(Date.now() + accessTokenTtlSeconds() * 1000);
  }

  createAccessToken(input: {
    userId: string;
    email: string;
    sessionId: string;
    familyId: string;
  }) {
    const issuedAt = Math.floor(Date.now() / 1000);
    const expiresAt = issuedAt + accessTokenTtlSeconds();
    const header = {
      alg: "HS256",
      typ: "JWT",
    };
    const claims: AccessTokenClaims = {
      type: "access",
      userId: input.userId,
      email: input.email,
      sessionId: input.sessionId,
      familyId: input.familyId,
      issuedAt,
      expiresAt,
      tokenId: crypto.randomUUID(),
    };
    const signingInput = `${base64UrlJson(header)}.${base64UrlJson(claims)}`;
    const signature = crypto
      .createHmac("sha256", accessTokenSecret())
      .update(signingInput)
      .digest("base64url");

    return {
      token: `${signingInput}.${signature}`,
      expiresAt: new Date(expiresAt * 1000),
    };
  }

  verifyAccessToken(token: string) {
    const parts = token.split(".");
    if (parts.length !== 3) {
      return null;
    }

    const [encodedHeader, encodedPayload, signature] = parts;
    const header = parseJsonPart(encodedHeader);
    if (!isRecord(header) || header.alg !== "HS256" || header.typ !== "JWT") {
      return null;
    }

    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const expectedSignature = crypto
      .createHmac("sha256", accessTokenSecret())
      .update(signingInput)
      .digest("base64url");

    if (!timingSafeEqualHex(signature, expectedSignature)) {
      return null;
    }

    const claims = parseJsonPart(encodedPayload);
    if (!isAccessTokenClaims(claims)) {
      return null;
    }

    if (claims.expiresAt <= Math.floor(Date.now() / 1000)) {
      return null;
    }

    return claims;
  }
}
