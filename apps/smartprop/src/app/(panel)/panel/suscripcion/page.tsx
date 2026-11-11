import type { Metadata } from "next";
import { BlockedSubscription } from "@/modules/shell/components/blocked-subscription";

export const metadata: Metadata = { title: "Suscripción" };

/**
 * P8. Informativa por ahora. Un 403 `SUBSCRIPTION_BLOCKED` de la API redirige aca con `?estado=bloqueado`
 * (el estado de la cookie de pantalla puede estar desactualizado).
 */
export default async function SubscriptionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { estado } = await searchParams;
  if (estado === "bloqueado") return <BlockedSubscription />;
  return (
    <section className="max-w-3xl space-y-3">
      <h1 className="text-2xl font-semibold">Suscripción</h1>
      <p className="text-muted-foreground">Próximamente.</p>
    </section>
  );
}
