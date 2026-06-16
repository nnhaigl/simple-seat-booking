import { Injectable } from "@nestjs/common";
import { prisma } from "../../../../../../lib/server/db";

export type AuthDbClient = Pick<typeof prisma, "session">;

@Injectable()
export class AuthRepository {
  transaction<T>(fn: (tx: AuthDbClient) => Promise<T>) {
    return prisma.$transaction(fn);
  }

  findUserByEmail(email: string) {
    return prisma.user.findUnique({
      where: { email },
    });
  }

  createSession(
    userId: string,
    refreshTokenHash: string,
    familyId: string,
    expiresAt: Date,
    client: AuthDbClient = prisma,
  ) {
    return client.session.create({
      data: {
        userId,
        refreshTokenHash,
        familyId,
        expiresAt,
      },
    });
  }

  findSessionById(id: string) {
    return prisma.session.findUnique({
      where: { id },
      include: { user: true },
    });
  }

  findSessionByRefreshTokenHash(refreshTokenHash: string) {
    return prisma.session.findUnique({
      where: { refreshTokenHash },
      include: { user: true },
    });
  }

  markSessionUsed(id: string) {
    return prisma.session.updateMany({
      where: {
        id,
        revokedAt: null,
      },
      data: { lastUsedAt: new Date() },
    });
  }

  rotateSession(
    client: AuthDbClient,
    input: {
      currentSessionId: string;
      newRefreshTokenHash: string;
      familyId: string;
      userId: string;
      expiresAt: Date;
      rotatedAt: Date;
    },
  ) {
    return client.session
      .updateMany({
        where: {
          id: input.currentSessionId,
          revokedAt: null,
        },
        data: {
          revokedAt: input.rotatedAt,
          rotatedToRefreshTokenHash: input.newRefreshTokenHash,
          lastUsedAt: input.rotatedAt,
        },
      })
      .then((rotation) => {
        if (rotation.count !== 1) {
          return null;
        }

        return this.createSession(
          input.userId,
          input.newRefreshTokenHash,
          input.familyId,
          input.expiresAt,
          client,
        );
      });
  }

  revokeSession(id: string) {
    return prisma.session.update({
      where: { id },
      data: { revokedAt: new Date() },
    });
  }

  revokeFamily(familyId: string, reuseDetectedAt?: Date) {
    return prisma.session.updateMany({
      where: {
        familyId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
        reuseDetectedAt,
      },
    });
  }

  deleteExpiredSession(id: string) {
    return prisma.session.deleteMany({
      where: { id },
    });
  }
}
