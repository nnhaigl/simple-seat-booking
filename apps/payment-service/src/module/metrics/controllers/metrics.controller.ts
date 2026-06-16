import { Controller, Get, Header } from "@nestjs/common";
import { renderServiceMetrics } from "../../../../../../packages/backend-core/src";

@Controller("metrics")
export class MetricsController {
  @Get()
  @Header("Content-Type", "text/plain; version=0.0.4")
  metrics() {
    return renderServiceMetrics("payment-service");
  }
}
