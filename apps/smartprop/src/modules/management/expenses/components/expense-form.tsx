"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CHARGED_TO,
  MANAGEMENT_CURRENCIES,
  canonicalExpenseRequest,
  type CashAccountDto,
  type ExpenseChargedTo,
  type ExpenseCreate,
  type ExpenseDto,
  type LeaseContractSummaryDto,
  type ManagedPropertyDto,
  type PersonSummaryDto,
} from "@smartprop/shared";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import {
  SearchCombobox,
  type ComboboxItem,
  type ComboboxSearch,
} from "@/components/ui/search-combobox";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { CallResult } from "@/lib/api/server/action-call";
import type { ReadCoverageAction } from "@/modules/management/cash/actions/cash.actions";
import { CASH_COVERAGE_PATH } from "@/modules/management/cash/lib/paths";
import { useAttemptKeys } from "@/modules/management/leases/lib/idempotency";
import { formatMoney } from "@/modules/management/shared/lib/money";
import type { CreateExpenseAction } from "../actions/expenses.actions";
import {
  accountsForExpense,
  createExpenseFormSchema,
  toExpenseBody,
  type ExpenseFormContext,
  type ExpenseFormField,
  type ExpenseFormValues,
} from "../lib/expense-form";
import { EXPENSES_PATH, expensePath } from "../lib/paths";
import {
  CATEGORY_LABELS,
  CHARGED_TO_HELP,
  CHARGED_TO_LABELS,
  EXPENSE_MESSAGES,
  failureText,
  isRetryable,
} from "../messages";

const t = EXPENSE_MESSAGES.form;
const FIELDS: readonly ExpenseFormField[] = [
  "chargedTo",
  "propertyId",
  "contractId",
  "supplierId",
  "category",
  "description",
  "amount",
  "currency",
  "incurredOn",
  "payNow",
  "cashAccountId",
  "paidOn",
];

/** A que campo del formulario va un error de dominio de la API. */
const CODE_FIELD: Record<string, ExpenseFormField> = {
  CURRENCY_MISMATCH: "currency",
  EXPENSE_CUSTODY_MISMATCH: "cashAccountId",
  INSUFFICIENT_THIRD_PARTY_FUNDS: "cashAccountId",
  ACCOUNT_INACTIVE: "cashAccountId",
  BACKDATE_NOT_ALLOWED: "incurredOn",
};

type LeaseState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; items: LeaseContractSummaryDto[] };

export interface ExpenseFormProps {
  /** `null` si no se pudieron leer las cajas: el gasto se puede registrar pero no pagar en el mismo paso. */
  accounts: readonly CashAccountDto[] | null;
  /** Hoy en la zona de la inmobiliaria (`AAAA-MM-DD`). */
  today: string;
  createAction: CreateExpenseAction;
  searchPropertiesAction: (query: string) => Promise<CallResult<ManagedPropertyDto[]>>;
  searchSuppliersAction: (query: string) => Promise<CallResult<PersonSummaryDto[]>>;
  listLeasesAction: (propertyId: string) => Promise<CallResult<LeaseContractSummaryDto[]>>;
  /**
   * Lee la cobertura de terceros al guardar un gasto sin pago en el acto: la respuesta del alta no dice si lo dejo en deficit
   * (O-66), asi que se consulta. Si falla o no se pasa, simplemente no se avisa.
   */
  readCoverageAction?: ReadCoverageAction;
}

/**
 * Alta de un gasto (G9, L19). El responsable decide que se pide: a cargo del propietario o del inquilino exige inmueble y
 * proveedor (y el contrato en el caso del inquilino, de donde salen los titulares y el reintegro); el de la inmobiliaria no
 * exige nada mas. Con «Pagarlo ahora» elige la caja: la custodia la fija el responsable (SEC-40). La `Idempotency-Key` se genera
 * una vez por intento: un doble clic o un reintento tras un corte no duplican el gasto. La API decide siempre.
 */
