import crypto from "node:crypto";
import { ApiError } from "./api-error";

export type PaymentChecksumAction = "complete" | "fail";

export type SignablePayment = {
  id: string;
  reservationId: string;
  providerRef: string;
  idempotencyKey: string;
};

export class PaymentSigner {
  checksums(payment: SignablePayment) {
    return {
      complete: this.checksum(payment, "complete"),
      fail: this.checksum(payment, "fail"),
    };
  }

  assertValid(
    payment: SignablePayment,
    action: PaymentChecksumAction,
    receivedChecksum: string | null,
  ) {
    if (!receivedChecksum) {
      throw new ApiError(
        401,
        "Payment checksum is required.",
        "PAYMENT_CHECKSUM_REQUIRED",
      );
    }

    if (!/^[a-f0-9]{64}$/i.test(receivedChecksum)) {
      throw new ApiError(
        401,
        "Payment checksum is invalid.",
        "INVALID_PAYMENT_CHECKSUM",
      );
    }

    const expected = Buffer.from(this.checksum(payment, action), "hex");
    const received = Buffer.from(receivedChecksum, "hex");

    if (
      expected.length !== received.length ||
      !crypto.timingSafeEqual(expected, received)
    ) {
      throw new ApiError(
        401,
        "Payment checksum is invalid.",
        "INVALID_PAYMENT_CHECKSUM",
      );
    }
  }

  private checksum(payment: SignablePayment, action: PaymentChecksumAction) {
    const payload = [
      "payment",
      action,
      payment.id,
      payment.reservationId,
      payment.providerRef,
      payment.idempotencyKey,
    ].join(":");

    return crypto
      .createHmac("sha256", this.secret())
      .update(payload)
      .digest("hex");
  }

  private secret() {
    const secret = process.env.PAYMENT_SIGNATURE_SECRET;

    if (!secret && process.env.NODE_ENV === "production") {
      throw new Error(
        "PAYMENT_SIGNATURE_SECRET is required in production. " +
        "SESSION_SECRET must not be used as a fallback for payment signing.",
      );
    }

    // Dev/test only: allow SESSION_SECRET as a convenience fallback so a
    // minimal .env only needs one secret. Never accepted in production.
    return secret ?? process.env.SESSION_SECRET ?? "local-dev-payment-signature-secret";
  }
}
