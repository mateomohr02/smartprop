import { EXPENSES_PATH } from "@/modules/management/expenses/lib/paths";
import { EXPENSE_MESSAGES } from "@/modules/management/expenses/messages";
import { ResourceNotFound } from "@/modules/management/shared/components/screen-states";

/** El gasto no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y aca no se distingue. */
export default function ExpenseNotFound() {
  return (
    <ResourceNotFound backHref={EXPENSES_PATH} backLabel={EXPENSE_MESSAGES.detail.notFoundCta} />
  );
}
