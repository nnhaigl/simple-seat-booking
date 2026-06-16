import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  Post,
} from "@nestjs/common";
import { z } from "zod";
import {
  ApiError,
  assertRateLimit,
  clientIp,
  requireUserFromAuthService,
} from "../../../../../../packages/backend-core/src";
import { SeatService } from "../services/seat.service";

const createReservationSchema = z.object({
  seatId: z.string().min(1),
});

function internalServiceSecret() {
  const secret = process.env.INTERNAL_SERVICE_SECRET;
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("INTERNAL_SERVICE_SECRET is required in production.");
  }
  return secret ?? "local-dev-internal-secret";
}

function assertInternalSecret(secret: string | undefined) {
  if (secret !== internalServiceSecret()) {
    throw new ApiError(
      401,
      "Invalid internal service secret.",
      "INVALID_INTERNAL_SECRET",
    );
  }
}

@Controller()
export class SeatController {
  constructor(@Inject(SeatService) private readonly seatService: SeatService) {}

  @Get("seats")
  async seats() {
    const seats = await this.seatService.listSeats();
    return { seats };
  }

  @Post("reservations")
  async createReservation(
    @Body() body: unknown,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    await assertRateLimit(`seat.create:${clientIp(headers)}`, 60, 60_000);
    const user = await requireUserFromAuthService(
      String(headers.cookie ?? ""),
      typeof headers.authorization === "string" ? headers.authorization : undefined,
    );
    const input = createReservationSchema.parse(body);
    const reservation = await this.seatService.createHold(user.id, input.seatId);
    return { reservation };
  }

  @Get("reservations/:id")
  async getReservation(
    @Param("id") id: string,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    const user = await requireUserFromAuthService(
      String(headers.cookie ?? ""),
      typeof headers.authorization === "string" ? headers.authorization : undefined,
    );
    const reservation = await this.seatService.getReservation(user.id, id);
    return { reservation };
  }

  @Post("reservations/:id/cancel")
  async cancelReservation(
    @Param("id") id: string,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    const user = await requireUserFromAuthService(
      String(headers.cookie ?? ""),
      typeof headers.authorization === "string" ? headers.authorization : undefined,
    );
    const reservation = await this.seatService.cancelReservation(user.id, id);
    return { reservation };
  }

  @Post("internal/users/:userId/logout-release")
  async releaseUserHolds(
    @Param("userId") userId: string,
    @Headers("x-internal-secret") secret: string | undefined,
  ) {
    assertInternalSecret(secret);
    return this.seatService.releaseUserHolds(userId);
  }
}
