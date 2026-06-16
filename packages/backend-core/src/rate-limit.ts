import { createClient } from "redis";
import { ApiError } from "./api-error";

// Per-IP fixed-window rate limiter.
//
// When REDIS_URL is set, counts are shared across all service replicas so the
// limit is enforced correctly in multi-replica deployments.
// Without REDIS_URL, each process keeps its own in-memory bucket — suitable
// for local single-process development but not for multi-replica production.
//
// clientIp() only reads forwarded-IP headers when TRUST_PROXY=true, meaning
// the service sits behind a trusted reverse proxy (e.g. ALB) that controls
// x-forwarded-for. Without that flag, the key falls back to a per-route
// global counter to prevent bypass via header spoofing.

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

const INCR_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return count
`;

let redisClient: ReturnType<typeof createClient> | null = null;
let redisConnectPromise: Promise<ReturnType<typeof createClient>> | null = null;

async function getRedisClient() {
  const url = process.env.REDIS_URL;
  if (!url) return null;

  if (redisClient?.isOpen) return redisClient;

  if (!redisConnectPromise) {
    const client = createClient({ url });
    client.on("error", (err: Error) => {
      console.error(
        JSON.stringify({
          level: "error",
          type: "rate_limit_redis_error",
          at: new Date().toISOString(),
          error: { message: err.message },
        }),
      );
    });
    redisConnectPromise = client
      .connect()
      .then(() => {
        redisClient = client;
        return client;
      })
      .catch((err: unknown) => {
        redisClient = null;
        redisConnectPromise = null;
        throw err;
      });
  }

  return redisConnectPromise;
}

export function clientIp(headers: Record<string, string | string[] | undefined>) {
  if (process.env.TRUST_PROXY !== "true") {
    // Forwarded-IP headers are untrusted without an explicit proxy declaration.
    // Rate limiting uses a per-route global key so limits cannot be bypassed
    // by spoofing x-forwarded-for. Set TRUST_PROXY=true when the service sits
    // behind a controlled reverse proxy (ALB, nginx, etc.) for per-IP limits.
    return "global";
  }

  const forwardedFor = String(headers["x-forwarded-for"] ?? "")
    .split(",")[0]
    .trim();
  return (
    forwardedFor ||
    String(headers["x-real-ip"] ?? "") ||
    String(headers["cf-connecting-ip"] ?? "") ||
    "unknown"
  );
}

export async function assertRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<void> {
  try {
    const client = await getRedisClient();
    if (client) {
      const count = (await client.eval(INCR_SCRIPT, {
        keys: [`rl:${key}`],
        arguments: [String(windowMs)],
      })) as number;

      if (count > limit) {
        const retryAfterSeconds = Math.max(1, Math.ceil(windowMs / 1000));
        throw new ApiError(
          429,
          "Too many requests. Try again later.",
          "RATE_LIMITED",
          { "Retry-After": String(retryAfterSeconds) },
        );
      }
      return;
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // Redis unavailable — fall through to in-process limiter.
  }

  // In-process fallback (per-process; not shared across replicas).
  const now = Date.now();
  const current = buckets.get(key);

  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }

  current.count += 1;
  if (current.count > limit) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((current.resetAt - now) / 1000),
    );
    throw new ApiError(
      429,
      "Too many requests. Try again later.",
      "RATE_LIMITED",
      { "Retry-After": String(retryAfterSeconds) },
    );
  }
}
