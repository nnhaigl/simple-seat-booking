import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser, getReservation } from "../../../lib/api";
import { ReservationStatus } from "../../../lib/status";

type PageProps = {
  params: Promise<{ reservationId: string }>;
};

export default async function ReservationPage({ params }: PageProps) {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  const { reservationId } = await params;
  const reservation = await getReservation(reservationId);
  if (reservation === null) {
    notFound();
  }
  if (reservation === "forbidden") {
    redirect("/login");
  }

  const isConfirmed = reservation.status === ReservationStatus.CONFIRMED;

  return (
    <main className="page">
      <section className="panel" aria-label="Reservation status">
        <h1 className="page-title">
          {isConfirmed ? "Reservation Confirmed" : "Reservation Status"}
        </h1>
        <div className="details">
          <div className="details-row">
            <span>Seat</span>
            <strong data-testid="reservation-seat">
              {reservation.seat.label}
            </strong>
          </div>
          <div className="details-row">
            <span>Status</span>
            <strong data-testid="reservation-status">
              {reservation.status}
            </strong>
          </div>
          <div className="details-row">
            <span>Payment</span>
            <strong data-testid="reservation-payment-status">
              {reservation.latestPayment?.status ?? "NONE"}
            </strong>
          </div>
        </div>
        <div
          className={`message ${isConfirmed ? "message-success" : ""}`}
          data-testid="reservation-message"
        >
          {isConfirmed
            ? "Payment completed and the seat is reserved."
            : "The reservation is not confirmed."}
        </div>
        <div className="button-row" style={{ marginTop: 18 }}>
          <Link className="link-button" href="/">
            Back to seats
          </Link>
        </div>
      </section>
    </main>
  );
}
