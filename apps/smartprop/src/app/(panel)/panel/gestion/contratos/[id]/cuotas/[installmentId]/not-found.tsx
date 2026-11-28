import { LEASES_PATH } from "@/modules/management/leases/lib/paths";
import { ResourceNotFound } from "@/modules/management/shared/components/screen-states";
import { MESSAGES } from "@/modules/management/installments/messages";

/**
 * La cuota no existe, es de otro contrato o de otra inmobiliaria: la API responde 404 en los casos de otra inmobiliaria y
 * aca no se distingue (un recurso ajeno nunca se confirma ni se niega).
 */
export default function InstallmentNotFound() {
  return <ResourceNotFound backHref={LEASES_PATH} backLabel={MESSAGES.detail.notFoundCta} />;
}
