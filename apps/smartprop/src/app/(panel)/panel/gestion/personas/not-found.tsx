import { ResourceNotFound } from "@/modules/management/shared/components/screen-states";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { PEOPLE_MESSAGES } from "@/modules/management/people/messages";

/**
 * La persona no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y aca no se distingue (un
 * recurso ajeno nunca se confirma ni se niega).
 */
export default function PersonNotFound() {
  return (
    <ResourceNotFound backHref={MANAGEMENT_ROUTES.people} backLabel={PEOPLE_MESSAGES.detail.back} />
  );
}
