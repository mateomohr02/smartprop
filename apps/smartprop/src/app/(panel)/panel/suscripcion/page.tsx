import type { Metadata } from "next";

export const metadata: Metadata = { title: "Suscripción" };

/**
 * P8. Informativa por ahora. Con la inmobiliaria bloqueada (blocked, site_suspended o canceled) el shell
 * muestra la pantalla de pago en su lugar; un 403 `SUBSCRIPTION_BLOCKED` de la API pasa por
 * `/sesion/bloqueada` para que el shell lo sepa aunque la cookie de pantalla estuviera desactualizada.
 */
export default function SubscriptionPage() {
  return (
    <section className="max-w-3xl space-y-3">
      <h1 className="text-2xl font-semibold">Suscripción</h1>
      <p className="text-muted-foreground">Próximamente.</p>
    </section>
  );
}
