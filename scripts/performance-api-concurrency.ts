import { PrismaClient } from "@prisma/client";
import argon2 from "argon2";
import { SessionTokenService } from "../apps/auth-service/src/module/auth/services/session-token.service";

process.env.DATABASE_URL ??=
  "postgresql://simple_order:simple_order@localhost:55432/simple_order?schema=public&connection_limit=10&pool_timeout=20";

type JsonValue = Record<string, unknown>;

type TimedRequest = {
  name: string;
  status: number;
  durationMs: number;
  ok: boolean;
};

type VirtualUserResult = {
  user: string;
  targetSeat: string;
  status: "CONFIRMED" | "CONFLICT" | "FAILED";
  flowDurationMs: number;
  requests: TimedRequest[];
  error?: string;
};

type PaymentPayload = {
  id: string;
  checksums: {
    complete: string;
    fail: string;
  };
};

type CookieJar = {
  cookie: string;
};

const prisma = new PrismaClient();
const sessionTokens = new SessionTokenService();
const accessTokensByEmail = new Map<string, string>();

const authServiceUrl = process.env.AUTH_SERVICE_URL ?? "http://localhost:4001";
const seatServiceUrl = process.env.SEAT_SERVICE_URL ?? "http://localhost:4002";
const paymentServiceUrl =
  process.env.PAYMENT_SERVICE_URL ?? "http://localhost:4003";
const concurrency = Number(process.env.PERF_CONCURRENCY ?? "100");
const password = process.env.PERF_PASSWORD ?? "password123";
const includeLogin = process.env.PERF_INCLUDE_LOGIN === "true";
const seatLabels = ["A1", "A2", "A3"];
const expectedConfirmed = Math.min(concurrency, seatLabels.length);
const expectedConflicts = concurrency - expectedConfirmed;
const expectedMaxWallTimeMs = Number(process.env.PERF_MAX_WALL_TIME_MS ?? "10000");
const expectedMaxFlowP95Ms = Number(process.env.PERF_MAX_FLOW_P95_MS ?? "10000");
const expectedMaxRequestP95Ms = Number(
  process.env.PERF_MAX_REQUEST_P95_MS ?? "3000",
);

function percentile(values: number[], percentileValue: number) {
  if (values.length === 0) {
    return 0;
  }

  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil((percentileValue / 100) * sorted.length) - 1;

  return sorted[Math.max(0, Math.min(index, sorted.length - 1))];
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}

function readSetCookie(headers: Headers) {
  const getSetCookie = (
    headers as Headers & { getSetCookie?: () => string[] }
  ).getSetCookie;
  const setCookies =
    typeof getSetCookie === "function"
      ? getSetCookie.call(headers)
      : [headers.get("set-cookie")].filter(Boolean);

  return setCookies
    .map((cookie) => cookie?.split(";")[0])
    .filter(Boolean)
    .join("; ");
}

async function requestJson(
  name: string,
  url: string,
  options: RequestInit = {},
  jar?: CookieJar,
) {
  const started = performance.now();
  const response = await fetch(url, {
    ...options,
    headers: {
      "content-type": "application/json",
      ...(jar?.cookie ? { cookie: jar.cookie } : {}),
      ...(options.headers ?? {}),
    },
  });
  const durationMs = performance.now() - started;
  const text = await response.text();
  const json = text ? (JSON.parse(text) as JsonValue) : {};
  const setCookie = readSetCookie(response.headers);

  if (jar && setCookie) {
    jar.cookie = setCookie;
  }

  return {
    response,
    json,
    timed: {
      name,
      status: response.status,
      durationMs,
      ok: response.ok,
    },
  };
}

async function assertServerIsReachable() {
  try {
    await requestJson("health.auth", `${authServiceUrl}/health/ready`);
    await requestJson("health.seats", `${seatServiceUrl}/health/ready`);
    await requestJson("health.payment", `${paymentServiceUrl}/health/ready`);
  } catch (error) {
    throw new Error(
      `Cannot reach microservices. Start them first with "npm run dev:auth", "npm run dev:seat", and "npm run dev:payment". Original error: ${String(error)}`,
    );
  }
}

async function resetPerformanceFixture() {
  accessTokensByEmail.clear();
  await prisma.outboxEvent.deleteMany();
  await prisma.webhookEvent.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.reservation.deleteMany();
  await prisma.session.deleteMany();
  await prisma.seat.deleteMany();
  await prisma.user.deleteMany();

  const passwordHash = await argon2.hash(password, {
    type: argon2.argon2id,
  });

  for (const index of Array.from({ length: concurrency }, (_, item) => item)) {
    const email = `perf-user-${index + 1}@example.com`;
    const refreshToken = sessionTokens.createRefreshToken();
    const familyId = sessionTokens.createFamilyId();
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash,
      },
    });

    const session = await prisma.session.create({
      data: {
        userId: user.id,
        refreshTokenHash: sessionTokens.hashRefreshToken(refreshToken),
        familyId,
        expiresAt: sessionTokens.refreshTokenExpiresAt(),
      },
    });
    const accessToken = sessionTokens.createAccessToken({
      userId: user.id,
      email: user.email,
      sessionId: session.id,
      familyId,
    });

    accessTokensByEmail.set(email, accessToken.token);
  }

  await prisma.seat.createMany({
    data: seatLabels.map((label) => ({ label })),
  });
}

