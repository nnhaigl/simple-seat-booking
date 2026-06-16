import { Module } from "@nestjs/common";
import { PaymentSigner } from "../../../../../packages/backend-core/src";
import { PaymentController } from "./controllers/payment.controller";
import { PaymentPresenter } from "./presenters/payment.presenter";
import { PaymentEventPublisher } from "./publishers/payment-event.publisher";
import { PaymentRepository } from "./repositories/payment.repository";
import { PaymentExpiryService } from "./services/payment-expiry.service";
import { PaymentService } from "./services/payment.service";
import { PaymentWebhookSigner } from "./webhooks/payment-webhook-signer";
import { OutboxWorkerService } from "./workers/outbox-worker.service";

@Module({
  controllers: [PaymentController],
  providers: [
    PaymentService,
    PaymentRepository,
    PaymentExpiryService,
    PaymentPresenter,
    PaymentSigner,
    PaymentEventPublisher,
    PaymentWebhookSigner,
    OutboxWorkerService,
  ],
})
export class PaymentModule {}
