import type { UserRole } from "@smartprop/shared";
import Link from "next/link";
import { lesseeStatementPath } from "../../shared/routes";
import { MESSAGES } from "../messages";

export interface LeaseStatementLinkProps {
  leaseId: string;
  status: string;
  role: UserRole;
}

/**
 * Acceso a la cuenta corriente del inquilino. Es de dueño y administrador (D48 O-53): al agente la API le responde 403,
 * asi que no se le ofrece. Ocultarlo es cortesia; el control real lo hace la API.
 */
export function LeaseStatementLink({ leaseId, status, role }: LeaseStatementLinkProps) {
  if (role === "agent" || status === "draft") return null;
  return (
    <p className="text-sm">
      <Link
        href={lesseeStatementPath(leaseId)}
        className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
      >
        {MESSAGES.detail.statementLink}
      </Link>
    </p>
  );
}
