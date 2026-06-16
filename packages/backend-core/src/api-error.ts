export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code = "REQUEST_FAILED",
    public readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}

export function isApiError(error: unknown): error is ApiError {
  return (
    error instanceof Error &&
    "status" in error &&
    typeof (error as { status?: unknown }).status === "number" &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
  );
}
