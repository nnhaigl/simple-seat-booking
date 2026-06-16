import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from "@nestjs/common";
import { ZodError } from "zod";
import { isApiError } from "./api-error";
import { getRequestId, REQUEST_ID_HEADER } from "./request-context";

@Catch()
export class JsonExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<{
      status: (statusCode: number) => {
        set: (headers: Record<string, string>) => unknown;
        json: (body: unknown) => unknown;
      };
    }>();
    const requestId = getRequestId();

    if (isApiError(exception)) {
      const result = response.status(exception.status);
      if (requestId) {
        result.set({ [REQUEST_ID_HEADER]: requestId });
      }
      if (exception.headers) {
        result.set(exception.headers);
      }
      result.json({
        error: {
          code: exception.code,
          message: exception.message,
          requestId,
        },
      });
      return;
    }

    if (exception instanceof ZodError) {
      response.status(422).json({
        error: {
          code: "VALIDATION_FAILED",
          message: "Request payload is invalid.",
          requestId,
          issues: exception.issues,
        },
      });
      return;
    }

    if (exception instanceof HttpException) {
      response.status(exception.getStatus()).json({
        error: {
          code: "REQUEST_FAILED",
          message: exception.message,
          requestId,
        },
      });
      return;
    }

    console.error(
      JSON.stringify({
        level: "error",
        type: "unhandled_exception",
        at: new Date().toISOString(),
        requestId,
        error:
          exception instanceof Error
            ? { name: exception.name, message: exception.message, stack: exception.stack }
            : { message: String(exception) },
      }),
    );
    response.status(500).json({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong.",
        requestId,
      },
    });
  }
}
