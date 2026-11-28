import { MESSAGES } from "@/modules/management/adjustments/messages";
import { ResourceNotFound } from "@/modules/management/shared/components/screen-states";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";

/** El ajuste no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y aca no se distingue. */
export default function AdjustmentNotFound() {
  return (
    <ResourceNotFound
      backHref={MANAGEMENT_ROUTES.adjustments}
      backLabel={MESSAGES.detail.notFoundCta}
    />
  );
}
