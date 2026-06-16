import { NestFactory } from "@nestjs/core";
import { configureHttpApp } from "../../../packages/backend-core/src";
import { SeatAppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create(SeatAppModule);
  configureHttpApp(app, { serviceName: "seat-service" });
  await app.listen(Number(process.env.SEAT_SERVICE_PORT ?? "4002"));
}

void bootstrap();
