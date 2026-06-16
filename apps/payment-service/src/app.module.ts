import { Module } from "@nestjs/common";
import { HealthModule } from "./module/health/health.module";
import { MetricsModule } from "./module/metrics/metrics.module";
import { PaymentModule } from "./module/payment/payment.module";

@Module({
  imports: [PaymentModule, HealthModule, MetricsModule],
})
export class PaymentAppModule {}
