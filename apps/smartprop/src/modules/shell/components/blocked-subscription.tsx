import { Button } from "@/components/ui/button";

/**
 * Pantalla del panel bloqueado por falta de pago (P8, D11). Por ahora es informativa: el cobro con
 * Mercado Pago llega con el modulo de suscripciones.
 */
export function BlockedSubscription() {
  return (
    <section aria-labelledby="blocked-title" className="max-w-xl space-y-4">
      <h1 id="blocked-title" className="text-2xl font-semibold">
        Tu suscripción está vencida
      </h1>
      <p>
        No registramos el pago de tu suscripción y el panel está bloqueado hasta que lo regularices.{" "}
        <strong>Tu sitio sigue online y las consultas te siguen llegando por email</strong> durante
        el período de gracia.
      </p>
      <p>
        <Button disabled aria-describedby="pay-hint">
          Pagar con Mercado Pago
        </Button>
      </p>
      <p id="pay-hint" className="text-sm text-muted-foreground">
        El pago en línea estará disponible pronto. Es la única acción del panel mientras esté
        bloqueado. ¿Dudas? Escribinos.
      </p>
    </section>
  );
}
