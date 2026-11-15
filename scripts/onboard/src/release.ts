import {
  GitCommitSchema,
  RecordDeploymentSchema,
  UpdateDeploymentSchema,
  canPromoteRelease,
  checkDeploymentTransition,
  computeReleaseGate,
  releaseBranchForWave,
  releaseRollbackTargets,
  type DeploymentStatus,
  type ReleaseGate,
  type SmokeResult,
} from "@smartprop/shared";
import { UsageError } from "./errors.js";

/**
 * Registro de liberaciones (`Deployment`; D4 "Liberacion", L10, UC-16). Lo escribe ESTE script con el rol de
 * migraciones (decision del orquestador de M9: sin endpoints de CI). La liberacion de MVP-A es de DOS RAMAS:
 *  1. push a `main` -> sitios piloto (tanda 0);
 *  2. verificacion en los pilotos (smoke `release` + revision manual);
 *  3. `git push origin main:release` -> el resto (tanda 1);
 *  4. rollback: instant rollback de Vercel en los sitios que fallaron (los pilotos si fallaron los pilotos).
 * Este script NO hace el push ni el rollback: registra, valida las transiciones y dice cuando se puede promover.
 */

export interface DeploymentRow {
  id: string;
  tenantId: string;
  tenantSlug: string;
  version: string;
  wave: number;
  status: DeploymentStatus;
}

export interface ReleaseTenant {
  id: string;
  slug: string;
  wave: number;
}

export interface ReleaseStore {
  /** Tenants con produccion para liberar: `active` con proyecto de Vercel. */
  listReleasableTenants(): Promise<ReleaseTenant[]>;
  listDeployments(version: string): Promise<DeploymentRow[]>;
  /** Inserta `pending` si no existe para (tenant, version). `true` si lo creo. */
  insertDeployment(tenantId: string, version: string, wave: number, now: Date): Promise<boolean>;
  findDeployment(version: string, slug: string): Promise<DeploymentRow | null>;
  updateDeployment(
    id: string,
    patch: { status: DeploymentStatus; smoke: SmokeResult | null; rolledBackTo: string | null },
    now: Date,
    finished: boolean,
  ): Promise<void>;
  close(): Promise<void>;
}

const FINAL: readonly DeploymentStatus[] = ["succeeded", "failed", "rolled_back"];

export interface RecordResult {
  created: string[];
  existing: string[];
}

/** `release record --version <commit> [--wave 0|1]`: un `Deployment` `pending` por tenant (idempotente). */
export async function recordRelease(
  store: ReleaseStore,
  versionRaw: string,
  wave: number | null,
  now: Date,
): Promise<RecordResult> {
  const parsed = RecordDeploymentSchema.safeParse({ version: versionRaw });
  if (!parsed.success)
    throw new UsageError(
      "La version debe ser un commit (7 a 40 caracteres hexadecimales en minusculas)",
    );
  const tenants = (await store.listReleasableTenants()).filter(
    (t) => wave === null || t.wave === wave,
  );
  const out: RecordResult = { created: [], existing: [] };
  for (const tenant of tenants) {
    const created = await store.insertDeployment(tenant.id, parsed.data.version, tenant.wave, now);
    (created ? out.created : out.existing).push(tenant.slug);
  }
  return out;
}

/** `release update`: avanza un despliegue validando la arista y el smoke con los contratos compartidos. */
export async function updateRelease(
  store: ReleaseStore,
  input: {
    version: string;
    slug: string;
    status: string;
    smoke: unknown;
    rolledBackTo: string | null;
  },
  now: Date,
): Promise<{ from: DeploymentStatus; to: DeploymentStatus }> {
  const version = GitCommitSchema.safeParse(input.version);
  if (!version.success) throw new UsageError("La version no es un commit valido");
  const patch = UpdateDeploymentSchema.safeParse({
    status: input.status,
    smoke: input.smoke ?? null,
    rolledBackTo: input.rolledBackTo,
  });
  if (!patch.success) {
    throw new UsageError(patch.error.issues[0]?.message ?? "El avance del despliegue no es valido");
  }
  const row = await store.findDeployment(version.data, input.slug);
  if (!row)
    throw new UsageError(
      "No hay un despliegue registrado de esa version para ese tenant (use release record)",
    );
  const check = checkDeploymentTransition(row.status, patch.data.status);
  if (!check.ok) {
    throw new UsageError(`Transicion no permitida: ${row.status} -> ${patch.data.status}`);
  }
  await store.updateDeployment(
    row.id,
    { status: patch.data.status, smoke: patch.data.smoke, rolledBackTo: patch.data.rolledBackTo },
    now,
    FINAL.includes(patch.data.status),
  );
  return { from: row.status, to: patch.data.status };
}

export interface GateReport {
  gate: ReleaseGate;
  canPromote: boolean;
  /** Slugs a los que hay que hacerles instant rollback. */
  rollback: string[];
  /** Comando de promocion si corresponde. */
  promoteCommand: string | null;
}

/** `release gate --version <commit>`: estado de la liberacion (L10) y que hacer ahora. */
export async function releaseGate(store: ReleaseStore, versionRaw: string): Promise<GateReport> {
  const version = GitCommitSchema.safeParse(versionRaw);
  if (!version.success) throw new UsageError("La version no es un commit valido");
  const rows = await store.listDeployments(version.data);
  const gate = computeReleaseGate(rows);
  const bySlug = new Map(rows.map((r) => [r.tenantId, r.tenantSlug]));
  return {
    gate,
    canPromote: canPromoteRelease(rows),
    rollback: releaseRollbackTargets(rows)
      .map((id) => bySlug.get(id) ?? id)
      .sort(),
    promoteCommand: gate === "ready_to_promote" ? "git push origin main:release" : null,
  };
}

export function branchOfWave(wave: number): string {
  return releaseBranchForWave(wave);
}
