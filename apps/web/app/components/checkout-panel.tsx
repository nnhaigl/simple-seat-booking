"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ReservationStatus } from "../../lib/status";
import { paymentServiceUrl } from "../../lib/client-api";

type Reservation = {
  id: string;
  status: string;
  holdExpiresAt: string;
  seat: {
    label: string;
  };
  latestPayment: Payment | null;
};

type Payment = {
  id: string;
  status: string;
  providerRef: string;
  reservationId: string;
  checksums: {
    complete: string;
    fail: string;
  };
};

type PaymentResponse =
  | {
      payment: Payment;
    }
  | {
      error: {
        message: string;
      };
    };

export function CheckoutPanel({ reservation }: { reservation: Reservation }) {
  const router = useRouter();
  const [payment, setPayment] = useState<Payment | null>(
    reservation.latestPayment,
  );
  const [error, setError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(!reservation.latestPayment);
  const [isCompleting, setIsCompleting] = useState(false);
  const [isFailing, setIsFailing] = useState(false);

  useEffect(() => {
    let isMounted = true;

    async function startPayment() {
      if (payment || reservation.status !== ReservationStatus.HELD) {
        setIsStarting(false);
        return;
      }

      const response = await fetch(`${paymentServiceUrl}/payments`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reservationId: reservation.id }),
      });
      const payload = (await response.json()) as PaymentResponse;

      if (!isMounted) {
        return;
      }

      if (!response.ok || "error" in payload) {
        setError(
          "error" in payload
            ? payload.error.message
            : "Unable to start payment.",
        );
      } else {
        setPayment(payload.payment);
      }

      setIsStarting(false);
    }

    void startPayment();

    return () => {
      isMounted = false;
    };
  }, [payment, reservation.id, reservation.status]);

  async function complete() {
    if (!payment) {
      return;
    }

    setError(null);
    setIsCompleting(true);

    const response = await fetch(`${paymentServiceUrl}/payments/${payment.id}/complete`, {
      method: "POST",
      credentials: "include",
      headers: {
        "x-payment-checksum": payment.checksums.complete,
      },
    });
    const payload = (await response.json()) as PaymentResponse;

    if (!response.ok || "error" in payload) {
      setError(
        "error" in payload ? payload.error.message : "Unable to complete payment.",
      );
      setIsCompleting(false);
      router.refresh();
      return;
    }

    router.push(`/reservation/${reservation.id}`);
    router.refresh();
  }

  async function fail() {
    if (!payment) {
      return;
    }

    setError(null);
    setIsFailing(true);

    const response = await fetch(`${paymentServiceUrl}/payments/${payment.id}/fail`, {
      method: "POST",
      credentials: "include",
      headers: {
        "x-payment-checksum": payment.checksums.fail,
      },
    });
    const payload = (await response.json()) as PaymentResponse;

    if (!response.ok || "error" in payload) {
      setError("error" in payload ? payload.error.message : "Unable to fail payment.");
      setIsFailing(false);
      return;
    }

    router.push(`/reservation/${reservation.id}`);
    router.refresh();
  }

  const canPay = reservation.status === ReservationStatus.HELD && payment !== null;

  return (
    <section className="panel" aria-label="Checkout">
      <h1 className="page-title">Checkout</h1>
      <div className="details">
        <div className="details-row">
          <span>Seat</span>
          <strong data-testid="checkout-seat">{reservation.seat.label}</strong>
        </div>
        <div className="details-row">
          <span>Reservation</span>
          <strong data-testid="checkout-reservation-status">
            {reservation.status}
          </strong>
        </div>
        <div className="details-row">
          <span>Hold expires</span>
          <strong>{new Date(reservation.holdExpiresAt).toLocaleTimeString()}</strong>
        </div>
        <div className="details-row">
          <span>Payment</span>
          <strong data-testid="checkout-payment-status">
            {isStarting ? "STARTING" : payment?.status ?? "UNAVAILABLE"}
          </strong>
        </div>
      </div>
      <div className="button-row">
        <button
          className="button"
          type="button"
          disabled={!canPay || isCompleting || isFailing}
          onClick={complete}
          data-testid="complete-payment"
        >
          {isCompleting ? "Completing" : "Complete payment"}
        </button>
        <button
          className="button button-danger"
          type="button"
          disabled={!canPay || isCompleting || isFailing}
          onClick={fail}
          data-testid="fail-payment"
        >
          {isFailing ? "Cancelling" : "Fail payment"}
        </button>
      </div>
      {error ? (
        <div className="message message-error" data-testid="checkout-error">
          {error}
        </div>
      ) : null}
    </section>
  );
}
