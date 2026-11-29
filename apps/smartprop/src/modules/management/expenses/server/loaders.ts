import "server-only";
import {
  ExpenseDtoSchema,
  ExpenseListDtoSchema,
  type ExpenseDto,
  type ExpenseListDto,
} from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { load, type Loaded } from "@/modules/management/shared/server/load";

/** Lecturas de G9 (Server Components). Dueño y administrador: para un agente la API responde 403 y la pantalla lo explica. */

export function loadExpenses(
  queryString: string,
  returnTo: string,
): Promise<Loaded<ExpenseListDto>> {
  return load(() =>
    authedRequest(`/management/expenses${queryString}`, {
      schema: ExpenseListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadExpense(id: string, returnTo: string): Promise<Loaded<ExpenseDto>> {
  return load(() =>
    authedRequest(`/management/expenses/${id}`, {
      schema: ExpenseDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
