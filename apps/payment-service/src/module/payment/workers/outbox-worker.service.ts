import {
  Inject,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import {
  createEventId,
  publishDomainEvent,
} from "../../../../../../packages/backend-core/src";
import { PaymentRepository } from "../repositories/payment.repository";

function workerIntervalMs() {
  const value = Number(process.env.OUTBOX_WORKER_INTERVAL_MS ?? "5000");
  return Number.isFinite(value) && value > 0 ? value : 5000;
}

function workerBatchSize() {
  const value = Number(process.env.OUTBOX_WORKER_BATCH_SIZE ?? "25");
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 25;
}

function maxAttempts() {
  const value = Number(process.env.OUTBOX_MAX_ATTEMPTS ?? "5");
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 5;
}

@Injectable()
export class OutboxWorkerService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(PaymentRepository) private readonly repository: PaymentRepository,
  ) {}

  onModuleInit() {
    if (process.env.OUTBOX_WORKER_ENABLED === "false") {
      return;
    }

    this.timer = setInterval(() => {
      void this.drain();
    }, workerIntervalMs());
    this.timer.unref();
    void this.drain();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
    }
  }

  private async drain() {
    if (this.running) {
      return;
    }

    this.running = true;
    try {
      const attemptsLimit = maxAttempts();
      const rows = await this.repository.claimDueOutbox(
        workerBatchSize(),
        attemptsLimit,
      );

      for (const row of rows) {
        try {
          await publishDomainEvent({
            type: row.type,
            version: 1,
            id: createEventId("evt"),
            occurredAt: new Date().toISOString(),
            payload: JSON.parse(row.payload) as Record<string, unknown>,
          });
          await this.repository.markOutboxPublished(row.id);
        } catch {
          await this.repository.markOutboxFailed(
            row.id,
            row.attempts,
            attemptsLimit,
          );
        }
      }
    } finally {
      this.running = false;
    }
  }
}
