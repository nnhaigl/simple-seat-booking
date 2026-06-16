import { Injectable } from "@nestjs/common";
import {
  PaymentStatus,
  ReservationStatus,
  SeatStatus,
} from "../../../../../../packages/shared/src";
import type { PaymentDbClient } from "../repositories/payment.repository";

function expiryBatchSize() {
  const value = Number(process.env.HOLD_EXPIRY_BATCH_SIZE ?? "100");
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 100;
}

@Injectable()
export class PaymentExpiryService {
  async expireStaleHolds(client: PaymentDbClient) {
    const now = new Date();
    const expired = await client.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "Reservation"
      WHERE "status" = ${ReservationStatus.HELD}::"ReservationStatus"
        AND "holdExpiresAt" < ${now}
      ORDER BY "holdExpiresAt" ASC
      LIMIT ${expiryBatchSize()}
      FOR UPDATE SKIP LOCKED
    `;
    const reservationIds = expired.map((reservation) => reservation.id);

    if (reservationIds.length === 0) {
      return;
    }

    await client.reservation.updateMany({
      where: {
        id: { in: reservationIds },
        status: ReservationStatus.HELD,
      },
      data: {
        status: ReservationStatus.EXPIRED,
      },
    });

    await client.payment.updateMany({
      where: {
        reservationId: { in: reservationIds },
        status: PaymentStatus.PENDING,
      },
      data: {
        status: PaymentStatus.EXPIRED,
      },
    });

    await client.seat.updateMany({
      where: {
        status: SeatStatus.HELD,
        currentReservationId: { in: reservationIds },
      },
      data: {
        status: SeatStatus.AVAILABLE,
        holdExpiresAt: null,
        currentReservationId: null,
        version: { increment: 1 },
      },
    });
  }

  async expireReservation(
    client: PaymentDbClient,
    reservation: {
      id: string;
      seatId: string;
    },
  ) {
    await client.reservation.updateMany({
      where: {
        id: reservation.id,
        status: ReservationStatus.HELD,
      },
      data: {
        status: ReservationStatus.EXPIRED,
      },
    });

    await client.payment.updateMany({
      where: {
        reservationId: reservation.id,
        status: PaymentStatus.PENDING,
      },
      data: {
        status: PaymentStatus.EXPIRED,
      },
    });

    await client.seat.updateMany({
      where: {
        id: reservation.seatId,
        currentReservationId: reservation.id,
        status: SeatStatus.HELD,
      },
      data: {
        status: SeatStatus.AVAILABLE,
        holdExpiresAt: null,
        currentReservationId: null,
        version: { increment: 1 },
      },
    });
  }
}
