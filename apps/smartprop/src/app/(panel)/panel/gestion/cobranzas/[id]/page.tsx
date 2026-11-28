import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getSessionView } from "@/lib/auth/session";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import {
  CollectionsForbidden,
  isForbidden,
} from "@/modules/management/collections/components/collection-states";
import {
  PaymentDetail,
  paymentTitle,
} from "@/modules/management/collections/components/payment-detail";
import { COLLECTIONS_PATH, paymentPath } from "@/modules/management/collections/lib/paths";
import { COLLECTION_MESSAGES } from "@/modules/management/collections/messages";
import { loadPayment } from "@/modules/management/collections/server/loaders";
import {
  FeatureUnavailable,
  LoadError,
} from "@/modules/management/shared/components/screen-states";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Cobro",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

/**
 * G6 · Detalle de un cobro: recibo (con acceso al PDF y la marca «ANULADO» si se revirtio), imputacion, reparto a
 * propietarios (no para el agente) y reversa con motivo (dueño y admin). Un cobro de otra inmobiliaria responde 404.
 */
export default async function PaymentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const returnTo = paymentPath(id);
  const [session, panel, payment] = await Promise.all([
    getSessionView(),
    loadPanelSession(returnTo),
    loadPayment(id, returnTo),
  ]);
  const role = session?.profile.role ?? "agent";
  if (!payment.ok && payment.statusCode === 404) notFound();
  if (!payment.ok && payment.code === "FEATURE_NOT_AVAILABLE") return <FeatureUnavailable />;
  if (isForbidden(payment)) return <CollectionsForbidden role={role} />;
  if (!payment.ok) return <LoadError href={returnTo} />;

  const timeZone = resolveTimezone(sessionTimezone(panel));
  return (
    <section className="space-y-4" aria-labelledby="titulo-cobro">
      <div className="space-y-2">
        <p className="text-sm">
          <Link
            href={COLLECTIONS_PATH}
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
          >
            {COLLECTION_MESSAGES.detail.back}
          </Link>
        </p>
        <h1 id="titulo-cobro" className="text-2xl font-bold break-words md:text-3xl">
          {paymentTitle(payment.data)}
        </h1>
      </div>
      <PaymentDetail payment={payment.data} role={role} timeZone={timeZone} />
    </section>
  );
}
