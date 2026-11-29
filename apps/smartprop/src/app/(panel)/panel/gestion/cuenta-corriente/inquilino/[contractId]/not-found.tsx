import { ResourceNotFound } from "@/modules/management/shared/components/screen-states";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";

/** El contrato no existe o es de otra inmobiliaria: la API responde 404 en los dos casos. */
export default function LesseeStatementNotFound() {
  return <ResourceNotFound backHref={MANAGEMENT_ROUTES.contracts} backLabel="Volver a contratos" />;
}
