import crypto from "node:crypto";
import { Injectable } from "@nestjs/common";
import { ApiError } from "../../../../../../packages/backend-core/src";

export type PaymentWebhookPayload = {
  eventId: string;
  type: "payment.completed" | "payment.failed";
  providerRef: string;
};

@Injectable()
export class PaymentWebhookSigner {
  sign(payload: PaymentWebhookPayload, timestamp: string) {
    return crypto
      .createHmac("sha256", this.secret())
      .update(this.message(payload, timestamp))
      .digest("hex");
  }

  assertValid(
    payload: PaymentWebhookPayload,
    signature: string | undefined,
    timestamp: string | undefined,
  ) {
    if (!signature || !timestamp) {
      throw new ApiError(
        401,
        "Webhook signature and timestamp are required.",
        "WEBHOOK_SIGNATURE_REQUIRED",
      );
    }

    const timestampMs = Number(timestamp);
    if (!Number.isFinite(timestampMs)) {
      throw new ApiError(
        401,
        "Webhook timestamp is invalid.",
        "INVALID_WEBHOOK_TIMESTAMP",
      );
    }

    const ageMs = Math.abs(Date.now() - timestampMs);
    const maxAgeMs = Number(process.env.PAYMENT_WEBHOOK_MAX_AGE_MS ?? "300000");
    if (ageMs > maxAgeMs) {
      throw new ApiError(
        401,
        "Webhook timestamp is stale.",
        "STALE_WEBHOOK_TIMESTAMP",
      );
    }

    if (!/^[a-f0-9]{64}$/i.test(signature)) {
      throw new ApiError(
        401,
        "Webhook signature is invalid.",
        "INVALID_WEBHOOK_SIGNATURE",
      );
    }

    const expected = Buffer.from(this.sign(payload, timestamp), "hex");
    const received = Buffer.from(signature, "hex");

    if (
      expected.length !== received.length ||
      !crypto.timingSafeEqual(expected, received)
    ) {
      throw new ApiError(
        401,
        "Webhook signature is invalid.",
        "INVALID_WEBHOOK_SIGNATURE",
      );
    }
  }

  private message(payload: PaymentWebhookPayload, timestamp: string) {
    return [
      timestamp,
      payload.eventId,
      payload.type,
      payload.providerRef,
    ].join(".");
  }

  private secret() {
    const secret =
      process.env.PAYMENT_WEBHOOK_SECRET ??
      process.env.PAYMENT_SIGNATURE_SECRET;

    if (!secret && process.env.NODE_ENV === "production") {
      throw new Error(
        "PAYMENT_WEBHOOK_SECRET or PAYMENT_SIGNATURE_SECRET is required in production. " +
        "SESSION_SECRET must not be used as a fallback for webhook signing.",
      );
    }

    // Dev/test only: SESSION_SECRET is excluded from the fallback chain so
    // a compromised session secret cannot be used to forge webhook signatures.
    return secret ?? "local-dev-payment-webhook-secret";
  }
}
