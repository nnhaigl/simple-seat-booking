import { notFound, redirect } from "next/navigation";
import { getCurrentUser, getReservation } from "../../../lib/api";
import { CheckoutPanel } from "../../components/checkout-panel";

type PageProps = {
  params: Promise<{ reservationId: string }>;
};

export default async function CheckoutPage({ params }: PageProps) {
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

  return (
    <main className="page">
      <CheckoutPanel reservation={reservation} />
    </main>
  );
}
