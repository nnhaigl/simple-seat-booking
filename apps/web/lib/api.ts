import { cookies } from "next/headers";

export const authServiceUrl =
  process.env.AUTH_SERVICE_URL ?? "http://localhost:4001";
export const seatServiceUrl =
  process.env.SEAT_SERVICE_URL ?? "http://localhost:4002";
export const paymentServiceUrl =
  process.env.PAYMENT_SERVICE_URL ?? "http://localhost:4003";

export type SeatView = {
  id: string;
  label: string;
  status: string;
  holdExpiresAt: string | null;
  currentReservationId: string | null;
};

export type ReservationView = {
  id: string;
  status: string;
  holdExpiresAt: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  seat: {
    id: string;
    label: string;
    status: string;
  };
  latestPayment: {
    id: string;
    status: string;
    providerRef: string;
    reservationId: string;
    checksums: {
      complete: string;
      fail: string;
    };
  } | null;
};

export const publicAuthServiceUrl =
  process.env.NEXT_PUBLIC_AUTH_SERVICE_URL ?? authServiceUrl;
export const publicSeatServiceUrl =
  process.env.NEXT_PUBLIC_SEAT_SERVICE_URL ?? seatServiceUrl;
export const publicPaymentServiceUrl =
  process.env.NEXT_PUBLIC_PAYMENT_SERVICE_URL ?? paymentServiceUrl;

export async function cookieHeader() {
  const cookieStore = await cookies();
  return cookieStore
    .getAll()
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
}

export async function getCurrentUser() {
  const response = await fetch(`${authServiceUrl}/auth/me`, {
    headers: { cookie: await cookieHeader() },
    cache: "no-store",
  });

  if (!response.ok) {
    return null;
  }

  const payload = (await response.json()) as {
    user: { id: string; email: string } | null;
  };

  return payload.user;
}

export async function listSeats() {
  const response = await fetch(`${seatServiceUrl}/seats`, {
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error("Unable to list seats.");
  }
  const payload = (await response.json()) as { seats: SeatView[] };
  return payload.seats;
}

export async function getReservation(reservationId: string) {
  const response = await fetch(`${seatServiceUrl}/reservations/${reservationId}`, {
    headers: { cookie: await cookieHeader() },
    cache: "no-store",
  });

  if (response.status === 404) {
    return null;
  }

  if (response.status === 401 || response.status === 403) {
    return "forbidden" as const;
  }

  if (!response.ok) {
    throw new Error("Unable to load reservation.");
  }

  const payload = (await response.json()) as { reservation: ReservationView };
  return payload.reservation;
}
