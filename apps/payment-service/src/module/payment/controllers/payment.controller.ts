import {
  Body,
  Controller,
  Headers,
  Inject,
  Param,
  Post,
} from "@nestjs/common";
import { z } from "zod";
import {
  assertRateLimit,
  clientIp,
  requireUserFromAuthService,
} from "../../../../../../packages/backend-core/src";
import { PaymentService } from "../services/payment.service";

const startPaymentSchema = z.object({
  reservationId: z.string().min(1),
});

const paymentWebhookSchema = z.object({
  eventId: z.string().min(1),
  type: z.enum(["payment.completed", "payment.failed"]),
  providerRef: z.string().min(1),
});

@Controller("payments")
export class PaymentController {
  constructor(
    @Inject(PaymentService) private readonly paymentService: PaymentService,
  ) {}

  @Post()
  async start(
    @Body() body: unknown,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    await assertRateLimit(`payment.start:${clientIp(headers)}`, 60, 60_000);
    const user = await requireUserFromAuthService(
      String(headers.cookie ?? ""),
      typeof headers.authorization === "string" ? headers.authorization : undefined,
    );
    const input = startPaymentSchema.parse(body);
    const payment = await this.paymentService.start(user.id, input.reservationId);
    return { payment };
  }

  @Post(":id/complete")
  async complete(
    @Param("id") id: string,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    await assertRateLimit(`payment.complete:${clientIp(headers)}`, 60, 60_000);
    const user = await requireUserFromAuthService(
      String(headers.cookie ?? ""),
      typeof headers.authorization === "string" ? headers.authorization : undefined,
    );
    const checksum = headers["x-payment-checksum"];
    const payment = await this.paymentService.complete(
      user.id,
      id,
      typeof checksum === "string" ? checksum : null,
    );
    return { payment };
  }

  @Post(":id/fail")
  async fail(
    @Param("id") id: string,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    await assertRateLimit(`payment.fail:${clientIp(headers)}`, 60, 60_000);
    const user = await requireUserFromAuthService(
      String(headers.cookie ?? ""),
      typeof headers.authorization === "string" ? headers.authorization : undefined,
    );
    const checksum = headers["x-payment-checksum"];
    const payment = await this.paymentService.fail(
      user.id,
      id,
      typeof checksum === "string" ? checksum : null,
    );
    return { payment };
  }

  @Post("webhooks/mock")
  async webhook(
    @Body() body: unknown,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    await assertRateLimit(`payment.webhook:${clientIp(headers)}`, 300, 60_000);
    const payload = paymentWebhookSchema.parse(body);
    const result = await this.paymentService.handleWebhook(
      payload,
      typeof headers["x-webhook-signature"] === "string"
        ? headers["x-webhook-signature"]
        : undefined,
      typeof headers["x-webhook-timestamp"] === "string"
        ? headers["x-webhook-timestamp"]
        : undefined,
    );

    return {
      duplicate: result.duplicate,
      processed: result.processed,
      payment: result.payment ?? null,
    };
  }
}
