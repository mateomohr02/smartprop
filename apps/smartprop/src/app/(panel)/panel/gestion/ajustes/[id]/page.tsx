import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AdjustmentActions } from "@/modules/management/adjustments/components/adjustment-actions";
import { AdjustmentPreview } from "@/modules/management/adjustments/components/adjustment-preview";
import { MESSAGES } from "@/modules/management/adjustments/messages";
import { loadAdjustment } from "@/modules/management/adjustments/server/loaders";
import { leasePath } from "@/modules/management/leases/lib/paths";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import {
  MANAGEMENT_ROUTES,
  adjustmentPath,
  leaseInstallmentsPath,
} from "@/modules/management/shared/routes";

export const metadata: Metadata = {
  title: "Ajuste de alquiler",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

/**
 * G7 · detalle de un ajuste con su vista previa (niveles del indice, factor, monto anterior y nuevo) y las acciones:
 * aplicar con confirmacion, monto manual, omitir y revertir. Un ajuste de otra inmobiliaria responde 404.
 */
export default async function AdjustmentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const t = MESSAGES.detail;
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const returnTo = adjustmentPath(id);
  const adjustment = await loadAdjustment(id, returnTo);

  if (!adjustment.ok) {
    if (adjustment.statusCode === 404) notFound();
    if (adjustment.code === "FEATURE_NOT_AVAILABLE") return <FeatureUnavailable />;
    if (adjustment.statusCode === 403) return <NoPermission />;
    return <LoadError href={returnTo} />;
  }

  const data = adjustment.data;
  return (
    <section className="space-y-4" aria-labelledby="titulo-ajuste">
      <p className="text-sm">
        <Link
          href={MANAGEMENT_ROUTES.adjustments}
          className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
        >
          {t.back}
        </Link>
      </p>
      <AdjustmentPreview adjustment={data} />
      <AdjustmentActions adjustment={data} />
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <Link
          href={leasePath(data.contractId)}
          className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
        >
          {t.contract}
        </Link>
        <Link
          href={leaseInstallmentsPath(data.contractId)}
          className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
        >
          {t.installments}
        </Link>
      </p>
    </section>
  );
}
