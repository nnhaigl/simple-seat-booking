import crypto from "node:crypto";
import { Injectable } from "@nestjs/common";
import {
  Prisma,
  type ReservationStatus,
  type SeatStatus,
} from "@prisma/client";
import { prisma } from "../../../../../../lib/server/db";
import { PaymentStatus } from "../../../../../../packages/shared/src";

export type PaymentDbClient = Pick<
  typeof prisma,
  | "reservation"
  | "payment"
  | "seat"
  | "webhookEvent"
  | "outboxEvent"
  | "$queryRaw"
>;

export type OutboxEventRow = {
  id: string;
  type: string;
  payload: string;
  attempts: number;
};

@Injectable()
export class PaymentRepository {
  async transaction<T>(fn: (tx: PaymentDbClient) => Promise<T>) {
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await prisma.$transaction(fn, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
      } catch (error) {
        const retryable =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2034";

        if (!retryable || attempt === maxAttempts) {
          throw error;
        }

        // Jitter backoff (10–50 ms) to reduce thundering-herd pressure
        // when many requests hit a serialization conflict simultaneously.
        await new Promise((resolve) =>
          setTimeout(resolve, 10 + Math.random() * 40),
        );
      }
    }

    throw new Error("Transaction retry exhausted.");
  }

  findReservationWithActivePayment(client: PaymentDbClient, reservationId: string) {
    return client.reservation.findUnique({
      where: { id: reservationId },
      include: {
        payments: {
          where: {
            status: {
              in: [PaymentStatus.PENDING, PaymentStatus.COMPLETED],
            },
          },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    });
  }

  findLatestActivePayment(client: PaymentDbClient, reservationId: string) {
    return client.payment.findFirst({
      where: {
        reservationId,
        status: {
          in: [PaymentStatus.PENDING, PaymentStatus.COMPLETED],
        },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  createPendingPayment(client: PaymentDbClient, reservationId: string) {
    return client.payment.create({
      data: {
        reservationId,
        status: PaymentStatus.PENDING,
        providerRef: `mock_${crypto.randomUUID()}`,
        idempotencyKey: crypto.randomUUID(),
      },
    });
  }

  findPaymentWithReservation(client: PaymentDbClient, paymentId: string) {
    return client.payment.findUnique({
      where: { id: paymentId },
      include: {
        reservation: true,
      },
    });
  }

  findPaymentByProviderRefWithReservation(
    client: PaymentDbClient,
    providerRef: string,
  ) {
    return client.payment.findUnique({
      where: { providerRef },
      include: {
        reservation: true,
      },
    });
  }

  findPayment(client: PaymentDbClient, paymentId: string) {
    return client.payment.findUnique({
      where: { id: paymentId },
    });
  }

  markPaymentCompleted(client: PaymentDbClient, paymentId: string, completedAt: Date) {
    return client.payment.updateMany({
      where: {
        id: paymentId,
        status: PaymentStatus.PENDING,
      },
      data: {
        status: PaymentStatus.COMPLETED,
        completedAt,
      },
    });
  }

  markPaymentFailed(client: PaymentDbClient, paymentId: string) {
    return client.payment.updateMany({
      where: {
        id: paymentId,
        status: PaymentStatus.PENDING,
      },
      data: {
        status: PaymentStatus.FAILED,
      },
    });
  }

  reserveHeldSeat(
    client: PaymentDbClient,
    input: {
      seatId: string;
      reservationId: string;
      reservedStatus: SeatStatus;
      heldStatus: SeatStatus;
    },
  ) {
    return client.seat.updateMany({
      where: {
        id: input.seatId,
        status: input.heldStatus,
        currentReservationId: input.reservationId,
      },
      data: {
        status: input.reservedStatus,
        holdExpiresAt: null,
        version: { increment: 1 },
      },
    });
  }

  confirmReservation(
    client: PaymentDbClient,
    reservationId: string,
    confirmedAt: Date,
    status: ReservationStatus,
  ) {
    return client.reservation.update({
      where: { id: reservationId },
      data: {
        status,
        confirmedAt,
      },
    });
  }

  cancelReservation(
    client: PaymentDbClient,
    reservationId: string,
    cancelledAt: Date,
    status: ReservationStatus,
  ) {
    return client.reservation.update({
      where: { id: reservationId },
      data: {
        status,
        cancelledAt,
      },
    });
  }

  releaseHeldSeat(
    client: PaymentDbClient,
    input: {
      seatId: string;
      reservationId: string;
      availableStatus: SeatStatus;
      heldStatus: SeatStatus;
    },
  ) {
    return client.seat.updateMany({
      where: {
        id: input.seatId,
        status: input.heldStatus,
        currentReservationId: input.reservationId,
      },
      data: {
        status: input.availableStatus,
        holdExpiresAt: null,
        currentReservationId: null,
        version: { increment: 1 },
      },
    });
  }

  createWebhookEvent(
    client: PaymentDbClient,
    input: {
      providerEventId: string;
      providerRef: string;
      type: string;
    },
  ) {
    return client.webhookEvent.create({
      data: input,
    });
  }

  markWebhookProcessed(client: PaymentDbClient, providerEventId: string) {
    return client.webhookEvent.update({
      where: { providerEventId },
      data: {
        status: "PROCESSED",
        processedAt: new Date(),
      },
    });
  }

  markWebhookFailed(
    client: PaymentDbClient,
    providerEventId: string,
    error: string,
  ) {
    return client.webhookEvent.update({
      where: { providerEventId },
      data: {
        status: "FAILED",
        error,
      },
    });
  }

  appendOutboxEvent(
    client: PaymentDbClient,
    type: string,
    payload: Record<string, unknown>,
  ) {
    return client.outboxEvent.create({
      data: {
        type,
        payload: JSON.stringify(payload),
        updatedAt: new Date(),
      },
    });
  }

  markOutboxPublished(outboxEventId: string) {
    return prisma.outboxEvent.update({
      where: { id: outboxEventId },
      data: {
        status: "PUBLISHED",
        publishedAt: new Date(),
      },
    });
  }

  claimDueOutbox(limit: number, maxAttempts: number) {
    return prisma.$queryRaw<OutboxEventRow[]>`
      WITH candidate AS (
        SELECT "id"
        FROM "OutboxEvent"
        WHERE "status" IN ('PENDING', 'FAILED')
          AND "attempts" < ${maxAttempts}
          AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${new Date()})
        ORDER BY "createdAt" ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "OutboxEvent" AS outbox
      SET "status" = 'PROCESSING',
          "attempts" = outbox."attempts" + 1,
          "updatedAt" = ${new Date()}
      FROM candidate
      WHERE outbox."id" = candidate."id"
      RETURNING outbox."id", outbox."type", outbox."payload", outbox."attempts"
    `;
  }

  markOutboxFailed(outboxEventId: string, attempts: number, maxAttempts: number) {
    const terminal = attempts >= maxAttempts;
    const delaySeconds = Math.min(300, 2 ** Math.max(0, attempts - 1));

    return prisma.outboxEvent.update({
      where: { id: outboxEventId },
      data: {
        status: terminal ? "DEAD" : "FAILED",
        nextAttemptAt: terminal
          ? null
          : new Date(Date.now() + delaySeconds * 1000),
      },
    });
  }

  isUniqueConstraintError(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    );
  }
}
