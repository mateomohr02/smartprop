import "server-only";
import type { SetupPlanOption } from "../components/setup-charge-form";

/**
 * Planes que el superadmin puede elegir para el link de configuracion. HUECO DE CONTRATO: `POST .../setup-charge` pide el
 * `planId` (uuid de base de datos) pero ningun endpoint del backoffice lo devuelve: `PlanDto` no trae `id` y las rutas de
 * planes (`/billing/plans`) son del panel, no del superadmin. Hasta que la API exponga la lista (con `id`, `slug`, `name`
 * y los aranceles `setupListAmount`/`setupCallAmount`) la lista queda vacia y el formulario lo dice. Es el unico punto a
 * cambiar: no se inventa un endpoint ni se adivinan ids.
 */
export function loadSetupPlanOptions(): Promise<SetupPlanOption[]> {
  return Promise.resolve([]);
}
