import { Inject, Injectable } from "@nestjs/common";
import { PaymentSigner } from "../../../../../../packages/backend-core/src";
import type {
  ReservationView,
  SeatView,
} from "../../../../../../packages/shared/src";
import { SeatStatus } from "../../../../../../packages/shared/src";

@Injectable()
export class SeatPresenter {
  constructor(
    @Inject(PaymentSigner) private readonly paymentSigner: PaymentSigner,
  ) {}

  serializeSeat(seat: {
    id: string;
    label: string;
    status: string;
    holdExpiresAt: Date | null;
    currentReservationId: string | null;
  }): SeatView {
    const isExpiredHold =
      seat.status === SeatStatus.HELD &&
      seat.holdExpiresAt !== null &&
      seat.holdExpiresAt <= new Date();

    return {
      id: seat.id,
      label: seat.label,
      status: isExpiredHold ? SeatStatus.AVAILABLE : seat.status,
      holdExpiresAt: isExpiredHold ? null : seat.holdExpiresAt?.toISOString() ?? null,
      currentReservationId: isExpiredHold ? null : seat.currentReservationId,
    };
  }

  serializeReservation(reservation: {
    id: string;
    status: string;
    holdExpiresAt: Date;
    confirmedAt: Date | null;
    cancelledAt: Date | null;
    createdAt: Date;
    seat: {
      id: string;
      label: string;
      status: string;
    };
    payments?: Array<{
      id: string;
      status: string;
      providerRef: string;
      reservationId: string;
      idempotencyKey: string;
    }>;
  }): ReservationView {
    const latestPayment = reservation.payments?.[0]
      ? {
          id: reservation.payments[0].id,
          status: reservation.payments[0].status,
          providerRef: reservation.payments[0].providerRef,
          reservationId: reservation.payments[0].reservationId,
          checksums: this.paymentSigner.checksums(reservation.payments[0]),
        }
      : null;

    return {
      id: reservation.id,
      status: reservation.status,
      holdExpiresAt: reservation.holdExpiresAt.toISOString(),
      confirmedAt: reservation.confirmedAt?.toISOString() ?? null,
      cancelledAt: reservation.cancelledAt?.toISOString() ?? null,
      createdAt: reservation.createdAt.toISOString(),
      seat: reservation.seat,
      latestPayment,
    };
  }
}
