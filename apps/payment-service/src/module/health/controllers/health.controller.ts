import { Controller, Get } from "@nestjs/common";
import { prisma } from "../../../../../../lib/server/db";

@Controller("health")
export class HealthController {
  @Get()
  live() {
    return {
      status: "ok",
      service: "payment-service",
      timestamp: new Date().toISOString(),
    };
  }

  @Get("ready")
  async ready() {
    await prisma.$queryRaw`SELECT 1`;
    return {
      status: "ready",
      service: "payment-service",
      checks: { database: "ok" },
      timestamp: new Date().toISOString(),
    };
  }
}
