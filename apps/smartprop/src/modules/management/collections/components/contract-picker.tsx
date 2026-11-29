import type { LeaseContractSummaryDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { STATUS_LABELS, STATUS_TONES } from "@/modules/management/leases/messages";
import { newPaymentPath } from "../lib/paths";
import { COLLECTION_MESSAGES } from "../messages";

const t = COLLECTION_MESSAGES.picker;

/**
 * Primer paso del registro de un cobro: elegir el contrato. Son enlaces (sin JavaScript, el contrato viaja en la URL); un
 * contrato terminado con deuda tambien se puede cobrar (L17-25), un borrador no se ofrece.
 */
export function ContractPicker({ leases }: { leases: readonly LeaseContractSummaryDto[] }) {
  return (
    <nav aria-label={t.choose}>
      <ul className="grid gap-2 md:grid-cols-2">
        {leases.map((lease) => (
          <li key={lease.id}>
            <Link
              href={newPaymentPath(lease.id)}
              className="card flex min-h-11 flex-col gap-1 p-4 hover:bg-primary-soft"
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{`N.º ${lease.number}`}</span>
                <Badge tone={STATUS_TONES[lease.status]}>{STATUS_LABELS[lease.status]}</Badge>
              </span>
              <span className="text-sm break-words">{lease.property.address}</span>
              <span className="text-sm text-muted-foreground">{lease.lessee.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
