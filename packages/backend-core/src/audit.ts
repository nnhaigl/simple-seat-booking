import { getRequestId } from "./request-context";

type AuditEvent = {
  service: string;
  action: string;
  actorId?: string;
  targetId?: string;
  outcome: "success" | "failure" | "blocked";
  reason?: string;
  metadata?: Record<string, string | number | boolean | null>;
};

export function audit(event: AuditEvent) {
  console.info(
    JSON.stringify({
      level: "info",
      type: "audit",
      at: new Date().toISOString(),
      requestId: getRequestId(),
      ...event,
    }),
  );
}
