export const SeatStatus = {
  AVAILABLE: "AVAILABLE",
  HELD: "HELD",
  RESERVED: "RESERVED",
} as const;

export const ReservationStatus = {
  HELD: "HELD",
  CONFIRMED: "CONFIRMED",
  EXPIRED: "EXPIRED",
  CANCELLED: "CANCELLED",
} as const;
