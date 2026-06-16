import { Inject, Injectable } from "@nestjs/common";
import {
  ApiError,
  audit,
  PaymentSigner,
} from "../../../../../../packages/backend-core/src";
import {
  PaymentStatus,
  ReservationStatus,
  SeatStatus,
} from "../../../../../../packages/shared/src";
import { PaymentPresenter } from "../presenters/payment.presenter";
import { PaymentEventPublisher } from "../publishers/payment-event.publisher";
import {
  PaymentRepository,
  type PaymentDbClient,
} from "../repositories/payment.repository";
import {
  PaymentWebhookSigner,
  type PaymentWebhookPayload,
} from "../webhooks/payment-webhook-signer";
import { PaymentExpiryService } from "./payment-expiry.service";

type PaymentTransactionResult = {
  payment: ReturnType<PaymentPresenter["serialize"]>;
  shouldPublish: boolean;
  outboxEventId?: string;
};

type PaymentWithReservation = NonNullable<
  Awaited<ReturnType<PaymentRepository["findPaymentWithReservation"]>>
>;

type CompletePaymentOptions = {
  action: "payment.complete" | "payment.webhook_complete";
  actorId?: string;
  auditIdempotent?: boolean;
  auditHoldExpired?: boolean;
};

type PaymentWebhookResult = {
  duplicate: boolean;
  processed: boolean;
  payment?: ReturnType<PaymentPresenter["serialize"]>;
  shouldPublish?: boolean;
  outboxEventId?: string;
};

@Injectable()
export class PaymentService {
  constructor(
    @Inject(PaymentRepository)
    private readonly repository: PaymentRepository,
    @Inject(PaymentExpiryService)
    private readonly expiry: PaymentExpiryService,
    @Inject(PaymentPresenter)
    private readonly presenter: PaymentPresenter,
    @Inject(PaymentSigner)
    private readonly signer: PaymentSigner,
    @Inject(PaymentEventPublisher)
    private readonly publisher: PaymentEventPublisher,
    @Inject(PaymentWebhookSigner)
    private readonly webhookSigner: PaymentWebhookSigner,
  ) {}

  async start(userId: string, reservationId: string) {
    return this.repository.transaction(async (tx) => {
      await this.expiry.expireStaleHolds(tx);

      const reservation = await this.repository.findReservationWithActivePayment(
        tx,
        reservationId,
      );

      if (!reservation) {
        throw new ApiError(
          404,
          "Reservation was not found.",
          "RESERVATION_NOT_FOUND",
        );
      }

      if (reservation.userId !== userId) {
        throw new ApiError(403, "Reservation access denied.", "FORBIDDEN");
      }

      const existingPayment = reservation.payments[0];
      if (existingPayment) {
        audit({
          service: "payment-service",
          action: "payment.start",
          actorId: userId,
          targetId: existingPayment.id,
          outcome: "success",
          metadata: { reservationId, reused: true },
        });
        return this.presenter.serialize(existingPayment);
      }

      if (reservation.status !== ReservationStatus.HELD) {
        throw new ApiError(
          409,
          `Reservation is ${reservation.status}.`,
          "INVALID_RESERVATION_STATE",
        );
      }

      if (reservation.holdExpiresAt <= new Date()) {
        await this.expiry.expireReservation(tx, reservation);
        throw new ApiError(
          409,
          "Reservation hold has expired.",
          "RESERVATION_EXPIRED",
        );
      }

      try {
        const payment = await this.repository.createPendingPayment(
          tx,
          reservationId,
        );

        audit({
          service: "payment-service",
          action: "payment.start",
          actorId: userId,
          targetId: payment.id,
          outcome: "success",
          metadata: { reservationId, reused: false },
        });

        return this.presenter.serialize(payment);
      } catch (error) {
        if (!this.repository.isUniqueConstraintError(error)) {
          throw error;
        }

        const payment = await this.repository.findLatestActivePayment(
          tx,
          reservationId,
        );

        if (!payment) {
          throw error;
        }

        audit({
          service: "payment-service",
          action: "payment.start",
          actorId: userId,
          targetId: payment.id,
          outcome: "success",
          metadata: { reservationId, reused: true, raceRecovered: true },
        });

        return this.presenter.serialize(payment);
      }
    });
  }

