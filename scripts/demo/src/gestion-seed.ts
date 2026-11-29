import { readFileSync } from "node:fs";
import { join } from "node:path";
import { toDayKey, addMonthsToLocalDay } from "@smartprop/shared";
import bcrypt from "bcryptjs";
import type pg from "pg";
import { DemoError, REPO_ROOT } from "./config.js";
import { encryptSecret } from "./crypto.js";
import { GestionApi, itemsOf } from "./gestion-api.js";
import { DEMO_DOCS, mainSheets, buildCsv } from "./gestion-data.js";
import { DEMO_TIMEZONE, insertTenantRows, waiveSetupFor, userEmail } from "./seed-db.js";
import { SUR_SITE, demoSiteConfig } from "./sitecfg.js";
import type { DemoState } from "./state.js";

/**
 * Siembra de la demo de gestion: PRIMERO la base (inmobiliaria con plan Pro, que incluye `management`, usuarios y superadmin) con
 * el rol de migraciones, como el resto de las demos; DESPUES todo el movimiento POR LA API real, con la sesion del dueno:
 * la planilla por el modulo de importacion, y cobros, gasto y liquidaciones por sus rutas (el libro lo escribe la API, nunca SQL).
 */
export const GESTION_TENANT = {
  slug: "los-alamos",
  name: "Inmobiliaria Los Álamos",
  domain: "los-alamos.demo.example.com",
  legalName: "Los Álamos Propiedades S.R.L.",
} as const;

export interface GestionCredentials {
  password: string;
  superadmin: { email: string; totpSecret: string };
}

export function loadGestionCredentials(): GestionCredentials {
  const file = join(REPO_ROOT, "scripts", "demo", "gestion", "credenciales.json");
  const raw = JSON.parse(readFileSync(file, "utf8")) as {
    password?: string;
    superadmin?: { email?: string; totpSecret?: string };
  };
  if (!raw.password || !raw.superadmin?.email || !raw.superadmin.totpSecret) {
    throw new DemoError("scripts/demo/gestion/credenciales.json esta incompleto");
  }
  return {
    password: raw.password,
    superadmin: { email: raw.superadmin.email, totpSecret: raw.superadmin.totpSecret },
  };
}

