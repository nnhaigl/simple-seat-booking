import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthService } from "../../apps/auth-service/src/module/auth/services/auth.service";
import { PaymentService } from "../../apps/payment-service/src/module/payment/services/payment.service";
import { ApiError } from "../../packages/backend-core/src";
import {
  PaymentStatus,
  ReservationStatus,
  SeatStatus,
} from "../../packages/shared/src";

function paymentFixture(overrides: Record<string, unknown> = {}) {
  const reservation = {
    id: "reservation-1",
    userId: "user-1",
    seatId: "seat-1",
    status: ReservationStatus.HELD,
    holdExpiresAt: new Date(Date.now() + 60_000),
  };

  return {
    id: "payment-1",
    reservationId: reservation.id,
    providerRef: "mock-provider-ref",
    idempotencyKey: "idempotency-key",
    status: PaymentStatus.PENDING,
    reservation,
    ...overrides,
  };
}

type PaymentServiceTestOverrides = {
  repository?: Record<string, unknown>;
  expiry?: Record<string, unknown>;
  presenter?: Record<string, unknown>;
  signer?: Record<string, unknown>;
  publisher?: Record<string, unknown>;
  webhookSigner?: Record<string, unknown>;
};

function paymentView(status: string = PaymentStatus.PENDING) {
  return {
    id: "payment-1",
    status,
    providerRef: "mock-provider-ref",
    reservationId: "reservation-1",
    checksums: {
      complete: "complete-checksum",
      fail: "fail-checksum",
    },
  };
}

