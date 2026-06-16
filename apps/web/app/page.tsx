import { getCurrentUser, listSeats } from "../lib/api";
import { SeatGrid } from "./components/seat-grid";

export default async function HomePage() {
  const [user, seats] = await Promise.all([getCurrentUser(), listSeats()]);

  return (
    <main className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Available Seats</h1>
          <p className="page-copy">
            Select one of the three seats and complete mock payment to confirm.
          </p>
        </div>
      </div>
      <SeatGrid seats={seats} isAuthenticated={Boolean(user)} />
    </main>
  );
}