  async complete(userId: string, paymentId: string, checksum: string | null) {
    const result = await this.repository.transaction<PaymentTransactionResult>(async (tx) => {
      const payment = await this.repository.findPaymentWithReservation(
        tx,
        paymentId,
      );

      if (!payment) {
        throw new ApiError(404, "Payment was not found.", "PAYMENT_NOT_FOUND");
      }

      if (payment.reservation.userId !== userId) {
        throw new ApiError(403, "Payment access denied.", "FORBIDDEN");
      }

      this.signer.assertValid(payment, "complete", checksum);

      return this.completePaymentTransaction(tx, payment, {
        action: "payment.complete",
        actorId: userId,
        auditIdempotent: true,
        auditHoldExpired: true,
      });
    });

    if (result.shouldPublish) {
      await this.publisher.paymentCompleted(result.payment);
      if (result.outboxEventId) {
        await this.repository.markOutboxPublished(result.outboxEventId);
      }
    }

    return result.payment;
  }

  async fail(userId: string, paymentId: string, checksum: string | null) {
    const result = await this.repository.transaction<PaymentTransactionResult>(async (tx) => {
      const payment = await this.repository.findPaymentWithReservation(
        tx,
        paymentId,
      );

      if (!payment) {
        throw new ApiError(404, "Payment was not found.", "PAYMENT_NOT_FOUND");
      }

      if (payment.reservation.userId !== userId) {
        throw new ApiError(403, "Payment access denied.", "FORBIDDEN");
      }

      this.signer.assertValid(payment, "fail", checksum);

      if (payment.status === PaymentStatus.COMPLETED) {
        throw new ApiError(
          409,
          "Completed payments cannot be failed.",
          "INVALID_PAYMENT_STATE",
        );
      }

      if (payment.status === PaymentStatus.FAILED) {
        audit({
          service: "payment-service",
          action: "payment.fail",
          actorId: userId,
          targetId: payment.id,
          outcome: "success",
          metadata: { reservationId: payment.reservationId, idempotent: true },
        });
        return {
          payment: this.presenter.serialize(payment),
          shouldPublish: false,
        };
      }

      if (payment.status === PaymentStatus.EXPIRED) {
        throw this.invalidPaymentState(payment);
      }

      const now = new Date();
      const paymentUpdate = await this.repository.markPaymentFailed(
        tx,
        payment.id,
      );

      if (paymentUpdate.count !== 1) {
        const currentPayment = await this.repository.findPayment(tx, payment.id);

        if (!currentPayment) {
          throw new ApiError(404, "Payment was not found.", "PAYMENT_NOT_FOUND");
        }

        if (currentPayment.status === PaymentStatus.FAILED) {
          return {
            payment: this.presenter.serialize(currentPayment),
            shouldPublish: false,
          };
        }

        if (currentPayment.status === PaymentStatus.COMPLETED) {
          throw new ApiError(
            409,
            "Completed payments cannot be failed.",
            "INVALID_PAYMENT_STATE",
          );
        }

        throw this.invalidPaymentState(currentPayment);
      }

      if (payment.reservation.status === ReservationStatus.HELD) {
        await this.repository.cancelReservation(
          tx,
          payment.reservationId,
          now,
          ReservationStatus.CANCELLED,
        );

        await this.repository.releaseHeldSeat(tx, {
          seatId: payment.reservation.seatId,
          reservationId: payment.reservationId,
          availableStatus: SeatStatus.AVAILABLE,
          heldStatus: SeatStatus.HELD,
        });
      }

      const failedPayment = await this.repository.findPayment(tx, payment.id);

      if (!failedPayment) {
        throw new ApiError(404, "Payment was not found.", "PAYMENT_NOT_FOUND");
      }

      audit({
        service: "payment-service",
        action: "payment.fail",
        actorId: userId,
        targetId: payment.id,
        outcome: "success",
        metadata: { reservationId: payment.reservationId },
      });

      return {
        payment: this.presenter.serialize(failedPayment),
        shouldPublish: true,
        outboxEventId: (
          await this.appendPaymentOutbox(tx, "payment.failed", failedPayment)
        ).id,
      };
    });

    if (result.shouldPublish) {
      await this.publisher.paymentFailed(result.payment);
      if (result.outboxEventId) {
        await this.repository.markOutboxPublished(result.outboxEventId);
      }
    }

    return result.payment;
  }

