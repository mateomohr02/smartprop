import { MANAGEMENT_CURRENCIES, isLocalDay, type ManagementCurrency } from "@smartprop/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StateCard } from "@/components/ui/state-card";
import { getSessionView } from "@/lib/auth/session";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { loadPeople } from "@/modules/management/people/server/loaders";
import { OwnerPending } from "@/modules/management/settlements/components/owner-pending";
import { SETTLEMENT_NEW_PATH, SETTLEMENTS_PATH } from "@/modules/management/settlements/lib/paths";
import { SETTLEMENT_MESSAGES } from "@/modules/management/settlements/messages";
import { loadOwnerPending } from "@/modules/management/settlements/server/loaders";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { todayIn } from "@/modules/management/shared/lib/dates";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Nueva liquidación",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
const Id = z.uuid();

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/**
 * G8 · Nueva liquidación: se elige propietario, moneda y fecha de corte (todo viaja en la URL, sin JavaScript), se ve lo
 * pendiente de liquidar y se crea el borrador. Solo dueño y administrador (la API responde 403 a un agente).
 */
export default async function NewSettlementPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = SETTLEMENT_MESSAGES.create;
  const search = await searchParams;
  const ownerParam = first(search.propietario);
  const ownerId = Id.safeParse(ownerParam).success ? ownerParam : "";
  const currencyParam = first(search.moneda);
  const currency: ManagementCurrency = (MANAGEMENT_CURRENCIES as readonly string[]).includes(
    currencyParam,
  )
    ? (currencyParam as ManagementCurrency)
    : "ARS";
  const cutoffParam = first(search.corte);
  const returnTo = SETTLEMENT_NEW_PATH;

  const [session, panel, owners] = await Promise.all([
    getSessionView(),
    loadPanelSession(returnTo),
    loadPeople("?role=owner&pageSize=100", returnTo),
  ]);
  const today = todayIn(resolveTimezone(sessionTimezone(panel)));
  const cutoffValid = cutoffParam === "" || isLocalDay(cutoffParam);
  const cutoff = cutoffParam !== "" && isLocalDay(cutoffParam) ? cutoffParam : today;

  const header = (
    <div className="space-y-2">
      <p className="text-sm">
        <Link
          href={SETTLEMENTS_PATH}
          className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
        >
          {t.back}
        </Link>
      </p>
      <h1 id="titulo-liquidacion-nueva" className="text-2xl font-bold md:text-3xl">
        {t.title}
      </h1>
      <p className="text-sm text-muted-foreground">{t.intro}</p>
    </div>
  );

  if (isFeatureOff(owners)) return <FeatureUnavailable />;
  // Las liquidaciones son de dueño y administrador: al agente se le explica de entrada, sin mostrarle el formulario. La API
  // sigue decidiendo (su 403 se atiende igual abajo); esto solo evita ofrecer una pantalla que no va a poder usar.
  if (session?.profile.role === "agent") return <NoPermission />;
  if (!owners.ok && owners.statusCode === 403) return <NoPermission />;

  const pending =
    ownerId !== "" && cutoffValid
      ? await loadOwnerPending(ownerId, currency, cutoff, returnTo)
      : null;

  return (
    <section className="space-y-4" aria-labelledby="titulo-liquidacion-nueva">
      {header}

      {!owners.ok ? (
        <Alert variant="error">{t.ownersUnavailable}</Alert>
      ) : owners.data.items.length === 0 ? (
        <StateCard icon={<NavIcon name="user" className="size-7" />} title={t.noOwners} />
      ) : (
        <form method="get" className="card space-y-4 p-4 md:p-5">
          <FormField id="liq-propietario" label={t.owner}>
            {(control) => (
              <Select {...control} name="propietario" defaultValue={ownerId} required>
                <option value="">{t.chooseOwner}</option>
                {owners.data.items.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="liq-moneda" label={t.currency}>
              {(control) => (
                <Select {...control} name="moneda" defaultValue={currency}>
                  {MANAGEMENT_CURRENCIES.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            <FormField
              id="liq-corte"
              label={t.cutoff}
              hint={t.cutoffHint}
              error={cutoffValid ? undefined : t.invalidFilter}
            >
              {(control) => <Input type="date" name="corte" defaultValue={cutoff} {...control} />}
            </FormField>
          </div>
          <Button type="submit" variant="outline">
            {t.show}
          </Button>
        </form>
      )}

      {pending === null ? null : pending.ok ? (
        <OwnerPending pending={pending.data} />
      ) : isFeatureOff(pending) ? (
        <FeatureUnavailable />
      ) : pending.statusCode === 403 ? (
        <NoPermission />
      ) : pending.statusCode === 404 ? (
        <Alert variant="error">{t.ownerNotFound}</Alert>
      ) : (
        <LoadError href={returnTo} />
      )}
    </section>
  );
}
