import { Controller, Get } from "@nestjs/common";
import { prisma } from "../../../../../../lib/server/db";

@Controller("health")
export class HealthController {
  @Get()
  live() {
    return {
      status: "ok",
      service: "auth-service",
      timestamp: new Date().toISOString(),
    };
  }

  @Get("ready")
  async ready() {
    await prisma.$queryRaw`SELECT 1`;
    return {
      status: "ready",
      service: "auth-service",
      checks: { database: "ok" },
      timestamp: new Date().toISOString(),
    };
  }
}
