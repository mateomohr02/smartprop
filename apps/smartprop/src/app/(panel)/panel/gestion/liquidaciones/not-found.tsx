import { SETTLEMENTS_PATH } from "@/modules/management/settlements/lib/paths";
import { SETTLEMENT_MESSAGES } from "@/modules/management/settlements/messages";
import { ResourceNotFound } from "@/modules/management/shared/components/screen-states";

/** La liquidación no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y acá no se distingue. */
export default function SettlementNotFound() {
  return (
    <ResourceNotFound
      backHref={SETTLEMENTS_PATH}
      backLabel={SETTLEMENT_MESSAGES.detail.notFoundCta}
    />
  );
}
