import { ResourceNotFound } from "@/modules/management/shared/components/screen-states";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { PEOPLE_MESSAGES } from "@/modules/management/people/messages";

/** El inmueble no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y aca no se distingue. */
export default function ManagedPropertyNotFound() {
  return (
    <ResourceNotFound
      backHref={MANAGEMENT_ROUTES.properties}
      backLabel={PEOPLE_MESSAGES.owners.back}
    />
  );
}
