import { NestFactory } from "@nestjs/core";
import { configureHttpApp } from "../../../packages/backend-core/src";
import { PaymentAppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create(PaymentAppModule);
  configureHttpApp(app, { serviceName: "payment-service" });
  await app.listen(Number(process.env.PAYMENT_SERVICE_PORT ?? "4003"));
}

void bootstrap();
