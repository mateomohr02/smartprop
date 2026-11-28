import { COLLECTIONS_PATH } from "@/modules/management/collections/lib/paths";
import { COLLECTION_MESSAGES } from "@/modules/management/collections/messages";
import { ResourceNotFound } from "@/modules/management/shared/components/screen-states";

/** El cobro no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y aca no se distingue. */
export default function PaymentNotFound() {
  return (
    <ResourceNotFound
      backHref={COLLECTIONS_PATH}
      backLabel={COLLECTION_MESSAGES.detail.notFoundCta}
    />
  );
}
