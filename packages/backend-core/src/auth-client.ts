import { ApiError } from "./api-error";
import { getRequestId, REQUEST_ID_HEADER } from "./request-context";
import type { CurrentUser } from "../../shared/src";

export async function requireUserFromAuthService(
  cookieHeader: string | undefined,
  authorizationHeader?: string | undefined,
  authServiceUrl = process.env.AUTH_SERVICE_URL ?? "http://localhost:4001",
): Promise<CurrentUser> {
  const headers: Record<string, string> = {};
  const requestId = getRequestId();

  if (cookieHeader) {
    headers.cookie = cookieHeader;
  }

  if (authorizationHeader) {
    headers.authorization = authorizationHeader;
  }

  if (requestId) {
    headers[REQUEST_ID_HEADER] = requestId;
  }

  const response = await fetch(`${authServiceUrl}/auth/me`, {
    headers,
  });
  const payload = (await response.json()) as {
    user?: CurrentUser | null;
    error?: { message: string };
  };

  if (!response.ok || !payload.user) {
    throw new ApiError(401, "Authentication is required.", "UNAUTHENTICATED");
  }

  return payload.user;
}
