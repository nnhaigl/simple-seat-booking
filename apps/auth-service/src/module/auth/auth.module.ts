import { Module } from "@nestjs/common";
import { HoldReleaseClient } from "./clients/hold-release.client";
import { AuthController } from "./controllers/auth.controller";
import { AuthRepository } from "./repositories/auth.repository";
import { AuthService } from "./services/auth.service";
import { PasswordHasher } from "./services/password-hasher";
import { SessionTokenService } from "./services/session-token.service";

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthRepository,
    HoldReleaseClient,
    PasswordHasher,
    SessionTokenService,
  ],
})
export class AuthModule {}
