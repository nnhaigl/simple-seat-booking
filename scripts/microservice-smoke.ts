import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";

type CookieJar = {
  cookies: Record<string, string>;
};

const rootDir = process.cwd();
const databaseUrl =
  process.env.DATABASE_URL ??
  "postgresql://simple_order:simple_order@localhost:55432/simple_order?schema=public&connection_limit=10&pool_timeout=20";

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function resetDatabase() {
  const result = spawnSync("npm", ["run", "db:reset"], {
    cwd: rootDir,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
    },
    stdio: "inherit",
  });
  assertCondition(result.status === 0, "Database reset failed.");
}

function startService(script: string, env: Record<string, string>) {
  const child = spawn("npm", ["run", script], {
    cwd: rootDir,
    detached: true,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      AUTH_SERVICE_URL: "http://localhost:4001",
      SEAT_SERVICE_URL: "http://localhost:4002",
      PAYMENT_SERVICE_URL: "http://localhost:4003",
      INTERNAL_SERVICE_SECRET: "local-dev-internal-secret",
      PAYMENT_SIGNATURE_SECRET: "local-dev-payment-signature-secret",
      PAYMENT_WEBHOOK_SECRET: "local-dev-payment-webhook-secret",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  child.stdout?.on("data", () => undefined);
  child.stderr?.on("data", () => undefined);

  return child;
}

function stopService(child: ChildProcess) {
  if (child.pid && child.exitCode === null) {
    process.kill(-child.pid, "SIGTERM");
  }
}

async function waitForHealth(url: string, child: ChildProcess) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`${url} exited early.`);
    }

    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
    } catch {
      // Retry until deadline.
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`Timed out waiting for ${url}.`);
}

function splitSetCookieHeader(header: string) {
  return header.split(/,(?=\s*[^;,]+=)/g);
}

function readSetCookies(headers: Headers) {
  const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] })
    .getSetCookie;
  const setCookies = getSetCookie?.call(headers);
  if (setCookies?.length) {
    return setCookies;
  }

  const header = headers.get("set-cookie");
  return header ? splitSetCookieHeader(header) : [];
}

function cookieHeader(jar: CookieJar | undefined) {
  if (!jar) {
    return "";
  }

  return Object.entries(jar.cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

function storeSetCookies(jar: CookieJar, headers: Headers) {
  for (const setCookie of readSetCookies(headers)) {
    const [cookie] = setCookie.split(";");
    const separator = cookie.indexOf("=");
    if (separator > 0) {
      jar.cookies[cookie.slice(0, separator)] = cookie.slice(separator + 1);
    }
  }
}

function assertRequestId(response: Response, expectedRequestId: string) {
  assertCondition(
    response.headers.get("x-request-id") === expectedRequestId,
    `Expected x-request-id ${expectedRequestId}.`,
  );
}

function webhookSignature(payload: {
  eventId: string;
  type: string;
  providerRef: string;
}, timestamp: string) {
  const secret =
    process.env.PAYMENT_WEBHOOK_SECRET ??
    process.env.PAYMENT_SIGNATURE_SECRET ??
    process.env.SESSION_SECRET ??
    "local-dev-payment-webhook-secret";

  return crypto
    .createHmac("sha256", secret)
    .update([timestamp, payload.eventId, payload.type, payload.providerRef].join("."))
    .digest("hex");
}

async function requestJson(
  url: string,
  options: RequestInit = {},
  jar?: CookieJar,
) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "content-type": "application/json",
      ...(cookieHeader(jar) ? { cookie: cookieHeader(jar) } : {}),
      ...(options.headers ?? {}),
    },
  });
  const text = await response.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};

  if (jar) {
    storeSetCookies(jar, response.headers);
  }

  return { response, json };
}

