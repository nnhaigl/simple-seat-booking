"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SeatStatus } from "../../lib/status";
import { seatServiceUrl } from "../../lib/client-api";

type Seat = {
  id: string;
  label: string;
  status: string;
  holdExpiresAt: string | null;
  currentReservationId: string | null;
};

type CreateReservationResponse =
  | {
      reservation: {
        id: string;
      };
    }
  | {
      error: {
        message: string;
      };
    };

export function SeatGrid({
  seats,
  isAuthenticated,
}: {
  seats: Seat[];
  isAuthenticated: boolean;
}) {
  const router = useRouter();
  const [pendingSeatId, setPendingSeatId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function reserveSeat(seatId: string) {
    setError(null);
    setPendingSeatId(seatId);

    const response = await fetch(`${seatServiceUrl}/reservations`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ seatId }),
    });

    const payload = (await response.json()) as CreateReservationResponse;

    if (!response.ok || "error" in payload) {
      setError(
        "error" in payload
          ? payload.error.message
          : "Unable to hold the selected seat.",
      );
      setPendingSeatId(null);
      router.refresh();
      return;
    }

    router.push(`/checkout/${payload.reservation.id}`);
  }

  return (
    <>
      <div className="seat-grid" data-testid="seat-grid">
        {seats.map((seat) => {
          const isAvailable = seat.status === SeatStatus.AVAILABLE;
          const isPending = pendingSeatId === seat.id;

          return (
            <article
              className="seat-card"
              key={seat.id}
              data-testid={`seat-card-${seat.label}`}
            >
              <div className="seat-label">
                <strong>{seat.label}</strong>
                <span
                  className={`status-pill status-${seat.status.toLowerCase()}`}
                  data-testid={`seat-status-${seat.label}`}
                >
                  {seat.status}
                </span>
              </div>
              <div className="seat-meta">
                {seat.status === SeatStatus.HELD && seat.holdExpiresAt
                  ? `Held until ${new Date(seat.holdExpiresAt).toLocaleTimeString()}`
                  : null}
                {seat.status === SeatStatus.RESERVED ? "Confirmed reservation" : null}
                {seat.status === SeatStatus.AVAILABLE ? "Ready for checkout" : null}
              </div>
              <div className="button-row">
                <button
                  className="button"
                  type="button"
                  disabled={!isAuthenticated || !isAvailable || isPending}
                  onClick={() => reserveSeat(seat.id)}
                  data-testid={`reserve-${seat.label}`}
                >
                  {isPending ? "Holding" : "Reserve"}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      {error ? (
        <div className="message message-error" data-testid="seat-error">
          {error}
        </div>
      ) : null}
    </>
  );
}
