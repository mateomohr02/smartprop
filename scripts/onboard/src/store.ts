import type { OnboardingSteps, TenantSite } from "@smartprop/shared";

/**
 * Acceso a datos del script. SIEMPRE con el rol de migraciones (`MIGRATOR_DATABASE_URL`; decision del
 * orquestador de M9: sin endpoints de CI). La implementacion Postgres esta en `store.pg.ts`; la de memoria
 * (`store.memory.ts`) sirve a las pruebas unitarias de la maquina de pasos.
 */

export interface TenantRow {
  id: string;
  slug: string;
  status: string;
  timezone: string;
  domain: string | null;
  /** 0 = piloto, 1 = resto. */
  wave: number;
  vercelProjectId: string | null;
  revalidateSecretEnc: string | null;
  siteApiKeyEnc: string | null;
}

export interface NewTenantInput {
  slug: string;
  timezone: string;
  domain: string;
  wave: number;
}

export interface RunRow {
  id: string;
  tenantId: string;
  steps: OnboardingSteps;
  /** Cuantas veces se lanzo el script para este tenant (esta incluida). */
  runs: number;
}

export interface InviteOwnerInput {
  tenantId: string;
  /** Solo viaja hasta la fila de `Invitation` (ahi la API ya guarda el email normalizado); NO se guarda en `OnboardingRun`. */
  email: string;
  name: string;
  /** `onboardStepIdempotencyKey(tenantId, "invite_owner")`: clave del `OutboxJob`. */
  idempotencyKey: string;
  expiresAt: Date;
}

export interface OnboardingStore {
  /** Toma el candado de la corrida (un solo `onboard` por slug a la vez). `null` si otro proceso lo tiene. */
  withRunLock<T>(
    slug: string,
    work: () => Promise<T>,
  ): Promise<{ locked: false } | { locked: true; value: T }>;
  findTenant(slug: string): Promise<TenantRow | null>;
  /** Crea el `Tenant` en `provisioning` o devuelve el existente (por slug). */
  ensureTenant(input: NewTenantInput): Promise<{ tenant: TenantRow; created: boolean }>;
  findRun(tenantId: string): Promise<RunRow | null>;
  /** Crea la corrida o suma 1 a `runs`; devuelve el progreso guardado. */
  openRun(tenantId: string, now: Date): Promise<RunRow>;
  saveSteps(runId: string, steps: OnboardingSteps, now: Date, finished: boolean): Promise<void>;

  readSiteDraft(tenantId: string): Promise<unknown>;
  /** Guarda el borrador; no toca la version publicada. */
  writeSiteDraft(tenantId: string, config: TenantSite): Promise<void>;

  saveSecrets(
    tenantId: string,
    secrets: { revalidateSecretEnc?: string; siteApiKeyEnc?: string },
  ): Promise<void>;
  saveVercelProject(tenantId: string, projectId: string): Promise<void>;
  /** Crea (o reutiliza) la invitacion del dueño y encola su email. Idempotente. Devuelve el id de la invitacion o del usuario. */
  inviteOwner(input: InviteOwnerInput): Promise<{ resourceId: string; created: boolean }>;
  /** Informativo: `Tenant.emailDomainStatus` (lo gestiona el superadmin). */
  readEmailDomainStatus(tenantId: string): Promise<string | null>;
  close(): Promise<void>;
}
