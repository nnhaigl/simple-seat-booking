import crypto from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { createClient } from "redis";
import { ApiError } from "../../../../../../packages/backend-core/src";
import { KeyedMutex } from "./keyed-mutex";

type RedisClient = ReturnType<typeof createClient>;

const RELEASE_LOCK_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

function positiveNumber(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function lockTtlMs() {
  return positiveNumber(process.env.SEAT_LOCK_TTL_MS, 10_000);
}

function lockWaitMs() {
  return positiveNumber(process.env.SEAT_LOCK_WAIT_MS, 2_000);
}

function lockRetryMs() {
  return positiveNumber(process.env.SEAT_LOCK_RETRY_MS, 50);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

@Injectable()
export class SeatLock {
  private redisClient: RedisClient | null = null;
  private redisConnectPromise: Promise<RedisClient> | null = null;

  constructor(@Inject(KeyedMutex) private readonly localMutex: KeyedMutex) {}

  async runExclusive<T>(seatId: string, work: () => Promise<T>): Promise<T> {
    return this.localMutex.runExclusive(seatId, async () => {
      const redisUrl = process.env.REDIS_URL;
      if (!redisUrl) {
        return work();
      }

      return this.runWithRedisLock(redisUrl, seatId, work);
    });
  }

  private async runWithRedisLock<T>(
    redisUrl: string,
    seatId: string,
    work: () => Promise<T>,
  ) {
    const client = await this.client(redisUrl);
    const key = `seat-lock:${seatId}`;
    const token = crypto.randomUUID();
    const deadline = Date.now() + lockWaitMs();

    while (Date.now() <= deadline) {
      const acquired = await client.set(key, token, {
        NX: true,
        PX: lockTtlMs(),
      });

      if (acquired === "OK") {
        try {
          return await work();
        } finally {
          await this.releaseLock(client, key, token, seatId);
        }
      }

      await sleep(lockRetryMs());
    }

    throw new ApiError(
      409,
      "Seat is currently contested. Please retry.",
      "SEAT_LOCK_CONTESTED",
      { "Retry-After": "1" },
    );
  }

  private async releaseLock(
    client: RedisClient,
    key: string,
    token: string,
    seatId: string,
  ) {
    const maxAttempts = 3;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await client.eval(RELEASE_LOCK_SCRIPT, { keys: [key], arguments: [token] });
        return;
      } catch (error) {
        lastError = error;
        if (attempt < maxAttempts) {
          await sleep(50 * attempt);
        }
      }
    }

    // Lock will expire automatically after lockTtlMs(); log for alerting.
    console.error(
      JSON.stringify({
        level: "error",
        type: "redis_lock_release_failed",
        at: new Date().toISOString(),
        seatId,
        error:
          lastError instanceof Error
            ? { name: lastError.name, message: lastError.message }
            : { message: String(lastError) },
      }),
    );
  }

  private async client(redisUrl: string) {
    if (this.redisClient?.isOpen) {
      return this.redisClient;
    }

    if (!this.redisConnectPromise) {
      const client = createClient({ url: redisUrl });
      client.on("error", (error) => {
        console.error(
          JSON.stringify({
            level: "error",
            type: "redis_client_error",
            at: new Date().toISOString(),
            error: { name: error.name, message: error.message },
          }),
        );
      });

      this.redisConnectPromise = client
        .connect()
        .then(() => {
          this.redisClient = client;
          return client;
        })
        .catch((error: unknown) => {
          this.redisClient = null;
          this.redisConnectPromise = null;
          console.error(
            JSON.stringify({
              level: "error",
              type: "redis_connect_failed",
              at: new Date().toISOString(),
              error:
                error instanceof Error
                  ? { name: error.name, message: error.message }
                  : { message: String(error) },
            }),
          );
          throw new ApiError(
            503,
            "Distributed lock backend is unavailable.",
            "LOCK_BACKEND_UNAVAILABLE",
            { "Retry-After": "1" },
          );
        });
    }

    return this.redisConnectPromise;
  }
}