async function getSeatIdByLabel() {
  const { json } = await requestJson("seats.list", `${seatServiceUrl}/seats`);
  const seats = json.seats as Array<{ id: string; label: string }>;

  return new Map(seats.map((seat) => [seat.label, seat.id]));
}

async function runVirtualUser(index: number, seatIdByLabel: Map<string, string>) {
  const userEmail = `perf-user-${index + 1}@example.com`;
  const targetSeat = seatLabels[index % seatLabels.length];
  const targetSeatId = seatIdByLabel.get(targetSeat);
  const jar: CookieJar = { cookie: "" };
  const requests: TimedRequest[] = [];
  const started = performance.now();
  const accessToken = accessTokensByEmail.get(userEmail);
  const virtualUserHeaders = {
    "x-forwarded-for": `10.0.0.${index + 1}`,
  };

  if (!targetSeatId) {
    throw new Error(`Missing target seat ${targetSeat}.`);
  }

  try {
    if (!accessToken) {
      throw new Error(`Missing access token for ${userEmail}.`);
    }

    if (includeLogin) {
      const login = await requestJson(
        "auth.login",
        `${authServiceUrl}/auth/login`,
        {
          method: "POST",
          headers: virtualUserHeaders,
          body: JSON.stringify({ email: userEmail, password }),
        },
        jar,
      );
      requests.push(login.timed);

      if (!login.response.ok) {
        return {
          user: userEmail,
          targetSeat,
          status: "FAILED",
          flowDurationMs: performance.now() - started,
          requests,
          error: `Login failed with ${login.response.status}`,
        } satisfies VirtualUserResult;
      }
    }

    const reservation = await requestJson(
      "reservations.create",
      `${seatServiceUrl}/reservations`,
      {
        method: "POST",
          headers: {
            ...virtualUserHeaders,
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ seatId: targetSeatId }),
      },
      includeLogin ? jar : undefined,
    );
    requests.push(reservation.timed);

    if (reservation.response.status === 409) {
      return {
        user: userEmail,
        targetSeat,
        status: "CONFLICT",
        flowDurationMs: performance.now() - started,
        requests,
      } satisfies VirtualUserResult;
    }

    if (!reservation.response.ok) {
      return {
        user: userEmail,
        targetSeat,
        status: "FAILED",
        flowDurationMs: performance.now() - started,
        requests,
        error: `Reservation failed with ${reservation.response.status}`,
      } satisfies VirtualUserResult;
    }

    const reservationPayload = reservation.json.reservation as { id: string };

    const payment = await requestJson(
      "payments.create",
      `${paymentServiceUrl}/payments`,
      {
        method: "POST",
          headers: {
            ...virtualUserHeaders,
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ reservationId: reservationPayload.id }),
      },
      includeLogin ? jar : undefined,
    );
    requests.push(payment.timed);

    if (!payment.response.ok) {
      return {
        user: userEmail,
        targetSeat,
        status: "FAILED",
        flowDurationMs: performance.now() - started,
        requests,
        error: `Payment creation failed with ${payment.response.status}`,
      } satisfies VirtualUserResult;
    }

    const paymentPayload = payment.json.payment as PaymentPayload;
    const complete = await requestJson(
      "payments.complete",
      `${paymentServiceUrl}/payments/${paymentPayload.id}/complete`,
      {
        method: "POST",
          headers: {
            ...virtualUserHeaders,
          authorization: `Bearer ${accessToken}`,
          "x-payment-checksum": paymentPayload.checksums.complete,
        },
      },
      includeLogin ? jar : undefined,
    );
    requests.push(complete.timed);

    if (!complete.response.ok) {
      return {
        user: userEmail,
        targetSeat,
        status: "FAILED",
        flowDurationMs: performance.now() - started,
        requests,
        error: `Payment completion failed with ${complete.response.status}`,
      } satisfies VirtualUserResult;
    }

    return {
      user: userEmail,
      targetSeat,
      status: "CONFIRMED",
      flowDurationMs: performance.now() - started,
      requests,
    } satisfies VirtualUserResult;
  } catch (error) {
    return {
      user: userEmail,
      targetSeat,
      status: "FAILED",
      flowDurationMs: performance.now() - started,
      requests,
      error: String(error),
    } satisfies VirtualUserResult;
  }
}

