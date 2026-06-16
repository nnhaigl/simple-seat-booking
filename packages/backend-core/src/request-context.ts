import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";

export const REQUEST_ID_HEADER = "x-request-id";

type HeaderValue = string | string[] | undefined;

type RequestLike = {
  method?: string;
  originalUrl?: string;
  url?: string;
  headers?: Record<string, HeaderValue>;
};

type ResponseLike = {
  statusCode?: number;
  setHeader: (name: string, value: string) => void;
  on: (event: "finish", listener: () => void) => void;
};

export type RequestContext = {
  requestId: string;
  service: string;
  method?: string;
  path?: string;
};

const requestContext = new AsyncLocalStorage<RequestContext>();

export function getRequestContext() {
  return requestContext.getStore();
}

export function getRequestId() {
  return getRequestContext()?.requestId;
}

export function requestContextMiddleware(service: string) {
  return (request: RequestLike, response: ResponseLike, next: () => void) => {
    const startedAt = performance.now();
    const requestId = normalizeRequestId(
      request.headers?.[REQUEST_ID_HEADER],
    );
    const context: RequestContext = {
      requestId,
      service,
      method: request.method,
      path: request.originalUrl ?? request.url,
    };

    response.setHeader(REQUEST_ID_HEADER, requestId);

    requestContext.run(context, () => {
      response.on("finish", () => {
        const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
        console.info(
          JSON.stringify({
            level: "info",
            type: "http_request",
            at: new Date().toISOString(),
            service,
            requestId,
            method: request.method,
            path: request.originalUrl ?? request.url,
            statusCode: response.statusCode,
            durationMs,
          }),
        );
      });

      next();
    });
  };
}

function normalizeRequestId(header: HeaderValue) {
  const value = Array.isArray(header) ? header[0] : header;

  if (value && /^[a-zA-Z0-9._:-]{1,128}$/.test(value)) {
    return value;
  }

  return crypto.randomUUID();
}
