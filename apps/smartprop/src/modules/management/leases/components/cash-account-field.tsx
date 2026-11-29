"use client";

import type { ManagementCurrency } from "@smartprop/shared";
import Link from "next/link";
import type { UseFormRegisterReturn } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { MESSAGES } from "../messages";
import type { CashAccountOption } from "../types/cash-account";

const t = MESSAGES.deposit;

/** Cajas que sirven para el deposito: de fondos de terceros, activas y en la moneda del contrato. */
export function usableCashAccounts(
  accounts: readonly CashAccountOption[] | null,
  currency: ManagementCurrency,
): CashAccountOption[] {
  return (accounts ?? []).filter(
    (account) =>
      account.custody === "third_party" && account.isActive && account.currency === currency,
  );
}

export interface CashAccountFieldProps {
  id: string;
  /** `null` si no se pudieron leer las cajas. */
  accounts: readonly CashAccountOption[] | null;
  currency: ManagementCurrency;
  registration: UseFormRegisterReturn;
  error?: string | undefined;
  label?: string;
}

/** Selector de la caja de terceros de un movimiento del deposito. Avisa si no hay cajas o no se pudieron leer. */
export function CashAccountField({
  id,
  accounts,
  currency,
  registration,
  error,
  label = t.account,
}: CashAccountFieldProps) {
  if (accounts === null) {
    return <Alert variant="warning">{t.accountsUnavailable}</Alert>;
  }
  const usable = usableCashAccounts(accounts, currency);
  if (usable.length === 0) {
    return (
      <Alert variant="warning">
        {t.noAccounts}{" "}
        <Link href={MANAGEMENT_ROUTES.cashBox} className="font-medium underline underline-offset-2">
          {t.createAccount}
        </Link>
      </Alert>
    );
  }
  return (
    <FormField id={id} label={label} hint={t.accountHint} error={error}>
      {(control) => (
        <Select {...control} {...registration}>
          <option value="">{t.chooseAccount}</option>
          {usable.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name}
            </option>
          ))}
        </Select>
      )}
    </FormField>
  );
}
