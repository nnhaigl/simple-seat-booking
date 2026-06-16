import { Injectable } from "@nestjs/common";
import {
  Prisma,
  type PrismaClient,
  type ReservationStatus,
  type SeatStatus,
} from "@prisma/client";
import { prisma } from "../../../../../../lib/server/db";

export type SeatDbClient = Pick<
  PrismaClient,
  "reservation" | "payment" | "seat" | "$queryRaw"
>;

@Injectable()
export class SeatRepository {
  async transaction<T>(fn: (tx: SeatDbClient) => Promise<T>) {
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

  findSeats() {
    return prisma.seat.findMany({
      orderBy: { label: "asc" },
    });
  }

  findSeatById(client: SeatDbClient, seatId: string) {
    return client.seat.findUnique({
      where: { id: seatId },
    });
  }

  createHeldReservation(
    client: SeatDbClient,
    data: {
      seatId: string;
      userId: string;
      status: ReservationStatus;
      holdExpiresAt: Date;
    },
  ) {
    return client.reservation.create({
      data,
      include: {
        seat: true,
        payments: {
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    });
  }

  holdSeatForReservation(
    client: SeatDbClient,
    input: {
      seatId: string;
      reservationId: string;
      holdExpiresAt: Date;
      now: Date;
      heldStatus: SeatStatus;
      availableStatus: SeatStatus;
    },
  ) {
    return client.seat.updateMany({
      where: {
        id: input.seatId,
        OR: [
          { status: input.availableStatus },
          {
            status: input.heldStatus,
            holdExpiresAt: { lt: input.now },
          },
        ],
      },
      data: {
        status: input.heldStatus,
        holdExpiresAt: input.holdExpiresAt,
        currentReservationId: input.reservationId,
        version: { increment: 1 },
      },
    });
  }

  cancelReservationById(
    client: SeatDbClient,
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

  cancelReservationWithDetails(
    client: SeatDbClient,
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
      include: {
        seat: true,
        payments: {
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    });
  }

  findReservationWithSeatAndLatestPayment(reservationId: string) {
    return prisma.reservation.findUnique({
      where: { id: reservationId },
      include: {
        seat: true,
        payments: {
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    });
  }

  findReservationForUpdate(client: SeatDbClient, reservationId: string) {
    return client.reservation.findUnique({
      where: { id: reservationId },
      include: {
        seat: true,
        payments: {
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    });
  }

  failPendingPayments(client: SeatDbClient, reservationIds: string[]) {
    return client.payment.updateMany({
      where: {
        reservationId: { in: reservationIds },
        status: "PENDING",
      },
      data: { status: "FAILED" },
    });
  }

  cancelHeldReservations(
    client: SeatDbClient,
    reservationIds: string[],
    cancelledAt: Date,
  ) {
    return client.reservation.updateMany({
      where: {
        id: { in: reservationIds },
        status: "HELD",
      },
      data: {
        status: "CANCELLED",
        cancelledAt,
      },
    });
  }

  releaseSeatForReservation(
    client: SeatDbClient,
    seatId: string,
    reservationId: string,
  ) {
    return client.seat.updateMany({
      where: {
        id: seatId,
        status: "HELD",
        currentReservationId: reservationId,
      },
      data: {
        status: "AVAILABLE",
        holdExpiresAt: null,
        currentReservationId: null,
        version: { increment: 1 },
      },
    });
  }

  findHeldReservationsByUser(client: SeatDbClient, userId: string) {
    return client.reservation.findMany({
      where: {
        userId,
        status: "HELD",
      },
      select: {
        id: true,
        seatId: true,
      },
    });
  }
}
