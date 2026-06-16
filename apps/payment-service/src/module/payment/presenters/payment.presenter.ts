import { Inject, Injectable } from "@nestjs/common";
import {
  PaymentSigner,
  type SignablePayment,
} from "../../../../../../packages/backend-core/src";
import type { PaymentView } from "../../../../../../packages/shared/src";

type PresentablePayment = SignablePayment & {
  status: string;
};

@Injectable()
export class PaymentPresenter {
  constructor(@Inject(PaymentSigner) private readonly signer: PaymentSigner) {}

  serialize(payment: PresentablePayment): PaymentView {
    return {
      id: payment.id,
      status: payment.status,
      providerRef: payment.providerRef,
      reservationId: payment.reservationId,
      checksums: this.signer.checksums(payment),
    };
  }
}
