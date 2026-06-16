CREATE TYPE "SeatStatus" AS ENUM ('AVAILABLE', 'HELD', 'RESERVED');
CREATE TYPE "ReservationStatus" AS ENUM ('HELD', 'CONFIRMED', 'EXPIRED', 'CANCELLED');
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED', 'EXPIRED');

ALTER TABLE "Seat" DROP CONSTRAINT IF EXISTS "Seat_status_check";
ALTER TABLE "Seat" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Seat"
  ALTER COLUMN "status" TYPE "SeatStatus"
  USING "status"::"SeatStatus";
ALTER TABLE "Seat" ALTER COLUMN "status" SET DEFAULT 'AVAILABLE';

DROP INDEX IF EXISTS "Reservation_active_seat_key";
DROP INDEX IF EXISTS "Reservation_active_user_hold_key";

ALTER TABLE "Reservation" DROP CONSTRAINT IF EXISTS "Reservation_status_check";
ALTER TABLE "Reservation" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Reservation"
  ALTER COLUMN "status" TYPE "ReservationStatus"
  USING "status"::"ReservationStatus";
ALTER TABLE "Reservation" ALTER COLUMN "status" SET DEFAULT 'HELD';

CREATE UNIQUE INDEX "Reservation_active_seat_key"
  ON "Reservation"("seatId")
  WHERE "status" IN ('HELD'::"ReservationStatus", 'CONFIRMED'::"ReservationStatus");
CREATE UNIQUE INDEX "Reservation_active_user_hold_key"
  ON "Reservation"("userId")
  WHERE "status" = 'HELD'::"ReservationStatus";

ALTER TABLE "Payment" DROP CONSTRAINT IF EXISTS "Payment_status_check";
ALTER TABLE "Payment" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Payment"
  ALTER COLUMN "status" TYPE "PaymentStatus"
  USING "status"::"PaymentStatus";
ALTER TABLE "Payment" ALTER COLUMN "status" SET DEFAULT 'PENDING';
