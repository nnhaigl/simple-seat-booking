"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authServiceUrl } from "../../lib/client-api";

export function LogoutButton() {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleLogout() {
    setIsSubmitting(true);
    await fetch(`${authServiceUrl}/auth/logout`, {
      method: "POST",
      credentials: "include",
    });
    router.push("/login");
    router.refresh();
  }

  return (
    <button
      className="button button-secondary"
      type="button"
      onClick={handleLogout}
      disabled={isSubmitting}
      data-testid="logout-button"
    >
      Logout
    </button>
  );
}
