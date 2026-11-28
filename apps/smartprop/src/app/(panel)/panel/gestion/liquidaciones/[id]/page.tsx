import { settlementLabel } from "@smartprop/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getSessionView } from "@/lib/auth/session";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { loadCashAccounts } from "@/modules/management/cash/server/loaders";
import { SettlementWorkspace } from "@/modules/management/settlements/components/settlement-workspace";
import { SETTLEMENTS_PATH, settlementPath } from "@/modules/management/settlements/lib/paths";
import { SETTLEMENT_MESSAGES } from "@/modules/management/settlements/messages";
import { loadSettlement } from "@/modules/management/settlements/server/loaders";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { todayIn } from "@/modules/management/shared/lib/dates";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Liquidación",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

/**
 * G8 · Detalle de una liquidación: vista previa o líneas fijas, totales, advertencias y las acciones del estado. Una liquidación
 * de otra inmobiliaria responde 404. Las cajas se leen solo para pagar (liquidación emitida).
 */
export default async function SettlementDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const returnTo = settlementPath(id);
  const [session, panel, settlement] = await Promise.all([
    getSessionView(),
    loadPanelSession(returnTo),
    loadSettlement(id, returnTo),
  ]);
  const role = session?.profile.role ?? "agent";
  if (!settlement.ok && settlement.statusCode === 404) notFound();
  if (isFeatureOff(settlement)) return <FeatureUnavailable />;
  if (!settlement.ok && settlement.statusCode === 403) return <NoPermission />;
  if (!settlement.ok) return <LoadError href={returnTo} />;

  const accounts = settlement.data.status === "issued" ? await loadCashAccounts(returnTo) : null;
  const timeZone = resolveTimezone(sessionTimezone(panel));

  return (
    <section className="space-y-4" aria-labelledby="titulo-liquidacion">
      <div className="space-y-2">
        <p className="text-sm">
          <Link
            href={SETTLEMENTS_PATH}
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
          >
            {SETTLEMENT_MESSAGES.detail.back}
          </Link>
        </p>
        <h1 id="titulo-liquidacion" className="text-2xl font-bold break-words md:text-3xl">
          {`${settlementLabel(settlement.data.number)} · ${settlement.data.owner.name}`}
        </h1>
      </div>
      <SettlementWorkspace
        settlement={settlement.data}
        role={role}
        timeZone={timeZone}
        cashAccounts={accounts !== null && accounts.ok ? accounts.data : null}
        today={todayIn(timeZone)}
      />
    </section>
  );
}