async function main() {
  await assertServerIsReachable();
  await resetPerformanceFixture();

  const seatIdByLabel = await getSeatIdByLabel();
  const started = performance.now();
  const results = await Promise.all(
    Array.from({ length: concurrency }, (_, index) =>
      runVirtualUser(index, seatIdByLabel),
    ),
  );
  const totalDurationMs = performance.now() - started;
  const allRequests = results.flatMap((result) => result.requests);
  const finalSeats = await requestJson("seats.final", `${seatServiceUrl}/seats`);
  const seats = finalSeats.json.seats as Array<{ label: string; status: string }>;

  const confirmed = results.filter((result) => result.status === "CONFIRMED");
  const conflicts = results.filter((result) => result.status === "CONFLICT");
  const failures = results.filter((result) => result.status === "FAILED");
  const reservedSeats = seats.filter((seat) => seat.status === "RESERVED");
  const reservedLabels = reservedSeats.map((seat) => seat.label).sort();
  const requestDurations = allRequests.map((request) => request.durationMs);
  const flowDurations = results.map((result) => result.flowDurationMs);
  const wallTimeMs = round(totalDurationMs);
  const flowP95Ms = round(percentile(flowDurations, 95));
  const requestP95Ms = round(percentile(requestDurations, 95));

  const expectations = [
    {
      name: "confirmed reservations",
      expected: expectedConfirmed,
      actual: confirmed.length,
      pass: confirmed.length === expectedConfirmed,
    },
    {
      name: "conflicted users",
      expected: expectedConflicts,
      actual: conflicts.length,
      pass: conflicts.length === expectedConflicts,
    },
    {
      name: "unexpected failures",
      expected: 0,
      actual: failures.length,
      pass: failures.length === 0,
    },
    {
      name: "reserved seat count",
      expected: expectedConfirmed,
      actual: reservedSeats.length,
      pass: reservedSeats.length === expectedConfirmed,
    },
    {
      name: "unique reserved seats",
      expected: expectedConfirmed,
      actual: new Set(reservedLabels).size,
      pass: new Set(reservedLabels).size === expectedConfirmed,
    },
    {
      name: "wall time ms",
      expected: `<= ${expectedMaxWallTimeMs}`,
      actual: wallTimeMs,
      pass: wallTimeMs <= expectedMaxWallTimeMs,
    },
    {
      name: "flow p95 ms",
      expected: `<= ${expectedMaxFlowP95Ms}`,
      actual: flowP95Ms,
      pass: flowP95Ms <= expectedMaxFlowP95Ms,
    },
    {
      name: "request p95 ms",
      expected: `<= ${expectedMaxRequestP95Ms}`,
      actual: requestP95Ms,
      pass: requestP95Ms <= expectedMaxRequestP95Ms,
    },
  ];

  const endpointStats = Array.from(
    allRequests.reduce((map, request) => {
      const durations = map.get(request.name) ?? [];
      durations.push(request.durationMs);
      map.set(request.name, durations);
      return map;
    }, new Map<string, number[]>()),
  ).map(([endpoint, durations]) => ({
    endpoint,
    calls: durations.length,
    p50Ms: round(percentile(durations, 50)),
    p95Ms: round(percentile(durations, 95)),
    maxMs: round(Math.max(...durations)),
  }));

  console.log("\nAPI concurrency performance test");
  console.log("--------------------------------");
  console.log(`Auth URL: ${authServiceUrl}`);
  console.log(`Seat URL: ${seatServiceUrl}`);
  console.log(`Payment URL: ${paymentServiceUrl}`);
  console.log(`Concurrency: ${concurrency} users`);
  console.log(`Include login: ${includeLogin ? "yes" : "no"}`);
  console.log(`Seats: ${seatLabels.join(", ")}`);
  console.log(`Total wall time: ${wallTimeMs} ms`);

  console.log("\nExpectation check");
  console.table(expectations);

  console.log("\nOutcome summary");
  console.table([
    { metric: "confirmed", value: confirmed.length },
    { metric: "conflicts", value: conflicts.length },
    { metric: "failures", value: failures.length },
    { metric: "reservedLabels", value: reservedLabels.join(", ") },
    { metric: "flow p50 ms", value: round(percentile(flowDurations, 50)) },
    { metric: "flow p95 ms", value: flowP95Ms },
    { metric: "request p95 ms", value: requestP95Ms },
  ]);

  console.log("\nEndpoint latency");
  console.table(endpointStats);

  if (failures.length > 0) {
    console.log("\nFailures");
    console.table(
      failures.map((failure) => ({
        user: failure.user,
        targetSeat: failure.targetSeat,
        error: failure.error,
      })),
    );
  }

  const passed = expectations.every((expectation) => expectation.pass);

  await prisma.$disconnect();

  if (!passed) {
    process.exitCode = 1;
  }
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
