import pg from "pg";
import { DemoError, portsFor, urlsFor } from "./config.js";
import { dbUrls, type DemoState } from "./state.js";

/**
 * `pnpm demo pay <norte|sur|piloto> [setup|proration|accredit|link] [--pending|--rejected]`: simula lo que haria el cliente
 * en la pagina de pago de Mercado Pago despues de "Contratar" o de abrir el link de configuracion. Habla con el "Mercado
 * Pago de la demo" (`mp-app.ts`), que cambia el pago y manda a la API el webhook FIRMADO; la API lo CONSULTA a ese servidor
 * antes de cambiar nada (un pago rechazado o pendiente solo se registra). Nada se cobra.
 */
export type PayTenantKey = "norte" | "sur" | "piloto";
export type PayMode = "subscription" | "setup" | "proration" | "accredit" | "link";
export type PayOutcome = "approved" | "rejected" | "pending";

export interface PayRequest {
  key: PayTenantKey;
  mode: PayMode;
  outcome: PayOutcome;
}

export const PAY_USAGE =
  "Uso: pnpm demo pay <norte|sur|piloto> [setup|proration|accredit|link] [--pending|--rejected]";

/** Interpreta los argumentos de `pnpm demo pay ...` (sin tocar nada). */
export function parsePayArgs(args: readonly string[], flags: ReadonlySet<string>): PayRequest {
  const key = args[1] === "norte" || args[1] === "sur" || args[1] === "piloto" ? args[1] : null;
  if (key === null) throw new DemoError(PAY_USAGE);
  const word = args[2];
  const known: readonly string[] = ["setup", "proration", "accredit", "link"];
  if (word !== undefined && !known.includes(word)) throw new DemoError(PAY_USAGE);
  const mode = (word ?? "subscription") as PayMode;
  if (flags.has("--pending") && flags.has("--rejected")) {
    throw new DemoError("--pending y --rejected no se combinan.");
  }
  const outcome: PayOutcome = flags.has("--rejected")
    ? "rejected"
    : flags.has("--pending")
      ? "pending"
      : "approved";
  if ((mode === "accredit" || mode === "link") && outcome !== "approved") {
    throw new DemoError(`'${mode}' no lleva --pending ni --rejected.`);
  }
  return { key, mode, outcome };
}

interface MpClient {
  get(path: string): Promise<unknown>;
  post(path: string, body: unknown): Promise<unknown>;
}

