"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { authServiceUrl } from "../../lib/client-api";

type LoginResponse =
  | {
      user: {
        id: string;
        email: string;
      };
    }
  | {
      error: {
        message: string;
      };
    };

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("alice@example.com");
  const [password, setPassword] = useState("password123");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    const response = await fetch(`${authServiceUrl}/auth/login`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });

    const payload = (await response.json()) as LoginResponse;

    if (!response.ok || "error" in payload) {
      setError("error" in payload ? payload.error.message : "Login failed.");
      setIsSubmitting(false);
      return;
    }

    router.push("/");
    router.refresh();
  }

  return (
    <form className="form" onSubmit={handleSubmit}>
      <div className="field">
        <label htmlFor="email">Email</label>
        <input
          id="email"
          name="email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="email"
          data-testid="email-input"
          required
        />
      </div>
      <div className="field">
        <label htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          data-testid="password-input"
          required
        />
      </div>
      <button
        className="button"
        type="submit"
        disabled={isSubmitting}
        data-testid="login-submit"
      >
        {isSubmitting ? "Signing in" : "Login"}
      </button>
      {error ? (
        <div className="message message-error" data-testid="login-error">
          {error}
        </div>
      ) : null}
    </form>
  );
}