function createPaymentService(overrides: PaymentServiceTestOverrides = {}) {
  const tx = {};
  const repository = {
    transaction: vi.fn((work: (client: unknown) => Promise<unknown>) => work(tx)),
    findPaymentWithReservation: vi.fn(),
    findReservationWithActivePayment: vi.fn(),
    findLatestActivePayment: vi.fn(),
    createPendingPayment: vi.fn(),
    isUniqueConstraintError: vi.fn().mockReturnValue(false),
    markPaymentCompleted: vi.fn(),
    markPaymentFailed: vi.fn(),
    findPayment: vi.fn(),
    reserveHeldSeat: vi.fn(),
    confirmReservation: vi.fn(),
    cancelReservation: vi.fn(),
    releaseHeldSeat: vi.fn(),
    appendOutboxEvent: vi.fn(),
    markOutboxPublished: vi.fn(),
    ...overrides.repository,
  };
  const expiry = {
    expireStaleHolds: vi.fn(),
    expireReservation: vi.fn(),
    ...overrides.expiry,
  };
  const presenter = {
    serialize: vi.fn((payment: { status: string }) =>
      paymentView(payment.status),
    ),
    ...overrides.presenter,
  };
  const signer = {
    assertValid: vi.fn(),
    ...overrides.signer,
  };
  const publisher = {
    paymentCompleted: vi.fn(),
    paymentFailed: vi.fn(),
    ...overrides.publisher,
  };
  const webhookSigner = {
    assertValid: vi.fn(),
    ...overrides.webhookSigner,
  };

  return {
    service: new PaymentService(
      repository as never,
      expiry as never,
      presenter as never,
      signer as never,
      publisher as never,
      webhookSigner as never,
    ),
    repository,
    expiry,
    presenter,
    signer,
    publisher,
    tx,
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

describe("AuthService", () => {
  it("rejects login with a generic INVALID_LOGIN error when the user is missing", async () => {
    const repository = {
      findUserByEmail: vi.fn().mockResolvedValue(null),
      createSession: vi.fn(),
    };
    const passwordHasher = {
      verify: vi.fn(),
      verifyWithDummy: vi.fn().mockResolvedValue(false),
    };
    const sessionTokens = {};
    const holdReleaseClient = {};
    const service = new AuthService(
      repository as never,
      passwordHasher as never,
      sessionTokens as never,
      holdReleaseClient as never,
    );

    await expect(service.login(" Missing@Example.com ", "bad")).rejects.toMatchObject({
      status: 401,
      code: "INVALID_LOGIN",
    });

    expect(repository.findUserByEmail).toHaveBeenCalledWith("missing@example.com");
    expect(passwordHasher.verifyWithDummy).toHaveBeenCalledWith("bad");
    expect(repository.createSession).not.toHaveBeenCalled();
  });
});

describe("PaymentService", () => {
  it("rejects complete when the payment checksum is invalid", async () => {
    const payment = paymentFixture();
    const checksumError = new ApiError(
      401,
      "Payment checksum is invalid.",
      "INVALID_PAYMENT_CHECKSUM",
    );
    const { service, repository, signer } = createPaymentService({
      repository: {
        findPaymentWithReservation: vi.fn().mockResolvedValue(payment),
      },
      signer: {
        assertValid: vi.fn(() => {
          throw checksumError;
        }),
      },
    });

    await expect(
      service.complete("user-1", payment.id, "bad-checksum"),
    ).rejects.toMatchObject({
      status: 401,
      code: "INVALID_PAYMENT_CHECKSUM",
    });

    expect(signer.assertValid).toHaveBeenCalledWith(
      payment,
      "complete",
      "bad-checksum",
    );
    expect(repository.markPaymentCompleted).not.toHaveBeenCalled();
    expect(repository.reserveHeldSeat).not.toHaveBeenCalled();
  });

  it("expires the reservation instead of completing payment after the hold window", async () => {
    const payment = paymentFixture({
      reservation: {
        id: "reservation-1",
        userId: "user-1",
        seatId: "seat-1",
        status: ReservationStatus.HELD,
        holdExpiresAt: new Date(Date.now() - 1_000),
      },
    });
    const { service, repository, expiry, signer } = createPaymentService({
      repository: {
        findPaymentWithReservation: vi.fn().mockResolvedValue(payment),
      },
    });

    await expect(
      service.complete("user-1", payment.id, "valid-checksum"),
    ).rejects.toMatchObject({
      status: 409,
      code: "RESERVATION_EXPIRED",
    });

    expect(signer.assertValid).toHaveBeenCalledWith(
      payment,
      "complete",
      "valid-checksum",
    );
    expect(expiry.expireReservation).toHaveBeenCalledWith(expect.anything(), {
      id: "reservation-1",
      userId: "user-1",
      seatId: "seat-1",
      status: ReservationStatus.HELD,
      holdExpiresAt: payment.reservation.holdExpiresAt,
    });
    expect(repository.markPaymentCompleted).not.toHaveBeenCalled();
    expect(repository.reserveHeldSeat).not.toHaveBeenCalledWith(expect.anything(), {
      seatId: "seat-1",
      reservationId: "reservation-1",
      reservedStatus: SeatStatus.RESERVED,
      heldStatus: SeatStatus.HELD,
    });
  });

  it("rejects complete when the payment belongs to a different user", async () => {
    const payment = paymentFixture();
    const { service, repository } = createPaymentService({
      repository: {
        findPaymentWithReservation: vi.fn().mockResolvedValue(payment),
      },
    });

    await expect(
      service.complete("user-2", payment.id, "valid-checksum"),
    ).rejects.toMatchObject({
      status: 403,
      code: "FORBIDDEN",
    });

    expect(repository.markPaymentCompleted).not.toHaveBeenCalled();
    expect(repository.reserveHeldSeat).not.toHaveBeenCalled();
  });

  it("returns the existing payment without mutation when complete is called on an already completed payment", async () => {
    const payment = paymentFixture({ status: PaymentStatus.COMPLETED });
    const { service, repository } = createPaymentService({
      repository: {
        findPaymentWithReservation: vi.fn().mockResolvedValue(payment),
      },
    });

    const result = await service.complete("user-1", payment.id, "valid-checksum");

    expect(result.status).toBe(PaymentStatus.COMPLETED);
    expect(repository.markPaymentCompleted).not.toHaveBeenCalled();
    expect(repository.reserveHeldSeat).not.toHaveBeenCalled();
    expect(repository.confirmReservation).not.toHaveBeenCalled();
  });

  it("rejects complete when the wrong action checksum is supplied", async () => {
    const payment = paymentFixture();
    const actionMismatchError = new ApiError(
      401,
      "Payment checksum is invalid.",
      "INVALID_PAYMENT_CHECKSUM",
    );
    const { service, repository, signer } = createPaymentService({
      repository: {
        findPaymentWithReservation: vi.fn().mockResolvedValue(payment),
      },
      signer: {
        assertValid: vi.fn((_, action: string) => {
          if (action !== "fail") throw actionMismatchError;
        }),
      },
    });

    await expect(
      service.complete("user-1", payment.id, "fail-checksum"),
    ).rejects.toMatchObject({
      status: 401,
      code: "INVALID_PAYMENT_CHECKSUM",
    });

    expect(signer.assertValid).toHaveBeenCalledWith(payment, "complete", "fail-checksum");
    expect(repository.markPaymentCompleted).not.toHaveBeenCalled();
  });

  it("releases the held seat and cancels the reservation when payment fails", async () => {
    const payment = paymentFixture();
    const failedPayment = { ...payment, status: PaymentStatus.FAILED };
    const { service, repository } = createPaymentService({
      repository: {
        findPaymentWithReservation: vi.fn().mockResolvedValue(payment),
        markPaymentFailed: vi.fn().mockResolvedValue({ count: 1 }),
        findPayment: vi.fn().mockResolvedValue(failedPayment),
        appendOutboxEvent: vi.fn().mockResolvedValue({ id: "outbox-1" }),
      },
    });

    const result = await service.fail("user-1", payment.id, "valid-checksum");

    expect(result.status).toBe(PaymentStatus.FAILED);
    expect(repository.markPaymentFailed).toHaveBeenCalledWith(expect.anything(), payment.id);
    expect(repository.cancelReservation).toHaveBeenCalledWith(
      expect.anything(),
      payment.reservationId,
      expect.any(Date),
      ReservationStatus.CANCELLED,
    );
    expect(repository.releaseHeldSeat).toHaveBeenCalledWith(expect.anything(), {
      seatId: payment.reservation.seatId,
      reservationId: payment.reservationId,
      availableStatus: SeatStatus.AVAILABLE,
      heldStatus: SeatStatus.HELD,
    });
  });

  it("returns the existing failed payment without mutation when fail is called a second time", async () => {
    const payment = paymentFixture({ status: PaymentStatus.FAILED });
    const { service, repository } = createPaymentService({
      repository: {
        findPaymentWithReservation: vi.fn().mockResolvedValue(payment),
      },
    });

    const result = await service.fail("user-1", payment.id, "valid-checksum");

    expect(result.status).toBe(PaymentStatus.FAILED);
    expect(repository.markPaymentFailed).not.toHaveBeenCalled();
    expect(repository.cancelReservation).not.toHaveBeenCalled();
    expect(repository.releaseHeldSeat).not.toHaveBeenCalled();
  });

  it("reuses an existing pending payment when start is called a second time for the same reservation", async () => {
    const existingPayment = {
      id: "payment-existing",
      status: PaymentStatus.PENDING,
      reservationId: "reservation-1",
      providerRef: "mock-ref",
      idempotencyKey: "idem-key",
    };
    const reservation = {
      id: "reservation-1",
      userId: "user-1",
      seatId: "seat-1",
      status: ReservationStatus.HELD,
      holdExpiresAt: new Date(Date.now() + 60_000),
      payments: [existingPayment],
    };
    const { service, repository, presenter } = createPaymentService({
      repository: {
        findReservationWithActivePayment: vi.fn().mockResolvedValue(reservation),
      },
    });

    await service.start("user-1", reservation.id);

    expect(repository.createPendingPayment).not.toHaveBeenCalled();
    expect(presenter.serialize).toHaveBeenCalledWith(existingPayment);
  });
});
