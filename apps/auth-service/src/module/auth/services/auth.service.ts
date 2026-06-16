import { Inject, Injectable } from "@nestjs/common";
import { ApiError, audit } from "../../../../../../packages/backend-core/src";
import { HoldReleaseClient } from "../clients/hold-release.client";
import { AuthRepository } from "../repositories/auth.repository";
import { PasswordHasher } from "./password-hasher";
import { SessionTokenService } from "./session-token.service";

@Injectable()
export class AuthService {
  constructor(
    @Inject(AuthRepository)
    private readonly repository: AuthRepository,
    @Inject(PasswordHasher)
    private readonly passwordHasher: PasswordHasher,
    @Inject(SessionTokenService)
    private readonly sessionTokens: SessionTokenService,
    @Inject(HoldReleaseClient)
    private readonly holdReleaseClient: HoldReleaseClient,
  ) {}

  async login(email: string, password: string) {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.repository.findUserByEmail(normalizedEmail);
    const isValid = user
      ? await this.passwordHasher.verify(user.passwordHash, password)
      : await this.passwordHasher.verifyWithDummy(password);

    if (!user || !isValid) {
      audit({
        service: "auth-service",
        action: "auth.login",
        outcome: "failure",
        reason: user ? "invalid_password" : "unknown_email",
      });
      throw new ApiError(401, "Invalid email or password.", "INVALID_LOGIN");
    }

    const refreshToken = this.sessionTokens.createRefreshToken();
    const refreshTokenExpiresAt = this.sessionTokens.refreshTokenExpiresAt();
    const familyId = this.sessionTokens.createFamilyId();

    const session = await this.repository.createSession(
      user.id,
      this.sessionTokens.hashRefreshToken(refreshToken),
      familyId,
      refreshTokenExpiresAt,
    );
    const accessToken = this.sessionTokens.createAccessToken({
      userId: user.id,
      email: user.email,
      sessionId: session.id,
      familyId,
    });

    audit({
      service: "auth-service",
      action: "auth.login",
      actorId: user.id,
      outcome: "success",
    });

    return {
      accessToken: accessToken.token,
      accessTokenExpiresAt: accessToken.expiresAt,
      refreshToken,
      refreshTokenExpiresAt,
      user: {
        id: user.id,
        email: user.email,
      },
    };
  }

  async currentUser(accessToken: string | undefined) {
    const session = await this.findSessionByAccessToken(accessToken);
    if (!session) {
      return null;
    }

    const usage = await this.repository.markSessionUsed(session.id);
    if (usage.count !== 1) {
      return null;
    }

    return {
      id: session.user.id,
      email: session.user.email,
    };
  }

  async refresh(refreshToken: string | undefined) {
    if (!refreshToken) {
      throw new ApiError(401, "Authentication is required.", "UNAUTHENTICATED");
    }

    const refreshTokenHash = this.sessionTokens.hashRefreshToken(refreshToken);
    const session =
      await this.repository.findSessionByRefreshTokenHash(refreshTokenHash);

    if (!session) {
      throw new ApiError(401, "Authentication is required.", "UNAUTHENTICATED");
    }

    if (session.revokedAt) {
      await this.repository.revokeFamily(session.familyId, new Date());
      audit({
        service: "auth-service",
        action: "auth.refresh",
        actorId: session.userId,
        outcome: "blocked",
        reason: "refresh_token_reuse_detected",
      });
      throw new ApiError(
        401,
        "Session reuse was detected. Please log in again.",
        "SESSION_REUSE_DETECTED",
      );
    }

    if (session.expiresAt <= new Date()) {
      await this.repository.deleteExpiredSession(session.id);
      throw new ApiError(401, "Refresh token has expired.", "REFRESH_EXPIRED");
    }

    const newRefreshToken = this.sessionTokens.createRefreshToken();
    const newRefreshTokenHash =
      this.sessionTokens.hashRefreshToken(newRefreshToken);
    const refreshTokenExpiresAt = this.sessionTokens.refreshTokenExpiresAt();
    const rotatedAt = new Date();

    const newSession = await this.repository.transaction((tx) => {
      return this.repository.rotateSession(tx, {
        currentSessionId: session.id,
        newRefreshTokenHash,
        familyId: session.familyId,
        userId: session.userId,
        expiresAt: refreshTokenExpiresAt,
        rotatedAt,
      });
    });

    if (!newSession) {
      await this.repository.revokeFamily(session.familyId, new Date());
      audit({
        service: "auth-service",
        action: "auth.refresh",
        actorId: session.userId,
        outcome: "blocked",
        reason: "refresh_token_reuse_detected",
      });
      throw new ApiError(
        401,
        "Session reuse was detected. Please log in again.",
        "SESSION_REUSE_DETECTED",
      );
    }

    const accessToken = this.sessionTokens.createAccessToken({
      userId: session.user.id,
      email: session.user.email,
      sessionId: newSession.id,
      familyId: session.familyId,
    });

    audit({
      service: "auth-service",
      action: "auth.refresh",
      actorId: session.userId,
      outcome: "success",
    });

    return {
      accessToken: accessToken.token,
      accessTokenExpiresAt: accessToken.expiresAt,
      refreshToken: newRefreshToken,
      refreshTokenExpiresAt,
      user: {
        id: session.user.id,
        email: session.user.email,
      },
    };
  }

  async logout(refreshToken: string | undefined, accessToken?: string | undefined) {
    if (!refreshToken && !accessToken) {
      return { releasedHolds: 0 };
    }

    const session = refreshToken
      ? await this.repository.findSessionByRefreshTokenHash(
          this.sessionTokens.hashRefreshToken(refreshToken),
        )
      : await this.findSessionByAccessToken(accessToken);

    if (!session) {
      return { releasedHolds: 0 };
    }

    const releasedHolds = await this.holdReleaseClient.releaseUserHolds(
      session.userId,
    );

    await this.repository.revokeSession(session.id);

    audit({
      service: "auth-service",
      action: "auth.logout",
      actorId: session.userId,
      outcome: "success",
    });

    return { releasedHolds };
  }

  private async findSessionByAccessToken(accessToken: string | undefined) {
    if (!accessToken) {
      return null;
    }

    const claims = this.sessionTokens.verifyAccessToken(accessToken);
    if (!claims) {
      return null;
    }

    const session = await this.repository.findSessionById(claims.sessionId);
    if (!session) {
      return null;
    }

    if (
      session.userId !== claims.userId ||
      session.user.email !== claims.email ||
      session.familyId !== claims.familyId
    ) {
      return null;
    }

    if (session.expiresAt <= new Date()) {
      await this.repository.deleteExpiredSession(session.id);
      return null;
    }

    if (session.revokedAt) {
      return null;
    }

    return session;
  }
}
