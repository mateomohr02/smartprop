import { CheckIcon, ClockIcon } from "@/components/ui/icons";
import type {
  DeploymentStatus,
  EmailDomainStatus,
  HealthLevel,
  TenantStatus,
} from "@smartprop/shared";
import { Badge } from "@/components/ui/badge";
import {
  DEPLOYMENT_STATUS_LABELS,
  EMAIL_DOMAIN_LABELS,
  HEALTH_LABELS,
  HEALTH_TONES,
  TENANT_STATUS_LABELS,
  TENANT_STATUS_TONES,
} from "../messages";

/** Estados como etiquetas: el color nunca es el unico dato, siempre lleva el texto. */

export function TenantStatusBadge({ status }: { status: TenantStatus }) {
  return <Badge tone={TENANT_STATUS_TONES[status]}>{TENANT_STATUS_LABELS[status]}</Badge>;
}

export function HealthBadge({ level }: { level: HealthLevel }) {
  return <Badge tone={HEALTH_TONES[level]}>{HEALTH_LABELS[level]}</Badge>;
}

export function EmailDomainBadge({ status }: { status: EmailDomainStatus }) {
  return (
    <Badge tone={status === "verified" ? "ok" : "warn"}>
      {status === "verified" ? (
        <CheckIcon className="mr-1 size-3" />
      ) : (
        <ClockIcon className="mr-1 size-3" />
      )}
      {EMAIL_DOMAIN_LABELS[status]}
    </Badge>
  );
}

export function DeploymentBadge({ status }: { status: DeploymentStatus }) {
  const tone =
    status === "succeeded"
      ? "ok"
      : status === "failed"
        ? "err"
        : status === "rolled_back"
          ? "warn"
          : "muted";
  return <Badge tone={tone}>{DEPLOYMENT_STATUS_LABELS[status]}</Badge>;
}
