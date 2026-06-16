import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { getCurrentUser } from "../lib/api";
import { LogoutButton } from "./components/logout-button";

export const metadata: Metadata = {
  title: "Seat Reservation",
  description: "Simple seat reservation assessment",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const user = await getCurrentUser();

  return (
    <html lang="en">
      <body>
        <div className="app-shell">
          <header className="topbar">
            <Link href="/" className="brand" aria-label="Seat Reservation home">
              <p className="brand-title">Seat Reservation</p>
              <p className="brand-subtitle">3-seat booking workflow</p>
            </Link>
            <nav className="nav-actions" aria-label="Primary navigation">
              <a href="http://localhost:4002/health" target="_blank">
                Backend Health
              </a>
              {user ? (
                <>
                  <span data-testid="current-user">{user.email}</span>
                  <LogoutButton />
                </>
              ) : (
                <Link className="link-button" href="/login">
                  Login
                </Link>
              )}
            </nav>
          </header>
          {children}
        </div>
      </body>
    </html>
  );
}
