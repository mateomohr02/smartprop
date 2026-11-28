import { ResourceNotFound } from "@/modules/management/shared/components/screen-states";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";

/** La persona no existe o es de otra inmobiliaria: la API responde 404 en los dos casos. */
export default function OwnerStatementNotFound() {
  return <ResourceNotFound backHref={MANAGEMENT_ROUTES.people} backLabel="Volver a personas" />;
}
