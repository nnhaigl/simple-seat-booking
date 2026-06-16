import { Module } from "@nestjs/common";
import { HealthModule } from "./module/health/health.module";
import { MetricsModule } from "./module/metrics/metrics.module";
import { SeatModule } from "./module/seat/seat.module";

@Module({
  imports: [SeatModule, HealthModule, MetricsModule],
})
export class SeatAppModule {}
