import amqplib from "amqplib";
import crypto from "node:crypto";
import { getRequestId } from "./request-context";

export type DomainEvent = {
  type: string;
  version: number;
  id: string;
  occurredAt: string;
  payload: Record<string, unknown>;
};

export async function publishDomainEvent(event: DomainEvent) {
  const rabbitUrl = process.env.RABBITMQ_URL;
  const requestId = getRequestId();

  if (!rabbitUrl) {
    console.info(
      JSON.stringify({
        level: "info",
        type: "domain_event",
        transport: "stdout",
        requestId,
        event,
      }),
    );
    return;
  }

  const connection = await amqplib.connect(rabbitUrl);
  const channel = await connection.createChannel();

  try {
    await channel.assertExchange("reservation.events", "topic", {
      durable: true,
    });
    channel.publish(
      "reservation.events",
      event.type,
      Buffer.from(JSON.stringify(event)),
      {
        contentType: "application/json",
        deliveryMode: 2,
        messageId: event.id,
        timestamp: Date.now(),
        headers: requestId ? { requestId } : undefined,
      },
    );
  } finally {
    await channel.close();
    await connection.close();
  }
}

export function createEventId(prefix: string) {
  return `${prefix}_${crypto.randomUUID()}`;
}