function mpClient(baseUrl: string): MpClient {
  const call = async (method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> => {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/__control/mercadopago${path}`, {
        method,
        ...(body === undefined
          ? {}
          : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });
    } catch {
      throw new DemoError(
        "No responde el Mercado Pago de la demo: pnpm demo (o pnpm demo status).",
      );
    }
    const text = await response.text();
    const parsed: unknown = text === "" ? {} : JSON.parse(text);
    if (!response.ok) {
      throw new DemoError(
        `Mercado Pago de la demo: HTTP ${String(response.status)} ${text.slice(0, 200)}`,
      );
    }
    return parsed;
  };
  return {
    get: (path) => call("GET", path),
    post: (path, body) => call("POST", path, body),
  };
}

interface Row {
  [key: string]: unknown;
}
interface Webhook {
  type: string;
  action: string;
  skipped: boolean;
  delivered: boolean;
  status: number | null;
  error: string | null;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** El rol de superadmin ve los cobros de todos (D20); aca solo se leen los del tenant pedido. */
async function asSuperadmin(db: pg.Client): Promise<void> {
  await db.query(`SELECT set_config('app.role', 'superadmin', false)`);
}

async function chargesOf(db: pg.Client, tenantId: string): Promise<Row[]> {
  return (
    await db.query<Row>(
      `SELECT "id", "kind", "status", "amount", "billingCycle", "providerPreferenceId", "checkoutUrl"
         FROM "Charge" WHERE "tenantId" = $1 ORDER BY "createdAt"`,
      [tenantId],
    )
  ).rows;
}

async function stateLines(db: pg.Client, tenantId: string): Promise<string[]> {
  const sub = await db.query<{ tenant: string; sub: string; plan: string; end: string }>(
    `SELECT t."status" AS tenant, s."status" AS sub, p."slug" AS plan, s."currentPeriodEnd"::text AS "end"
       FROM "Tenant" t LEFT JOIN "Subscription" s ON s."tenantId" = t."id" LEFT JOIN "Plan" p ON p."id" = s."planId"
      WHERE t."id" = $1`,
    [tenantId],
  );
  const a = sub.rows[0];
  const lines: string[] = [];
  if (a) {
    lines.push(
      a.sub
        ? `Ahora: inmobiliaria ${a.tenant}, suscripcion ${a.sub}, plan ${a.plan}, cubierta hasta ${a.end}`
        : `Ahora: inmobiliaria ${a.tenant}, sin suscripcion`,
    );
  }
  for (const c of await chargesOf(db, tenantId)) {
    lines.push(
      `  cobro ${String(c["kind"])} ${String(c["status"])} (${String(c["billingCycle"])}, ${String(c["amount"])} centavos)`,
    );
  }
  return lines;
}

/** Espera (hasta ~6 s) a que la API aplique el webhook: el resumen del tenant cambia. Sin cambio tambien termina. */
async function settled(
  db: pg.Client,
  tenantId: string,
  before: string[],
  tries = 12,
): Promise<string[]> {
  let now = await stateLines(db, tenantId);
  for (let i = 0; i < tries && now.join("\n") === before.join("\n"); i += 1) {
    await sleep(500);
    now = await stateLines(db, tenantId);
  }
  return now;
}

function describeWebhooks(webhooks: Webhook[]): string[] {
  return webhooks.map((w) =>
    w.skipped
      ? `webhook ${w.type} (${w.action}): omitido`
      : `webhook ${w.type} (${w.action}) -> API: ${w.status === null ? `sin entregar (${String(w.error)})` : `HTTP ${String(w.status)}`}`,
  );
}

const OUTCOME_LABEL: Record<PayOutcome, string> = {
  approved: "aprobado",
  rejected: "rechazado",
  pending: "pendiente (medio offline: queda en acreditacion)",
};

export async function simulatePayment(state: DemoState, request: PayRequest): Promise<string[]> {
  const tenant = request.key === "piloto" ? state.tenants.pilot : state.tenants[request.key];
  if (!tenant) throw new DemoError("Esa inmobiliaria no esta en esta demo (corra pnpm demo).");
  const u = urlsFor(state.portBase);
  const p = portsFor(state.portBase);
  const mp = mpClient(u.mp);
  const db = new pg.Client({ connectionString: dbUrls(state, p.postgres).migrator });
  await db.connect();
  try {
    await asSuperadmin(db);
    const before = await stateLines(db, tenant.id);

    if (request.mode === "link") return await linkLines(db, mp, u.mp, tenant.id);

    if (request.mode === "accredit") {
      const refs = [
        ...(await chargesOf(db, tenant.id)).map((c) => `chg:${String(c["id"])}`),
        ...(await subscriptionRef(db, tenant.id)),
      ];
      const pending = ((await mp.get("/payments?status=pending")) as { payments: Row[] }).payments
        .concat(((await mp.get("/payments?status=in_process")) as { payments: Row[] }).payments)
        .filter((payment) => refs.includes(String(payment["external_reference"])));
      const target = pending.at(-1);
      if (!target) {
        throw new DemoError(
          "No hay un pago pendiente de esa inmobiliaria (pnpm demo pay <key> setup --pending primero).",
        );
      }
      const done = (await mp.post(`/payments/${String(target["id"])}/accredit`, {})) as {
        webhooks: Webhook[];
      };
      return [
        `Pago ${String(target["id"])} acreditado (${String(target["external_reference"])})`,
        ...describeWebhooks(done.webhooks),
        ...(await settled(db, tenant.id, before)),
      ];
    }

    if (request.mode === "setup" || request.mode === "proration") {
      const charge = (await chargesOf(db, tenant.id))
        .filter((c) => c["kind"] === request.mode && c["status"] === "pending")
        .at(-1);
      if (!charge) {
        throw new DemoError(
          request.mode === "setup"
            ? "No hay un cobro de configuracion pendiente: el superadmin lo genera en el backoffice (Inmobiliarias > Configuracion)."
            : "No hay un prorrateo pendiente: primero un upgrade de plan en el panel (Suscripcion).",
        );
      }
      const paid = (await mp.post(`/preferences/${String(charge["providerPreferenceId"])}/pay`, {
        outcome: request.outcome,
      })) as { payment: Row; webhooks: Webhook[] };
      return [
        `Pago ${OUTCOME_LABEL[request.outcome]} del cobro de ${request.mode === "setup" ? "configuracion" : "prorrateo"} (${String(paid.payment["id"])}, ${String(paid.payment["transaction_amount"])} ARS)`,
        ...describeWebhooks(paid.webhooks),
        ...(await settled(db, tenant.id, before, request.outcome === "approved" ? 12 : 2)),
        ...(request.outcome === "pending"
          ? [`Para acreditarlo: pnpm demo pay ${request.key} accredit`]
          : []),
      ];
    }

    // Suscripcion: la preaprobacion pendiente que dejo "Contratar".
    const [ref] = await subscriptionRef(db, tenant.id);
    if (ref === undefined) throw new DemoError("La inmobiliaria no tiene suscripcion");
    const list = (await mp.get(
      `/preapprovals?status=pending&externalReference=${encodeURIComponent(ref)}`,
    )) as { preapprovals: Row[] };
    const pre = list.preapprovals.at(-1);
    if (!pre) {
      throw new DemoError(
        "No hay un checkout pendiente de esa inmobiliaria: primero 'Contratar' un plan en el panel (Suscripcion).",
      );
    }
    const paid = (await mp.post(`/preapprovals/${String(pre["id"])}/pay`, {
      outcome: request.outcome,
    })) as { payment: Row; webhooks: Webhook[] };
    return [
      `Pago ${OUTCOME_LABEL[request.outcome]} de ${String(paid.payment["transaction_amount"])} ARS (preaprobacion ${String(pre["id"])})`,
      ...describeWebhooks(paid.webhooks),
      ...(await settled(db, tenant.id, before, request.outcome === "approved" ? 12 : 2)),
      ...(request.outcome === "pending"
        ? [`Para acreditarlo: pnpm demo pay ${request.key} accredit`]
        : []),
    ];
  } finally {
    await db.end();
  }
}

async function subscriptionRef(db: pg.Client, tenantId: string): Promise<string[]> {
  const sub = await db.query<{ id: string }>(
    `SELECT "id" FROM "Subscription" WHERE "tenantId" = $1`,
    [tenantId],
  );
  return sub.rows[0] ? [`sub:${sub.rows[0].id}`] : [];
}

/**
 * Los links de pago pendientes de la inmobiliaria. El `init_point` que ve el panel es el de Mercado Pago (host real, el
 * cliente de la API no acepta otro); el navegador de la demo usa el MISMO path bajo el host del simulador.
 */
async function linkLines(
  db: pg.Client,
  mp: MpClient,
  mpUrl: string,
  tenantId: string,
): Promise<string[]> {
  const lines: string[] = [];
  for (const c of await chargesOf(db, tenantId)) {
    if (c["status"] !== "pending" || typeof c["checkoutUrl"] !== "string") continue;
    lines.push(`Cobro ${String(c["kind"])}: ${simulatorUrl(c["checkoutUrl"], mpUrl)}`);
  }
  const [ref] = await subscriptionRef(db, tenantId);
  if (ref !== undefined) {
    const pre = (
      (await mp.get(
        `/preapprovals?status=pending&externalReference=${encodeURIComponent(ref)}`,
      )) as {
        preapprovals: Row[];
      }
    ).preapprovals.at(-1);
    if (pre && typeof pre["init_point"] === "string") {
      lines.push(`Suscripcion: ${simulatorUrl(pre["init_point"], mpUrl)}`);
    }
  }
  return lines.length > 0 ? lines : ["No hay links de pago pendientes de esa inmobiliaria."];
}

/** Mismo path y query, host del simulador: la pagina de pago simulada de la demo. */
export function simulatorUrl(initPoint: string, mpUrl: string): string {
  const original = new URL(initPoint);
  return `${mpUrl}${original.pathname}${original.search}`;
}
