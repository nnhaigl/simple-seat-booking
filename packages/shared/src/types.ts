export type CurrentUser = {
  id: string;
  email: string;
};

export type SeatView = {
  id: string;
  label: string;
  status: string;
  holdExpiresAt: string | null;
  currentReservationId: string | null;
};

export type PaymentView = {
  id: string;
  status: string;
  providerRef: string;
  reservationId: string;
  checksums: {
    complete: string;
    fail: string;
  };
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
  latestPayment: PaymentView | null;
};