/** Inmobiliaria, usuarios (dueno, admin, vendedor), suscripcion Pro y superadmin con 2FA. Idempotente. */
export async function seedGestionBase(db: pg.Client, state: DemoState): Promise<void> {
  const tenant = state.tenants.gestion;
  if (!tenant) throw new DemoError("Falta el estado de la inmobiliaria de la demo de gestion");
  const passwordHash = await bcrypt.hash(state.password, 10);
  await insertTenantRows(db, {
    tenantId: tenant.id,
    slug: GESTION_TENANT.slug,
    domain: GESTION_TENANT.domain,
    legalName: GESTION_TENANT.legalName,
    // Sin sitio publico: la demo es del modulo de gestion (no hay revalidaciones que fallen).
    siteUrl: null,
    siteApiKey: tenant.siteApiKey,
    revalidateSecret: tenant.revalidateSecret,
    cipherKey: state.secrets.encryption,
    users: (["owner", "admin", "agent"] as const).map((role) => ({
      role,
      email: userEmail(GESTION_TENANT.slug, role),
      passwordHash,
    })),
    // `pro` es el primer plan que incluye `management` (PLAN_FEATURES); no se vende al lanzamiento, pero el seed de la demo lo usa.
    planSlug: "pro",
    withSubscription: true,
    providerSubscriptionId: null,
    periodDays: 25,
    siteConfig: demoSiteConfig({ ...SUR_SITE, brand: GESTION_TENANT.name }),
  });
  await waiveSetupFor(db, [tenant.id]);
  const sa = await db.query<{ id: string }>(
    `INSERT INTO "User" ("tenantId","role","email","emailNorm","name","passwordHash","totpSecretEnc")
     VALUES (NULL,'superadmin',$1,$1,'Superadmin Demo',$2,'pendiente')
     ON CONFLICT ("emailNorm") DO NOTHING RETURNING "id"`,
    [state.superadmin.email, passwordHash],
  );
  if (sa.rows[0]) {
    await db.query(`UPDATE "User" SET "totpSecretEnc" = $1 WHERE "id" = $2`, [
      encryptSecret(
        state.secrets.encryption,
        state.superadmin.totpSecret,
        sa.rows[0].id.toLowerCase(),
      ),
      sa.rows[0].id,
    ]);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Movimiento por la API
// ---------------------------------------------------------------------------------------------------------------

const M = "/api/v1/management";
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface PersonRow {
  id: string;
  name: string;
}
interface ContractRow {
  id: string;
  number: number;
  lessee: { name: string };
}
interface CashRow {
  id: string;
  name: string;
  currency: string;
  balance: number;
}
interface DebtDto {
  capitalPending: number;
  lateFeeDue: number;
  totalDue: number;
}
interface ImportJob {
  id: string;
  status: string;
  rowsError: number;
  failureCode?: string | null;
}

interface ImportPreview {
  job: ImportJob;
  errorSample: { sheet: string; rowNo: number; errors: { field: string; code: string }[] }[];
}

export interface MovementContext {
  state: DemoState;
  apiUrl: string;
  log: (line: string) => void;
  /** Corre un cron del worker una vez (installments, adjustments, alerts, stats). */
  runJob: (job: "installments" | "adjustments" | "alerts" | "stats") => Promise<string>;
  superadmin: GestionCredentials["superadmin"];
  /**
   * El worker ya corrio sus crons diarios al arrancar (con la base vacia) y los marco como hechos hoy. Antes de correrlos a mano con
   * los datos ya cargados se borra SOLO esa marca del dia (`alertsLastRunOn`, `adjustmentsLastRunOn` y `refreshedAt` de las
   * estadisticas): el resultado lo siguen escribiendo los jobs, no la demo.
   */
  resetDailyJobs: () => Promise<void>;
}

export const todayLocal = (): string => toDayKey(new Date(), DEMO_TIMEZONE);

/** Sube una planilla CSV al modulo de importacion y devuelve la vista previa. */
async function uploadCsv(api: GestionApi, csv: string, fileName: string): Promise<ImportPreview> {
  const form = new FormData();
  form.append("file", new Blob([csv], { type: "text/csv" }), fileName);
  return api.ok<ImportPreview>("POST", `${M}/imports`, 201, { form });
}

async function waitImport(api: GestionApi, id: string): Promise<ImportJob> {
  const deadline = Date.now() + 120_000;
  for (;;) {
    const job = await api.ok<ImportJob>("GET", `${M}/imports/${id}`, 200);
    if (["completed", "failed", "cancelled"].includes(job.status)) return job;
    if (Date.now() > deadline)
      throw new DemoError(`la importacion sigue en ${job.status} (¿el worker esta corriendo?)`);
    await sleep(1500);
  }
}

/** Importa la planilla principal por el modulo real: personas, inmuebles con copropietarios, contratos, saldos, depositos y cajas. */
export async function seedImport(ctx: MovementContext, owner: GestionApi): Promise<void> {
  const today = todayLocal();
  await owner.ok("PUT", `${M}/settings`, 200, {
    // Anticipacion de 45 dias para que el ajuste del mes que viene ya este propuesto aunque hoy sea el dia 1.
    data: { adjustmentLeadDays: 45 },
  });
  const { rows } = mainSheets(today);
  const csv = buildCsv(rows);
  ctx.log("      Importando la planilla principal (7 hojas) por el modulo de importacion...");
  const preview = await uploadCsv(owner, csv, "planilla-demo-gestion.csv");
  if (preview.job.rowsError > 0) {
    // Solo hoja, fila, campo y codigo (la API nunca devuelve el valor de la celda).
    const detail = preview.errorSample
      .map(
        (r) =>
          `${r.sheet}#${String(r.rowNo)} ${r.errors.map((e) => `${e.field}:${e.code}`).join(",")}`,
      )
      .join("; ");
    throw new DemoError(
      `La planilla de la demo tiene ${String(preview.job.rowsError)} filas con error (${detail}): la plantilla cambio y hay que actualizar scripts/demo/src/gestion-data.ts`,
    );
  }
  await owner.ok("POST", `${M}/imports/${preview.job.id}/confirm`, 202, { data: {} });
  const done = await waitImport(owner, preview.job.id);
  if (done.status !== "completed") {
    throw new DemoError(
      `La importacion termino en ${done.status} ${done.failureCode ?? ""}`.trim(),
    );
  }
}

/** Valores de indice de los ultimos meses: los carga el superadmin por el backoffice (L16). */
async function loadIndexes(ctx: MovementContext): Promise<void> {
  const today = todayLocal();
  const root = await new GestionApi(ctx.apiUrl).loginSuperadmin(
    ctx.superadmin.email,
    ctx.state.password,
    ctx.superadmin.totpSecret,
  );
  // IPC mensual (dia 1), nivel base 8,0 con ~2,6 % mensual; un valor por mes hasta el actual. Valores de EJEMPLO, no oficiales.
  let level = 8_000_000n;
  for (let offset = -9; offset <= 0; offset += 1) {
    const day = addMonthsToLocalDay(`${today.slice(0, 7)}-01`, offset);
    await root.ok("PUT", `/api/v1/admin/indexes/ipc/${day}`, 200, {
      data: { valueE6: Number(level) },
    });
    level = (level * 1026n) / 1000n;
  }
}

async function personId(owner: GestionApi, name: string): Promise<string> {
  const list = itemsOf<PersonRow>(
    await owner.ok("GET", `${M}/people?q=${encodeURIComponent(name)}`, 200),
  );
  const found = list.find((p) => p.name === name);
  if (!found) throw new DemoError(`No se encontro a ${name} en las personas importadas`);
  return found.id;
}

/**
 * Movimiento del mes con los servicios reales: cuotas emitidas por el cron, cobros (totales y uno parcial) con su recibo, un gasto
 * pagado, una liquidacion pagada y otra emitida con su email, un borrador, el ajuste por indice propuesto y las alertas.
 */
export async function seedMovement(ctx: MovementContext, owner: GestionApi): Promise<void> {
  const today = todayLocal();
  const { log } = ctx;

  log("      Cuotas del mes (cron installments-generate)...");
  log(`        ${await ctx.runJob("installments")}`);

  log("      Cobros con recibo...");
  const contracts = itemsOf<ContractRow>(await owner.ok("GET", `${M}/contracts`, 200));
  const cashAccounts = itemsOf<CashRow>(await owner.ok("GET", `${M}/cash-accounts`, 200));
  const cash = (name: string): CashRow => {
    const found = cashAccounts.find((c) => c.name.startsWith(name));
    if (!found) throw new DemoError(`No se encontro la caja ${name}`);
    return found;
  };
  const contractOf = (lessee: string): ContractRow => {
    const found = contracts.find((c) => c.lessee.name === lessee);
    if (!found) throw new DemoError(`No se encontro el contrato de ${lessee}`);
    return found;
  };
  const debtOf = (id: string): Promise<DebtDto> =>
    owner.ok<DebtDto>("GET", `${M}/contracts/${id}/debt`, 200);
  const pay = async (
    lessee: string,
    cashName: string,
    method: "cash" | "bank_transfer",
    portion: number,
    reference?: string,
  ): Promise<void> => {
    const contract = contractOf(lessee);
    const debt = await debtOf(contract.id);
    const amount =
      portion === 1 ? debt.totalDue : Math.round((debt.capitalPending * portion) / 100) * 100;
    if (amount <= 0) throw new DemoError(`El contrato de ${lessee} no tiene deuda para cobrar`);
    await owner.ok("POST", `${M}/payments`, 201, {
      idempotent: true,
      data: {
        contractId: contract.id,
        cashAccountId: cash(cashName).id,
        amount,
        receivedOn: today,
        method,
        ...(reference ? { reference } : {}),
      },
    });
  };
  await pay("Carolina Mansilla", "Banco Nación", "bank_transfer", 1, "TRF-884213");
  await pay("Daniela Quiroga", "Banco Nación", "bank_transfer", 1, "TRF-884377");
  await pay("Tomás Arévalo", "Banco Galicia", "bank_transfer", 1, "TRF-USD-2291");
  // Cobro PARCIAL en efectivo (60 % del capital): la cuota queda «parcial» y vence.
  await pay("Federico Lagos", "Caja efectivo", "cash", 0.6);

  log("      Gasto (arreglo a cargo del propietario, pagado desde el banco de terceros)...");
  const properties = itemsOf<{ propertyId: string; address?: string }>(
    await owner.ok("GET", `${M}/properties/managed`, 200),
  );
  const prop1 = properties.find((p) => (p.address ?? "").includes("Colón 1250"));
  const ricardo = await personId(owner, "Ricardo Salvatierra");
  const plomero = await personId(owner, "Plomería Rivarola");
  if (!prop1) throw new DemoError("No se encontro el inmueble de Av. Colón 1250");
  await owner.ok("POST", `${M}/expenses`, 201, {
    idempotent: true,
    data: {
      chargedTo: "owner",
      propertyId: prop1.propertyId,
      supplierId: plomero,
      category: "repair",
      description: "Arreglo de la pérdida en el baño y cambio de flexibles",
      amount: 6_450_000,
      currency: "ARS",
      incurredOn: today,
      payNow: { cashAccountId: cash("Banco Nación").id, paidOn: today },
    },
  });
  // Un gasto de la inmobiliaria, solo reconocido (queda pendiente de pago).
  const cerrajeria = await personId(owner, "Cerrajería Centro S.R.L.");
  await owner.ok("POST", `${M}/expenses`, 201, {
    idempotent: true,
    data: {
      chargedTo: "agency",
      supplierId: cerrajeria,
      category: "other",
      description: "Copias de llaves y cambio de cerradura de la oficina",
      amount: 1_850_000,
      currency: "ARS",
      incurredOn: today,
    },
  });

  log("      Liquidaciones: una pagada, una emitida (con email) y un borrador...");
  const beatriz = await personId(owner, "Beatriz Oviedo");
  const hugo = await personId(owner, "Hugo Paz");
  const settle = async (ownerPersonId: string, currency: "ARS" | "USD"): Promise<{ id: string }> =>
    owner.ok<{ id: string }>("POST", `${M}/settlements`, [200, 201], {
      data: { ownerPersonId, currency, cutoffDate: today },
    });
  const paid = await settle(ricardo, "ARS");
  await owner.ok("POST", `${M}/settlements/${paid.id}/issue`, 200, { data: {} });
  await owner.ok("POST", `${M}/settlements/${paid.id}/pay`, 200, {
    idempotent: true,
    data: { cashAccountId: cash("Banco Nación").id, paidOn: today, reference: "TRF-885010" },
  });
  const issued = await settle(beatriz, "ARS");
  await owner.ok("POST", `${M}/settlements/${issued.id}/issue`, 200, { data: {} });
  // Hugo y Elena (copropietarios 50/50): el borrador de Hugo queda para emitirlo en vivo.
  await settle(hugo, "ARS");

  log("      Indices y ajustes de alquiler (cron adjustments-prepare)...");
  await loadIndexes(ctx);
  await ctx.resetDailyJobs();
  log(`        ${await ctx.runJob("adjustments")}`);
  log("      Alertas de mora y estadisticas del backoffice (crons)...");
  log(`        ${await ctx.runJob("alerts")}`);
  log(`        ${await ctx.runJob("stats")}`);
  void DEMO_DOCS;
}
