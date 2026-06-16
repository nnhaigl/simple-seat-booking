import { Module } from "@nestjs/common";
import { AuthModule } from "./module/auth/auth.module";
import { HealthModule } from "./module/health/health.module";
import { MetricsModule } from "./module/metrics/metrics.module";

@Module({
  imports: [AuthModule, HealthModule, MetricsModule],
})
export class AuthAppModule {}