async function main() {
  resetDatabase();

  const auth = startService("start:auth", {});
  const seat = startService("start:seat", {});
  const payment = startService("start:payment", {});

  try {
    await Promise.all([
      waitForHealth("http://localhost:4001/health/ready", auth),
      waitForHealth("http://localhost:4002/health/ready", seat),
      waitForHealth("http://localhost:4003/health/ready", payment),
    ]);

    const jar: CookieJar = { cookies: {} };
    const login = await requestJson(
      "http://localhost:4001/auth/login",
      {
        method: "POST",
        headers: { "x-request-id": "smoke-login-request" },
        body: JSON.stringify({
          email: "alice@example.com",
          password: "password123",
        }),
      },
      jar,
    );
    assertCondition(login.response.status === 201, "Login failed.");
    assertRequestId(login.response, "smoke-login-request");
    assertCondition(
      Boolean(jar.cookies.seat_reservation_session_access),
      "Missing access token cookie.",
    );
    assertCondition(
      Boolean(jar.cookies.seat_reservation_session_refresh),
      "Missing refresh token cookie.",
    );

    const seatsResponse = await requestJson("http://localhost:4002/seats", {
      headers: { "x-request-id": "smoke-list-seats-request" },
    });
    assertCondition(seatsResponse.response.status === 200, "List seats failed.");
    assertRequestId(seatsResponse.response, "smoke-list-seats-request");
    const seats = seatsResponse.json.seats as Array<{ id: string; status: string }>;
    assertCondition(seats.length === 3, "Expected 3 seats.");

    const hold = await requestJson(
      "http://localhost:4002/reservations",
      {
        method: "POST",
        headers: { "x-request-id": "smoke-hold-request" },
        body: JSON.stringify({ seatId: seats[0].id }),
      },
      jar,
    );
    assertCondition(hold.response.status === 201, "Create hold failed.");
    assertRequestId(hold.response, "smoke-hold-request");
    const reservation = hold.json.reservation as { id: string; status: string };
    assertCondition(reservation.status === "HELD", "Reservation must be HELD.");

    const started = await requestJson(
      "http://localhost:4003/payments",
      {
        method: "POST",
        headers: { "x-request-id": "smoke-start-payment-request" },
        body: JSON.stringify({ reservationId: reservation.id }),
      },
      jar,
    );
    assertCondition(started.response.status === 201, "Start payment failed.");
    assertRequestId(started.response, "smoke-start-payment-request");
    const startedPayment = started.json.payment as {
      id: string;
      checksums: { complete: string };
    };

    const badComplete = await requestJson(
      `http://localhost:4003/payments/${startedPayment.id}/complete`,
      {
        method: "POST",
        headers: {
          "x-payment-checksum": "bad-checksum",
          "x-request-id": "smoke-bad-payment-request",
        },
      },
      jar,
    );
    assertCondition(badComplete.response.status === 401, "Bad checksum must be rejected.");
    assertRequestId(badComplete.response, "smoke-bad-payment-request");
    assertCondition(
      (badComplete.json.error as { requestId?: string }).requestId ===
        "smoke-bad-payment-request",
      "Error body must include requestId.",
    );

    const completed = await requestJson(
      `http://localhost:4003/payments/${startedPayment.id}/complete`,
      {
        method: "POST",
        headers: {
          "x-payment-checksum": startedPayment.checksums.complete,
          "x-request-id": "smoke-complete-payment-request",
        },
      },
      jar,
    );
    assertCondition(completed.response.status === 201, "Complete payment failed.");
    assertRequestId(completed.response, "smoke-complete-payment-request");
    const completedPayment = completed.json.payment as { status: string };
    assertCondition(completedPayment.status === "COMPLETED", "Payment must be COMPLETED.");

    const mobileLogin = await requestJson("http://localhost:4001/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: "bob@example.com",
        password: "password123",
        client: "mobile",
      }),
    });
    assertCondition(mobileLogin.response.status === 201, "Mobile login failed.");
    const mobileAccessToken = mobileLogin.json.accessToken as string | undefined;
    const mobileRefreshToken = mobileLogin.json.refreshToken as string | undefined;
    assertCondition(Boolean(mobileAccessToken), "Mobile login must return access token.");
    assertCondition(Boolean(mobileRefreshToken), "Mobile login must return refresh token.");

    const mobileMe = await requestJson("http://localhost:4001/auth/me", {
      headers: { authorization: `Bearer ${mobileAccessToken}` },
    });
    assertCondition(mobileMe.response.status === 200, "Mobile bearer auth failed.");

    const oldMobileAccessToken = mobileAccessToken;
    const oldMobileRefreshToken = mobileRefreshToken;
    const mobileRefresh = await requestJson("http://localhost:4001/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refreshToken: oldMobileRefreshToken }),
    });
    assertCondition(mobileRefresh.response.status === 201, "Mobile refresh failed.");
    const rotatedAccessToken = mobileRefresh.json.accessToken as string | undefined;
    const rotatedRefreshToken = mobileRefresh.json.refreshToken as string | undefined;
    assertCondition(
      Boolean(rotatedAccessToken) && rotatedAccessToken !== oldMobileAccessToken,
      "Refresh must issue a new access token.",
    );
    assertCondition(
      Boolean(rotatedRefreshToken) && rotatedRefreshToken !== oldMobileRefreshToken,
      "Refresh must rotate refresh token.",
    );

    const reuse = await requestJson("http://localhost:4001/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refreshToken: oldMobileRefreshToken }),
    });
    assertCondition(reuse.response.status === 401, "Old refresh token reuse must be rejected.");

    const revokedAccess = await requestJson("http://localhost:4001/auth/me", {
      headers: { authorization: `Bearer ${rotatedAccessToken}` },
    });
    assertCondition(
      revokedAccess.response.status === 200 &&
        (revokedAccess.json.user as unknown) === null,
      "Refresh token reuse must revoke the rotated access token family.",
    );

    const heldForWebhook = await requestJson(
      "http://localhost:4002/reservations",
      {
        method: "POST",
        body: JSON.stringify({ seatId: seats[1].id }),
      },
      jar,
    );
    assertCondition(heldForWebhook.response.status === 201, "Webhook hold failed.");
    const webhookReservation = heldForWebhook.json.reservation as { id: string };

    const webhookPaymentStarted = await requestJson(
      "http://localhost:4003/payments",
      {
        method: "POST",
        body: JSON.stringify({ reservationId: webhookReservation.id }),
      },
      jar,
    );
    assertCondition(
      webhookPaymentStarted.response.status === 201,
      "Webhook payment start failed.",
    );
    const webhookPayment = webhookPaymentStarted.json.payment as {
      status: string;
      providerRef: string;
    };
    assertCondition(webhookPayment.status === "PENDING", "Webhook payment must start pending.");

    const webhookPayload = {
      eventId: "evt_smoke_webhook_complete",
      type: "payment.completed",
      providerRef: webhookPayment.providerRef,
    };
    const webhookTimestamp = String(Date.now());
    const webhookComplete = await requestJson(
      "http://localhost:4003/payments/webhooks/mock",
      {
        method: "POST",
        headers: {
          "x-webhook-timestamp": webhookTimestamp,
          "x-webhook-signature": webhookSignature(webhookPayload, webhookTimestamp),
        },
        body: JSON.stringify(webhookPayload),
      },
    );
    assertCondition(webhookComplete.response.status === 201, "Webhook complete failed.");
    assertCondition(webhookComplete.json.processed === true, "Webhook must be processed.");

    const duplicateWebhook = await requestJson(
      "http://localhost:4003/payments/webhooks/mock",
      {
        method: "POST",
        headers: {
          "x-webhook-timestamp": webhookTimestamp,
          "x-webhook-signature": webhookSignature(webhookPayload, webhookTimestamp),
        },
        body: JSON.stringify(webhookPayload),
      },
    );
    assertCondition(
      duplicateWebhook.response.status === 201,
      "Duplicate webhook should be accepted as no-op.",
    );
    assertCondition(
      duplicateWebhook.json.duplicate === true,
      "Duplicate webhook must be detected.",
    );

    console.log("Microservice smoke test passed.");
  } finally {
    stopService(auth);
    stopService(seat);
    stopService(payment);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
