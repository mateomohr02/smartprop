import { randomUUID } from "node:crypto";
import {
  OnboardingStepsSchema,
  initialOnboardingSteps,
  type OnboardingSteps,
  type TenantSite,
} from "@smartprop/shared";
import { StepError } from "./errors.js";
import type {
  InviteOwnerInput,
  NewTenantInput,
  OnboardingStore,
  RunRow,
  TenantRow,
} from "./store.js";

/** Store en memoria para las pruebas unitarias de la maquina de pasos (sin Postgres). */
export class MemoryOnboardingStore implements OnboardingStore {
  tenants = new Map<string, TenantRow>();
  runs = new Map<string, RunRow>();
  sites = new Map<string, unknown>();
  invitations: { id: string; tenantId: string; emailNorm: string; name: string }[] = [];
  outbox = new Map<string, unknown>();
  /** Cuantas veces se guardo cada paso (para verificar que no se reescribe de mas). */
  saves: OnboardingSteps[] = [];
  /** Hace fallar `saveSteps` en el guardado numero N (simula la muerte del proceso a mitad). */
  crashOnSave: number | null = null;
  private held = new Set<string>();

  async withRunLock<T>(
    slug: string,
    work: () => Promise<T>,
  ): Promise<{ locked: false } | { locked: true; value: T }> {
    if (this.held.has(slug)) return { locked: false };
    this.held.add(slug);
    try {
      return { locked: true, value: await work() };
    } finally {
      this.held.delete(slug);
    }
  }

  findTenant(slug: string): Promise<TenantRow | null> {
    return Promise.resolve([...this.tenants.values()].find((t) => t.slug === slug) ?? null);
  }

  async ensureTenant(input: NewTenantInput): Promise<{ tenant: TenantRow; created: boolean }> {
    const existing = await this.findTenant(input.slug);
    if (existing) return { tenant: existing, created: false };
    const tenant: TenantRow = {
      id: randomUUID(),
      slug: input.slug,
      status: "provisioning",
      timezone: input.timezone,
      domain: input.domain,
      wave: input.wave,
      vercelProjectId: null,
      revalidateSecretEnc: null,
      siteApiKeyEnc: null,
    };
    this.tenants.set(tenant.id, tenant);
    return { tenant, created: true };
  }

  findRun(tenantId: string): Promise<RunRow | null> {
    return Promise.resolve([...this.runs.values()].find((r) => r.tenantId === tenantId) ?? null);
  }

  async openRun(tenantId: string, _now: Date): Promise<RunRow> {
    const found = await this.findRun(tenantId);
    if (found) {
      found.runs += 1;
      return structuredClone(found);
    }
    const run: RunRow = {
      id: randomUUID(),
      tenantId,
      steps: initialOnboardingSteps(),
      runs: 1,
    };
    this.runs.set(run.id, run);
    return structuredClone(run);
  }

  saveSteps(runId: string, steps: OnboardingSteps, _now: Date, _finished: boolean): Promise<void> {
    OnboardingStepsSchema.parse(steps);
    this.saves.push(structuredClone(steps));
    if (this.crashOnSave !== null && this.saves.length === this.crashOnSave) {
      return Promise.reject(new Error("proceso interrumpido (simulado)"));
    }
    const run = this.runs.get(runId);
    if (run) run.steps = structuredClone(steps);
    return Promise.resolve();
  }

  readSiteDraft(tenantId: string): Promise<unknown> {
    return Promise.resolve(this.sites.get(tenantId) ?? null);
  }

  writeSiteDraft(tenantId: string, config: TenantSite): Promise<void> {
    this.sites.set(tenantId, structuredClone(config));
    return Promise.resolve();
  }

  saveSecrets(
    tenantId: string,
    secrets: { revalidateSecretEnc?: string; siteApiKeyEnc?: string },
  ): Promise<void> {
    const tenant = this.tenants.get(tenantId)!;
    if (secrets.revalidateSecretEnc) tenant.revalidateSecretEnc = secrets.revalidateSecretEnc;
    if (secrets.siteApiKeyEnc) tenant.siteApiKeyEnc = secrets.siteApiKeyEnc;
    return Promise.resolve();
  }

  saveVercelProject(tenantId: string, projectId: string): Promise<void> {
    this.tenants.get(tenantId)!.vercelProjectId = projectId;
    return Promise.resolve();
  }

  inviteOwner(input: InviteOwnerInput): Promise<{ resourceId: string; created: boolean }> {
    const emailNorm = input.email.trim().toLowerCase();
    const pending = this.invitations.find((i) => i.tenantId === input.tenantId);
    if (pending) {
      if (pending.emailNorm !== emailNorm) {
        throw new StepError("OWNER_INVITATION_CONFLICT", "invitacion pendiente con otro email");
      }
      this.outbox.set(`${input.tenantId}:${input.idempotencyKey}`, { invitationId: pending.id });
      return Promise.resolve({ resourceId: pending.id, created: false });
    }
    const id = randomUUID();
    this.invitations.push({ id, tenantId: input.tenantId, emailNorm, name: input.name });
    this.outbox.set(`${input.tenantId}:${input.idempotencyKey}`, { invitationId: id });
    return Promise.resolve({ resourceId: id, created: true });
  }

  readEmailDomainStatus(_tenantId: string): Promise<string | null> {
    return Promise.resolve("unverified");
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}
