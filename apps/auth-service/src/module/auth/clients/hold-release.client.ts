import { Injectable } from "@nestjs/common";

function internalServiceSecret() {
  const secret = process.env.INTERNAL_SERVICE_SECRET;
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("INTERNAL_SERVICE_SECRET is required in production.");
  }
  return secret ?? "local-dev-internal-secret";
}

@Injectable()
export class HoldReleaseClient {
  async releaseUserHolds(userId: string) {
    const seatServiceUrl = process.env.SEAT_SERVICE_URL ?? "http://localhost:4002";

    const response = await fetch(
      `${seatServiceUrl}/internal/users/${userId}/logout-release`,
      {
        method: "POST",
        headers: {
          "x-internal-secret": internalServiceSecret(),
        },
      },
    );

    if (!response.ok) {
      return 0;
    }

    const payload = (await response.json()) as { releasedHolds?: number };
    return payload.releasedHolds ?? 0;
  }
}