export function ExpenseForm({
  accounts,
  today,
  createAction,
  searchPropertiesAction,
  searchSuppliersAction,
  listLeasesAction,
  readCoverageAction,
}: ExpenseFormProps) {
  const keys = useAttemptKeys();
  const sending = useRef(false);
  const [pending, setPending] = useState<ExpenseCreate | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [banner, setBanner] = useState<{ text: string; retry: boolean } | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [done, setDone] = useState<ExpenseDto | null>(null);
  const [deficit, setDeficit] = useState<string | null>(null);
  const [property, setProperty] = useState<ComboboxItem | null>(null);
  const [supplier, setSupplier] = useState<ComboboxItem | null>(null);
  const [leaseResult, setLeaseResult] = useState<{ propertyId: string; state: LeaseState } | null>(
    null,
  );

  const context = useMemo<ExpenseFormContext>(() => ({ accounts, today }), [accounts, today]);
  const resolver = useMemo(() => zodResolver(createExpenseFormSchema(context)), [context]);
  const initial: ExpenseFormValues = {
    chargedTo: "owner",
    propertyId: "",
    contractId: "",
    supplierId: "",
    category: "maintenance",
    description: "",
    amount: "",
    currency: "ARS",
    incurredOn: today,
    payNow: false,
    cashAccountId: "",
    paidOn: today,
  };
  const form = useForm<ExpenseFormValues>({ resolver, mode: "onChange", defaultValues: initial });
  const { errors, isSubmitting } = form.formState;
  const watched = useWatch({ control: form.control });
  const chargedTo = (watched.chargedTo ?? "owner") as ExpenseChargedTo;
  const currency = watched.currency ?? "ARS";
  const propertyId = watched.propertyId ?? "";
  const contractId = watched.contractId ?? "";
  const payNow = watched.payNow ?? false;
  const cashAccountId = watched.cashAccountId ?? "";
  const agency = chargedTo === "agency";

  const options = accountsForExpense(accounts, chargedTo, currency);
  // Contratos del inmueble elegido: sin inmueble (o en un gasto de la inmobiliaria) no se buscan; sin respuesta todavia, cargando.
  const leases: LeaseState =
    agency || propertyId === ""
      ? { status: "idle" }
      : leaseResult?.propertyId === propertyId
        ? leaseResult.state
        : { status: "loading" };
  const selectedLease =
    leases.status === "ready" ? leases.items.find((lease) => lease.id === contractId) : undefined;

  // Contratos del inmueble elegido (para el reintegro del inquilino y los titulares).
  useEffect(() => {
    if (agency || propertyId === "") return;
    let stale = false;
    void listLeasesAction(propertyId).then((result) => {
      if (stale) return;
      setLeaseResult({
        propertyId,
        state: result.ok ? { status: "ready", items: result.data } : { status: "error" },
      });
    });
    return () => {
      stale = true;
    };
  }, [agency, propertyId, listLeasesAction]);

  // Si el responsable o la moneda cambian y la caja elegida ya no sirve, se limpia.
  useEffect(() => {
    if (cashAccountId && !options.some((account) => account.id === cashAccountId)) {
      form.setValue("cashAccountId", "", { shouldValidate: true });
    }
  }, [options, cashAccountId, form]);

  // La moneda de un gasto con contrato es la del contrato.
  useEffect(() => {
    if (selectedLease && selectedLease.currency !== currency) {
      form.setValue("currency", selectedLease.currency, { shouldValidate: true });
    }
  }, [selectedLease, currency, form]);

  async function searchProperties(query: string): Promise<ComboboxSearch> {
    const result = await searchPropertiesAction(query);
    if (!result.ok) return { ok: false, message: t.searchFailed };
    return {
      ok: true,
      items: result.data.map((item) => ({ id: item.propertyId, label: item.address })),
    };
  }

  async function searchSuppliers(query: string): Promise<ComboboxSearch> {
    const result = await searchSuppliersAction(query);
    if (!result.ok) return { ok: false, message: t.searchFailed };
    return {
      ok: true,
      items: result.data.map((person) => ({
        id: person.id,
        label: person.name,
        ...(person.documentNumberMasked ? { detail: person.documentNumberMasked } : {}),
      })),
    };
  }

  function onValid(values: ExpenseFormValues) {
    setBanner(null);
    const body = toExpenseBody(values);
    if (body === null) {
      setBanner({ text: failureText("validation", undefined, ""), retry: false });
      return;
    }
    setPending(body);
  }

  async function send() {
    if (pending === null || sending.current) return;
    sending.current = true;
    setIsSending(true);
    setBanner(null);
    setUnconfirmed(false);
    try {
      const key = keys.keyFor(canonicalExpenseRequest(pending));
      const result = await createAction(pending, key);
      if (result.ok) {
        keys.clear();
        setPending(null);
        setDone(result.data);
        void checkCoverage(result.data);
        return;
      }
      const retry = isRetryable(result.kind);
      if (!retry) keys.clear();
      setPending(null);
      const text = failureText(result.kind, result.code, result.message);
      let placed = false;
      for (const fieldError of result.fieldErrors) {
        const field = FIELDS.find((name) => name === fieldError.field);
        if (field) {
          form.setError(field, { message: fieldError.message });
          placed = true;
        }
      }
      const codeField = result.code ? CODE_FIELD[result.code] : undefined;
      if (codeField) {
        form.setError(codeField, { message: text });
        placed = true;
      }
      if (!placed || retry) setBanner({ text, retry });
    } catch {
      // La respuesta no llego (corte de red): el servidor pudo registrar el gasto. La confirmacion sigue abierta con el aviso y
      // se conserva la clave: reenviar es seguro (misma clave, mismo cuerpo, mismo gasto).
      setUnconfirmed(true);
    } finally {
      sending.current = false;
      setIsSending(false);
    }
  }

  /** Un gasto reconocido sin pago en el acto sube `2.4`: si la cobertura de su moneda quedo negativa, se avisa (O-66). */
  async function checkCoverage(expense: ExpenseDto) {
    setDeficit(null);
    if (!readCoverageAction || expense.status !== "registered") return;
    try {
      const coverage = await readCoverageAction();
      if (!coverage.ok) return;
      const entry = coverage.data.currencies.find((item) => item.currency === expense.currency);
      if (entry && !entry.covered) setDeficit(formatMoney(entry.deficit, entry.currency));
    } catch {
      // Sin la lectura no se puede afirmar nada: el gasto ya esta registrado y la alerta, si corresponde, esta en «Alertas».
    }
  }

  function another() {
    setDone(null);
    setDeficit(null);
    setBanner(null);
    setProperty(null);
    setSupplier(null);
    setLeaseResult(null);
    form.reset(initial);
  }

  if (done) {
    return (
      <section aria-labelledby="gasto-hecho" className="card space-y-3 p-4 md:p-5">
        <Alert variant="success">
          <h2 id="gasto-hecho" className="font-semibold">
            {done.status === "paid" ? EXPENSE_MESSAGES.done.paidTitle : EXPENSE_MESSAGES.done.title}
          </h2>
          <p>{EXPENSE_MESSAGES.done.text}</p>
        </Alert>
        {deficit !== null ? (
          <Alert variant="warning">
            <p className="font-semibold">{EXPENSE_MESSAGES.done.deficitTitle}</p>
            <p>{EXPENSE_MESSAGES.done.deficitText(deficit)}</p>
            <Link
              href={CASH_COVERAGE_PATH}
              className="inline-flex min-h-11 items-center font-medium underline underline-offset-2"
            >
              {EXPENSE_MESSAGES.done.deficitLink}
            </Link>
          </Alert>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Link href={expensePath(done.id)} className={cn(buttonVariants())}>
            {EXPENSE_MESSAGES.done.open}
          </Link>
          <Button type="button" variant="outline" onClick={another}>
            {EXPENSE_MESSAGES.done.another}
          </Button>
          <Link href={EXPENSES_PATH} className={cn(buttonVariants({ variant: "outline" }))}>
            {EXPENSE_MESSAGES.done.list}
          </Link>
        </div>
      </section>
    );
  }

  const paymentAccount = options.find((account) => account.id === cashAccountId);
  const contractLocked = selectedLease !== undefined;

  return (
    <>
      <form noValidate className="space-y-4" onSubmit={form.handleSubmit(onValid)}>
        <section aria-labelledby="gasto-datos" className="card space-y-4 p-4 md:p-5">
          <h2 id="gasto-datos" className="text-base font-semibold md:text-lg">
            {t.title}
          </h2>

          <FormField id="gasto-cargo" label={t.chargedTo} error={errors.chargedTo?.message}>
            {(control) => (
              <Select {...control} {...form.register("chargedTo")}>
                {EXPENSE_CHARGED_TO.map((value) => (
                  <option key={value} value={value}>
                    {CHARGED_TO_LABELS[value]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <p className="text-xs text-muted-foreground">{CHARGED_TO_HELP[chargedTo]}</p>

          <SearchCombobox
            id="gasto-inmueble"
            label={agency ? `${t.property} (opcional)` : t.property}
            hint={t.propertyHint}
            placeholder={t.propertyPlaceholder}
            noResultsText={t.propertyNoResults}
            error={errors.propertyId?.message}
            value={property}
            search={searchProperties}
            onSelect={(item) => {
              setProperty(item);
              form.setValue("propertyId", item?.id ?? "", {
                shouldDirty: true,
                shouldValidate: form.formState.isSubmitted,
              });
              form.setValue("contractId", "", { shouldDirty: true });
            }}
          />

          {!agency && propertyId !== "" ? (
            <>
              {leases.status === "loading" ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {t.contractLoading}
                </p>
              ) : null}
              {leases.status === "error" ? (
                <Alert variant="warning">{t.contractsUnavailable}</Alert>
              ) : null}
              {leases.status === "ready" && leases.items.length === 0 ? (
                <Alert variant={chargedTo === "lessee" ? "warning" : "info"}>{t.noContracts}</Alert>
              ) : null}
              {leases.status === "ready" && leases.items.length > 0 ? (
                <FormField
                  id="gasto-contrato"
                  label={t.contract}
                  hint={chargedTo === "lessee" ? t.contractHintLessee : t.contractHintOwner}
                  error={errors.contractId?.message}
                >
                  {(control) => (
                    <Select {...control} {...form.register("contractId")}>
                      <option value="">
                        {chargedTo === "lessee" ? t.chooseContract : t.contractNone}
                      </option>
                      {leases.items.map((lease) => (
                        <option key={lease.id} value={lease.id}>
                          {t.contractOption(lease.number, lease.lessee.name, lease.currency)}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
              ) : null}
            </>
          ) : null}

          <SearchCombobox
            id="gasto-proveedor"
            label={agency ? `${t.supplier} (opcional)` : t.supplier}
            hint={agency ? t.supplierHintOptional : t.supplierHintRequired}
            placeholder={t.supplierPlaceholder}
            noResultsText={t.supplierNoResults}
            error={errors.supplierId?.message}
            value={supplier}
            search={searchSuppliers}
            onSelect={(item) => {
              setSupplier(item);
              form.setValue("supplierId", item?.id ?? "", {
                shouldDirty: true,
                shouldValidate: form.formState.isSubmitted,
              });
            }}
          />

          <FormField id="gasto-categoria" label={t.category} error={errors.category?.message}>
            {(control) => (
              <Select {...control} {...form.register("category")}>
                {EXPENSE_CATEGORIES.map((value) => (
                  <option key={value} value={value}>
                    {CATEGORY_LABELS[value]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField
            id="gasto-descripcion"
            label={t.description}
            hint={t.descriptionHint}
            error={errors.description?.message}
          >
            {(control) => (
              <Input autoComplete="off" {...control} {...form.register("description")} />
            )}
          </FormField>
          <FormField
            id="gasto-monto"
            label={t.amount}
            hint={t.amountHint}
            error={errors.amount?.message}
          >
            {(control) => (
              <Input
                inputMode="decimal"
                autoComplete="off"
                {...control}
                {...form.register("amount")}
              />
            )}
          </FormField>
          <FormField
            id="gasto-moneda"
            label={t.currency}
            {...(contractLocked ? { hint: t.currencyFromContract } : {})}
            error={errors.currency?.message}
          >
            {(control) => (
              <Select {...control} disabled={contractLocked} {...form.register("currency")}>
                {MANAGEMENT_CURRENCIES.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField id="gasto-fecha" label={t.incurredOn} error={errors.incurredOn?.message}>
            {(control) => (
              <Input type="date" max={today} {...control} {...form.register("incurredOn")} />
            )}
          </FormField>
        </section>

        <section aria-labelledby="gasto-pago" className="card space-y-4 p-4 md:p-5">
          <h2 id="gasto-pago" className="text-base font-semibold md:text-lg">
            {t.paymentTitle}
          </h2>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-5 shrink-0 accent-[var(--primary)]"
              {...form.register("payNow")}
            />
            <span>
              {t.payNow}
              <span className="block text-xs text-muted-foreground">{t.payNowHint}</span>
            </span>
          </label>
          {payNow ? (
            accounts === null ? (
              <Alert variant="warning">{t.accountsUnavailable}</Alert>
            ) : options.length === 0 ? (
              <Alert variant="warning">{t.noAccounts}</Alert>
            ) : (
              <>
                <FormField
                  id="gasto-caja"
                  label={t.cashAccount}
                  hint={agency ? t.cashAccountHintOwn : t.cashAccountHintThird}
                  error={errors.cashAccountId?.message}
                >
                  {(control) => (
                    <Select {...control} {...form.register("cashAccountId")}>
                      <option value="">{t.chooseAccount}</option>
                      {options.map((account) => (
                        <option key={account.id} value={account.id}>
                          {`${account.name} · ${formatMoney(account.balance, account.currency)}`}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
                <FormField id="gasto-pagado" label={t.paidOn} error={errors.paidOn?.message}>
                  {(control) => (
                    <Input type="date" max={today} {...control} {...form.register("paidOn")} />
                  )}
                </FormField>
              </>
            )
          ) : null}
        </section>

        {banner ? (
          <Alert variant="error">
            {banner.text}
            {banner.retry ? ` ${t.retryNote}` : ""}
          </Alert>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          <Button type="submit" disabled={isSubmitting || isSending}>
            {isSending ? t.working : t.review}
          </Button>
        </div>
      </form>

      <ConfirmDialog
        open={pending !== null}
        title={t.confirmTitle}
        confirmLabel={isSending ? t.working : t.confirmSubmit}
        cancelLabel={t.cancel}
        pending={isSending}
        onConfirm={() => void send()}
        onCancel={() => {
          setPending(null);
          setUnconfirmed(false);
        }}
      >
        {pending ? (
          <div className="space-y-3">
            <p>
              {t.confirmText(
                formatMoney(pending.amount, pending.currency),
                CHARGED_TO_LABELS[pending.chargedTo].toLowerCase(),
              )}
            </p>
            {pending.payNow && paymentAccount ? <p>{t.confirmPaid(paymentAccount.name)}</p> : null}
            {unconfirmed ? <Alert variant="warning">{t.unconfirmed}</Alert> : null}
          </div>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
