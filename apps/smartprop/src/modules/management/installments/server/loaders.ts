import "server-only";
import {
  InstallmentDetailDtoSchema,
  InstallmentListDtoSchema,
  type InstallmentDetailDto,
  type InstallmentListDto,
} from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { load, type Loaded } from "@/modules/management/shared/server/load";

/** Lecturas de las cuotas (Server Components). La API decide el tenant y el rol; el fallo vuelve como valor. */

export function loadInstallments(
  queryString: string,
  returnTo: string,
): Promise<Loaded<InstallmentListDto>> {
  return load(() =>
    authedRequest(`/management/installments${queryString}`, {
      schema: InstallmentListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadInstallment(
  id: string,
  returnTo: string,
): Promise<Loaded<InstallmentDetailDto>> {
  return load(() =>
    authedRequest(`/management/installments/${id}`, {
      schema: InstallmentDetailDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
