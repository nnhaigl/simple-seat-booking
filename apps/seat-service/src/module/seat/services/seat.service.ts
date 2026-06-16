import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { ApiError, audit } from "../../../../../../packages/backend-core/src";
import {
  ReservationStatus,
  SeatStatus,
} from "../../../../../../packages/shared/src";
import { HoldExpiryService } from "./hold-expiry.service";
import { SeatLock } from "../locks/seat-lock";
import { SeatPresenter } from "../presenters/seat.presenter";
import { SeatRepository } from "../repositories/seat.repository";

function holdWindowMs() {
  const seconds = Number(process.env.HOLD_WINDOW_SECONDS ?? "600");
  return (Number.isFinite(seconds) && seconds > 0 ? seconds : 600) * 1000;
}

function isUniqueConstraintError(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function uniqueConstraintTarget(error: unknown) {
  if (!isUniqueConstraintError(error)) {
    return [];
  }

  const knownError = error as Prisma.PrismaClientKnownRequestError;
  const target = knownError.meta?.target;
  return Array.isArray(target) ? target.map(String) : [String(target ?? "")];
}

function isUserHoldConstraint(error: unknown) {
  return uniqueConstraintTarget(error).some((target) =>
    target.toLowerCase().includes("userid") ||
    target.toLowerCase().includes("active_user_hold"),
  );
}

function isTransactionConflict(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2034"
  );
}

@Injectable()
export class SeatService {
  constructor(
    @Inject(SeatRepository)
    private readonly repository: SeatRepository,
    @Inject(HoldExpiryService)
    private readonly expiry: HoldExpiryService,
    @Inject(SeatPresenter)
    private readonly presenter: SeatPresenter,
    @Inject(SeatLock)
    private readonly holdLocks: SeatLock,
  ) {}

  async listSeats() {
    await this.repository.transaction((tx) => this.expiry.expireStaleHolds(tx));
    const seats = await this.repository.findSeats();
    return seats.map((seat) => this.presenter.serializeSeat(seat));
  }

  async createHold(userId: string, seatId: string) {
    return this.holdLocks.runExclusive(seatId, async () => {
      try {
        return await this.repository.transaction(async (tx) => {
          await this.expiry.expireStaleHolds(tx);

          const seat = await this.repository.findSeatById(tx, seatId);
          if (!seat) {
            throw new ApiError(404, "Seat was not found.", "SEAT_NOT_FOUND");
          }

          const now = new Date();
          const holdExpiresAt = new Date(now.getTime() + holdWindowMs());

          const reservation = await this.repository
            .createHeldReservation(tx, {
              seatId,
              userId,
              status: ReservationStatus.HELD,
              holdExpiresAt,
            })
            .catch((error: unknown) => {
              if (!isUniqueConstraintError(error)) {
                throw error;
              }

              if (isUserHoldConstraint(error)) {
                audit({
                  service: "seat-service",
                  action: "reservation.hold",
                  actorId: userId,
                  targetId: seatId,
                  outcome: "blocked",
                  reason: "active_user_hold_exists",
                });

                throw new ApiError(
                  409,
                  "User already has an active hold.",
                  "USER_ACTIVE_HOLD_EXISTS",
                  { "Retry-After": "1" },
                );
              }

              audit({
                service: "seat-service",
                action: "reservation.hold",
                actorId: userId,
                targetId: seatId,
                outcome: "blocked",
                reason: "active_reservation_exists",
              });

              throw new ApiError(
                409,
                "Seat is no longer available.",
                "SEAT_NOT_AVAILABLE",
                { "Retry-After": "1" },
              );
            });

          const update = await this.repository.holdSeatForReservation(tx, {
            seatId,
            reservationId: reservation.id,
            holdExpiresAt,
            now,
            heldStatus: SeatStatus.HELD,
            availableStatus: SeatStatus.AVAILABLE,
          });

          if (update.count !== 1) {
            await this.repository.cancelReservationById(
              tx,
              reservation.id,
              now,
              ReservationStatus.CANCELLED,
            );

            audit({
              service: "seat-service",
              action: "reservation.hold",
              actorId: userId,
              targetId: seatId,
              outcome: "blocked",
              reason: "seat_not_available",
            });

            throw new ApiError(
              409,
              "Seat is no longer available.",
              "SEAT_NOT_AVAILABLE",
              { "Retry-After": "1" },
            );
          }

          audit({
            service: "seat-service",
            action: "reservation.hold",
            actorId: userId,
            targetId: reservation.id,
            outcome: "success",
            metadata: { seatId },
          });

          return this.presenter.serializeReservation(reservation);
        });
      } catch (error) {
        if (!isTransactionConflict(error)) {
          throw error;
        }

        audit({
          service: "seat-service",
          action: "reservation.hold",
          actorId: userId,
          targetId: seatId,
          outcome: "blocked",
          reason: "transaction_conflict",
        });

        throw new ApiError(
          409,
          "Seat is currently contested. Please retry.",
          "SEAT_HOLD_CONFLICT",
          { "Retry-After": "1" },
        );
      }
    });
  }

  async getReservation(userId: string, reservationId: string) {
    await this.repository.transaction((tx) => this.expiry.expireStaleHolds(tx));

    const reservation =
      await this.repository.findReservationWithSeatAndLatestPayment(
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

    return this.presenter.serializeReservation(reservation);
  }

  async cancelReservation(userId: string, reservationId: string) {
    return this.repository.transaction(async (tx) => {
      await this.expiry.expireStaleHolds(tx);

      const reservation = await this.repository.findReservationForUpdate(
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

      if (reservation.status !== ReservationStatus.HELD) {
        return this.presenter.serializeReservation(reservation);
      }

      const now = new Date();
      await this.repository.failPendingPayments(tx, [reservationId]);
      const updated = await this.repository.cancelReservationWithDetails(
        tx,
        reservationId,
        now,
        ReservationStatus.CANCELLED,
      );

      await this.repository.releaseSeatForReservation(
        tx,
        reservation.seatId,
        reservationId,
      );

      audit({
        service: "seat-service",
        action: "reservation.cancel",
        actorId: userId,
        targetId: reservationId,
        outcome: "success",
        metadata: { seatId: reservation.seatId },
      });

      return this.presenter.serializeReservation(updated);
    });
  }

  async releaseUserHolds(userId: string) {
    return this.repository.transaction(async (tx) => {
      const heldReservations = await this.repository.findHeldReservationsByUser(
        tx,
        userId,
      );
      const ids = heldReservations.map((reservation) => reservation.id);

      if (ids.length === 0) {
        return { releasedHolds: 0 };
      }

      await this.repository.failPendingPayments(tx, ids);
      await this.repository.cancelHeldReservations(tx, ids, new Date());

      for (const reservation of heldReservations) {
        await this.repository.releaseSeatForReservation(
          tx,
          reservation.seatId,
          reservation.id,
        );
      }

      audit({
        service: "seat-service",
        action: "reservation.release_user_holds",
        actorId: userId,
        outcome: "success",
        metadata: { releasedHolds: ids.length },
      });

      return { releasedHolds: ids.length };
    });
  }
}
