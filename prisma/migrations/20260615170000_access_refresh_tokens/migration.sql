ALTER TABLE "Session" RENAME COLUMN "tokenHash" TO "refreshTokenHash";
ALTER TABLE "Session" RENAME COLUMN "rotatedToTokenHash" TO "rotatedToRefreshTokenHash";
ALTER INDEX "Session_tokenHash_key" RENAME TO "Session_refreshTokenHash_key";
