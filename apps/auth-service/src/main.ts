import { NestFactory } from "@nestjs/core";
import { configureHttpApp } from "../../../packages/backend-core/src";
import { AuthAppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create(AuthAppModule);
  configureHttpApp(app, { serviceName: "auth-service" });
  await app.listen(Number(process.env.AUTH_SERVICE_PORT ?? "4001"));
}

void bootstrap();
