import type { ManagementStatsDto } from "@smartprop/shared";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { formatDateTime } from "@/modules/admin/lib/datetime";
import { Fact, Facts } from "@/modules/management/shared/components/facts";

const t = {
  title: "Gestión inmobiliaria",
  on: "Activa",
  off: "No activa",
  offText:
    "La gestión no está activada para esta inmobiliaria. Se activa en «Funcionalidades», más abajo.",
  pendingText:
    "La gestión está activa, pero todavía no hay conteos: se calculan una vez por día, y los primeros aparecen mañana.",
  unavailable: "No pudimos leer los conteos de gestión. Probá de nuevo en unos segundos.",
  people: "Personas cargadas",
  properties: "Inmuebles administrados",
  contracts: "Contratos activos",
  documents: "Documentos",
  ledger: "Movimientos del libro",
  lastActivity: "Último movimiento",
  noActivity: "Sin movimientos",
  refreshed: (when: string) => `Conteos calculados el ${when}.`,
  scope: "Solo conteos: el backoffice no ve nombres, documentos ni importes de la inmobiliaria.",
} as const;

const number = new Intl.NumberFormat("es-AR");

/**
 * B4 · Tarjeta «Gestion» del detalle de una inmobiliaria: si la feature esta activa y cuantos registros tiene (solo
 * conteos, D47.5 y SEC-19). Es de solo lectura; la feature se activa en el formulario de funcionalidades. `data` es
 * `null` si la lectura fallo: la tarjeta lo dice y el resto del detalle sigue.
 */
export function TenantManagementCard({
  data,
  timeZone,
}: {
  data: ManagementStatsDto | null;
  timeZone: string;
}) {
  const stats = data?.stats ?? null;
  return (
    <section aria-labelledby="tarjeta-gestion" className="space-y-3 card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="tarjeta-gestion" className="text-base font-semibold">
          {t.title}
        </h2>
        {data ? (
          <Badge tone={data.featureEnabled ? "ok" : "muted"}>
            {data.featureEnabled ? t.on : t.off}
          </Badge>
        ) : null}
      </div>
      {data === null ? (
        <Alert variant="warning">{t.unavailable}</Alert>
      ) : stats === null ? (
        <p className="text-sm text-muted-foreground">
          {data.featureEnabled ? t.pendingText : t.offText}
        </p>
      ) : (
        <>
          <Facts className="max-w-none">
            <Fact label={t.people}>{number.format(stats.peopleCount)}</Fact>
            <Fact label={t.properties}>{number.format(stats.managedPropertiesCount)}</Fact>
            <Fact label={t.contracts}>{number.format(stats.activeContractsCount)}</Fact>
            <Fact label={t.documents}>{number.format(stats.documentsCount)}</Fact>
            <Fact label={t.ledger}>{number.format(stats.ledgerTransactionsCount)}</Fact>
            <Fact label={t.lastActivity}>
              {stats.lastLedgerActivityAt
                ? formatDateTime(stats.lastLedgerActivityAt, timeZone)
                : t.noActivity}
            </Fact>
          </Facts>
          <p className="text-xs text-muted-foreground">
            {t.refreshed(formatDateTime(stats.refreshedAt, timeZone))} {t.scope}
          </p>
        </>
      )}
    </section>
  );
}
