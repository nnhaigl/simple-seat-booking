import { Injectable } from "@nestjs/common";
import {
  createEventId,
  publishDomainEvent,
} from "../../../../../../packages/backend-core/src";
import type { PaymentView } from "../../../../../../packages/shared/src";

@Injectable()
export class PaymentEventPublisher {
  paymentCompleted(payment: PaymentView) {
    return publishDomainEvent({
      type: "payment.completed",
      version: 1,
      id: createEventId("evt"),
      occurredAt: new Date().toISOString(),
      payload: {
        paymentId: payment.id,
        reservationId: payment.reservationId,
        status: payment.status,
      },
    });
  }

  paymentFailed(payment: PaymentView) {
    return publishDomainEvent({
      type: "payment.failed",
      version: 1,
      id: createEventId("evt"),
      occurredAt: new Date().toISOString(),
      payload: {
        paymentId: payment.id,
        reservationId: payment.reservationId,
        status: payment.status,
      },
    });
  }
}
