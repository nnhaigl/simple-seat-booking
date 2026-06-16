import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { z } from "zod";
import type { Request, Response } from "express";
import {
  assertRateLimit,
  clientIp,
} from "../../../../../../packages/backend-core/src";
import { AuthService } from "../services/auth.service";
import {
  ACCESS_TOKEN_COOKIE_NAME,
  REFRESH_TOKEN_COOKIE_NAME,
} from "../services/session-token.service";

const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
  client: z.enum(["web", "mobile"]).optional().default("web"),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1).optional(),
});

function cookieOptions(expires: Date, path = "/") {
  return {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: process.env.NODE_ENV === "production",
    path,
    expires,
  };
}

function bearerToken(authorization: string | undefined) {
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  return match?.[1];
}

function requestAccessToken(request: Request) {
  return (
    (request.cookies?.[ACCESS_TOKEN_COOKIE_NAME] as string | undefined) ??
    bearerToken(request.headers.authorization)
  );
}

function requestRefreshToken(
  request: Request,
  body?: { refreshToken?: string },
  options: { allowAuthorizationHeader?: boolean } = {},
) {
  return (
    (request.cookies?.[REFRESH_TOKEN_COOKIE_NAME] as string | undefined) ??
    body?.refreshToken ??
    (options.allowAuthorizationHeader
      ? bearerToken(request.headers.authorization)
      : undefined)
  );
}

function setAuthCookies(response: Response, session: {
  accessToken: string;
  accessTokenExpiresAt: Date;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}) {
  response.cookie(
    ACCESS_TOKEN_COOKIE_NAME,
    session.accessToken,
    cookieOptions(session.accessTokenExpiresAt),
  );
  response.cookie(
    REFRESH_TOKEN_COOKIE_NAME,
    session.refreshToken,
    cookieOptions(session.refreshTokenExpiresAt, "/auth"),
  );
}

function clearAuthCookies(response: Response) {
  response.clearCookie(ACCESS_TOKEN_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
  response.clearCookie(REFRESH_TOKEN_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/auth",
  });
}

@Controller("auth")
export class AuthController {
  constructor(@Inject(AuthService) private readonly authService: AuthService) {}

  @Post("login")
  async login(
    @Body() body: unknown,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) response: Response,
  ) {
    await assertRateLimit(`auth.login:${clientIp(headers)}`, 10, 60_000);
    const input = loginSchema.parse(body);
    const session = await this.authService.login(input.email, input.password);

    if (input.client === "web") {
      setAuthCookies(response, session);
    }

    return {
      user: session.user,
      accessTokenExpiresAt: session.accessTokenExpiresAt.toISOString(),
      refreshTokenExpiresAt: session.refreshTokenExpiresAt.toISOString(),
      accessToken: input.client === "mobile" ? session.accessToken : undefined,
      refreshToken: input.client === "mobile" ? session.refreshToken : undefined,
    };
  }

  @Get("me")
  async me(@Req() request: Request) {
    const user = await this.authService.currentUser(requestAccessToken(request));
    return { user };
  }

  @Post("refresh")
  async refresh(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const input = refreshSchema.parse(body ?? {});
    const usedRefreshCookie = Boolean(
      request.cookies?.[REFRESH_TOKEN_COOKIE_NAME],
    );
    const session = await this.authService.refresh(
      requestRefreshToken(request, input, { allowAuthorizationHeader: true }),
    );

    if (usedRefreshCookie) {
      setAuthCookies(response, session);
    }

    return {
      user: session.user,
      accessTokenExpiresAt: session.accessTokenExpiresAt.toISOString(),
      refreshTokenExpiresAt: session.refreshTokenExpiresAt.toISOString(),
      accessToken: usedRefreshCookie ? undefined : session.accessToken,
      refreshToken: usedRefreshCookie ? undefined : session.refreshToken,
    };
  }

  @Post("logout")
  async logout(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const input = refreshSchema.parse(body ?? {});
    const result = await this.authService.logout(
      requestRefreshToken(request, input),
      requestAccessToken(request),
    );
    clearAuthCookies(response);
    return { ok: true, ...result };
  }
}
