import "reflect-metadata";
import cookieParser from "cookie-parser";
import cors from "cors";
import { INestApplication } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { JsonExceptionFilter } from "./http-exception.filter";
import { requestContextMiddleware } from "./request-context";

export function configureHttpApp(
  app: INestApplication,
  options: { serviceName: string },
) {
  app.enableShutdownHooks();
  app.use(requestContextMiddleware(options.serviceName));
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "no-referrer");
    next();
  });
  app.use(cookieParser());
  app.use(
    cors({
      origin: process.env.WEB_ORIGIN ?? "http://localhost:3000",
      credentials: true,
    }),
  );
  app.useGlobalFilters(new JsonExceptionFilter());
}
