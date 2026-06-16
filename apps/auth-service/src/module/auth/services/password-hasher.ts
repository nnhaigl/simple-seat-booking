import { Injectable } from "@nestjs/common";
import argon2 from "argon2";

@Injectable()
export class PasswordHasher {
  private readonly dummyPasswordHashPromise = argon2.hash("dummy-password", {
    type: argon2.argon2id,
  });

  verify(hash: string, password: string) {
    return argon2.verify(hash, password);
  }

  async verifyWithDummy(password: string) {
    const dummyHash = await this.dummyPasswordHashPromise;
    await argon2.verify(dummyHash, password).catch(() => false);
    return false;
  }
}