  async handleWebhook(
    payload: PaymentWebhookPayload,
    signature: string | undefined,
    timestamp: string | undefined,
  ) {
    this.webhookSigner.assertValid(payload, signature, timestamp);

    const result = await this.repository.transaction<PaymentWebhookResult>(async (tx) => {
      try {
        await this.repository.createWebhookEvent(tx, {
          providerEventId: payload.eventId,
          providerRef: payload.providerRef,
          type: payload.type,
        });
      } catch (error) {
        if (this.repository.isUniqueConstraintError(error)) {
          return { duplicate: true, processed: false };
        }

        throw error;
      }

      try {
        const payment =
          await this.repository.findPaymentByProviderRefWithReservation(
            tx,
            payload.providerRef,
          );

        if (!payment) {
          throw new ApiError(404, "Payment was not found.", "PAYMENT_NOT_FOUND");
        }

        const transition =
          payload.type === "payment.completed"
            ? await this.completePaymentTransaction(tx, payment, {
                action: "payment.webhook_complete",
              })
            : await this.failProviderPayment(tx, payment);

        await this.repository.markWebhookProcessed(tx, payload.eventId);

        return {
          duplicate: false,
          processed: true,
          ...transition,
        };
      } catch (error) {
        await this.repository.markWebhookFailed(
          tx,
          payload.eventId,
          error instanceof Error ? error.message : String(error),
        );
        throw error;
      }
    });

    if (!result.processed || !result.payment || !result.shouldPublish) {
      return result;
    }

    if (payload.type === "payment.completed") {
      await this.publisher.paymentCompleted(result.payment);
    } else {
      await this.publisher.paymentFailed(result.payment);
    }

    if (result.outboxEventId) {
      await this.repository.markOutboxPublished(result.outboxEventId);
    }

    return result;
  }

  private async reloadCompletedPayment(
    tx: Parameters<PaymentRepository["findPayment"]>[0],
    paymentId: string,
    shouldPublish: boolean,
  ): Promise<PaymentTransactionResult> {
    const completedPayment = await this.repository.findPayment(tx, paymentId);

    if (!completedPayment) {
      throw new ApiError(404, "Payment was not found.", "PAYMENT_NOT_FOUND");
    }

    if (completedPayment.status !== PaymentStatus.COMPLETED) {
      throw this.invalidPaymentState(completedPayment);
    }

    return {
      payment: this.presenter.serialize(completedPayment),
      shouldPublish,
    };
  }

  private async completePaymentTransaction(
    tx: PaymentDbClient,
    payment: PaymentWithReservation,
    options: CompletePaymentOptions,
  ): Promise<PaymentTransactionResult> {
    if (payment.status === PaymentStatus.COMPLETED) {
      if (options.auditIdempotent) {
        audit({
          service: "payment-service",
          action: options.action,
          actorId: options.actorId,
          targetId: payment.id,
          outcome: "success",
          metadata: { reservationId: payment.reservationId, idempotent: true },
        });
      }

      return {
        payment: this.presenter.serialize(payment),
        shouldPublish: false,
      };
    }

    if (
      payment.status === PaymentStatus.FAILED ||
      payment.status === PaymentStatus.EXPIRED
    ) {
      throw this.invalidPaymentState(payment);
    }

    const reservation = payment.reservation;
    const now = new Date();

    if (reservation.status === ReservationStatus.CONFIRMED) {
      await this.repository.markPaymentCompleted(tx, payment.id, now);
      return this.reloadCompletedPayment(tx, payment.id, false);
    }

    if (reservation.status !== ReservationStatus.HELD) {
      throw new ApiError(
        409,
        `Reservation is ${reservation.status}.`,
        "INVALID_RESERVATION_STATE",
      );
    }

    if (reservation.holdExpiresAt <= now) {
      await this.expiry.expireReservation(tx, reservation);
      if (options.auditHoldExpired) {
        audit({
          service: "payment-service",
          action: options.action,
          actorId: options.actorId,
          targetId: payment.id,
          outcome: "blocked",
          reason: "hold_expired",
          metadata: { reservationId: reservation.id },
        });
      }

      throw new ApiError(
        409,
        "Reservation hold has expired.",
        "RESERVATION_EXPIRED",
      );
    }

    const paymentUpdate = await this.repository.markPaymentCompleted(
      tx,
      payment.id,
      now,
    );

    if (paymentUpdate.count !== 1) {
      const currentPayment = await this.repository.findPayment(tx, payment.id);
      if (currentPayment?.status === PaymentStatus.COMPLETED) {
        return {
          payment: this.presenter.serialize(currentPayment),
          shouldPublish: false,
        };
      }
      throw this.invalidPaymentState(currentPayment ?? payment);
    }

    const seatUpdate = await this.repository.reserveHeldSeat(tx, {
      seatId: reservation.seatId,
      reservationId: reservation.id,
      reservedStatus: SeatStatus.RESERVED,
      heldStatus: SeatStatus.HELD,
    });

    if (seatUpdate.count !== 1) {
      throw new ApiError(
        409,
        "Seat is no longer held by this reservation.",
        "SEAT_HOLD_LOST",
      );
    }

    await this.repository.confirmReservation(
      tx,
      reservation.id,
      now,
      ReservationStatus.CONFIRMED,
    );

    const completedPayment = await this.repository.findPayment(tx, payment.id);
    if (!completedPayment) {
      throw new ApiError(404, "Payment was not found.", "PAYMENT_NOT_FOUND");
    }

    const outboxEvent = await this.appendPaymentOutbox(
      tx,
      "payment.completed",
      completedPayment,
    );

    audit({
      service: "payment-service",
      action: options.action,
      actorId: options.actorId,
      targetId: payment.id,
      outcome: "success",
      metadata: { reservationId: reservation.id, seatId: reservation.seatId },
    });

    return {
      payment: this.presenter.serialize(completedPayment),
      shouldPublish: true,
      outboxEventId: outboxEvent.id,
    };
  }

