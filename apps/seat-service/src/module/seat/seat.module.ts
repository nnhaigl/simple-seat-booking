import { Module } from "@nestjs/common";
import { PaymentSigner } from "../../../../../packages/backend-core/src";
import { SeatController } from "./controllers/seat.controller";
import { KeyedMutex } from "./locks/keyed-mutex";
import { SeatLock } from "./locks/seat-lock";
import { SeatPresenter } from "./presenters/seat.presenter";
import { SeatRepository } from "./repositories/seat.repository";
import { HoldExpiryService } from "./services/hold-expiry.service";
import { SeatService } from "./services/seat.service";

@Module({
  controllers: [SeatController],
  providers: [
    SeatService,
    SeatRepository,
    HoldExpiryService,
    SeatPresenter,
    SeatLock,
    KeyedMutex,
    PaymentSigner,
  ],
})
export class SeatModule {}
