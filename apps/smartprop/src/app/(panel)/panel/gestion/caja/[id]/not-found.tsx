import { CASH_MESSAGES } from "@/modules/management/cash/messages";
import { ResourceNotFound } from "@/modules/management/shared/components/screen-states";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";

/** La caja no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y aca no se distingue. */
export default function CashAccountNotFound() {
  return (
    <ResourceNotFound
      backHref={MANAGEMENT_ROUTES.cashBox}
      backLabel={CASH_MESSAGES.movements.back}
    />
  );
}