  private async failProviderPayment(
    tx: PaymentDbClient,
    payment: NonNullable<
      Awaited<ReturnType<PaymentRepository["findPaymentWithReservation"]>>
    >,
  ): Promise<PaymentTransactionResult> {
    if (payment.status === PaymentStatus.COMPLETED) {
      throw new ApiError(
        409,
        "Completed payments cannot be failed.",
        "INVALID_PAYMENT_STATE",
      );
    }

    if (payment.status === PaymentStatus.FAILED) {
      return {
        payment: this.presenter.serialize(payment),
        shouldPublish: false,
      };
    }

    if (payment.status === PaymentStatus.EXPIRED) {
      throw this.invalidPaymentState(payment);
    }

    const now = new Date();
    const paymentUpdate = await this.repository.markPaymentFailed(tx, payment.id);
    if (paymentUpdate.count !== 1) {
      const currentPayment = await this.repository.findPayment(tx, payment.id);
      if (currentPayment?.status === PaymentStatus.FAILED) {
        return {
          payment: this.presenter.serialize(currentPayment),
          shouldPublish: false,
        };
      }
      throw this.invalidPaymentState(currentPayment ?? payment);
    }

    if (payment.reservation.status === ReservationStatus.HELD) {
      await this.repository.cancelReservation(
        tx,
        payment.reservationId,
        now,
        ReservationStatus.CANCELLED,
      );

      await this.repository.releaseHeldSeat(tx, {
        seatId: payment.reservation.seatId,
        reservationId: payment.reservationId,
        availableStatus: SeatStatus.AVAILABLE,
        heldStatus: SeatStatus.HELD,
      });
    }

    const failedPayment = await this.repository.findPayment(tx, payment.id);
    if (!failedPayment) {
      throw new ApiError(404, "Payment was not found.", "PAYMENT_NOT_FOUND");
    }

    const outboxEvent = await this.appendPaymentOutbox(
      tx,
      "payment.failed",
      failedPayment,
    );

    audit({
      service: "payment-service",
      action: "payment.webhook_fail",
      targetId: payment.id,
      outcome: "success",
      metadata: { reservationId: payment.reservationId },
    });

    return {
      payment: this.presenter.serialize(failedPayment),
      shouldPublish: true,
      outboxEventId: outboxEvent.id,
    };
  }

  private appendPaymentOutbox(
    tx: PaymentDbClient,
    type: "payment.completed" | "payment.failed",
    payment: {
      id: string;
      reservationId: string;
      status: string;
    },
  ) {
    return this.repository.appendOutboxEvent(tx, type, {
      paymentId: payment.id,
      reservationId: payment.reservationId,
      status: payment.status,
    });
  }

  private invalidPaymentState(payment: { status: string }): ApiError {
    return new ApiError(
      409,
      `Payment is ${payment.status}.`,
      "INVALID_PAYMENT_STATE",
    );
  }
}
