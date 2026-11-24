import type pg from "pg";
import { describe, expect, it } from "vitest";
import { DemoError } from "./config.js";
import { parsePayArgs, simulatorUrl } from "./pay.js";
import { DEMO_PILOT_TENANT, seedPilotTenant, userEmail, waiveDemoSetup } from "./seed-db.js";
import { newState } from "./state.js";

const parse = (words: string[], ...flags: string[]) =>
  parsePayArgs(["pay", ...words], new Set(flags));

describe("pnpm demo pay: argumentos", () => {
  it("sin subcomando es el pago de la suscripcion (aprobado por defecto)", () => {
    expect(parse(["sur"])).toEqual({ key: "sur", mode: "subscription", outcome: "approved" });
    expect(parse(["norte"], "--rejected")).toEqual({
      key: "norte",
      mode: "subscription",
      outcome: "rejected",
    });
  });

  it("setup y proration aceptan aprobado, --pending y --rejected", () => {
    expect(parse(["norte", "setup"])).toMatchObject({ mode: "setup", outcome: "approved" });
    expect(parse(["sur", "setup"], "--pending")).toMatchObject({
      mode: "setup",
      outcome: "pending",
    });
    expect(parse(["piloto", "proration"], "--rejected")).toMatchObject({
      key: "piloto",
      mode: "proration",
      outcome: "rejected",
    });
  });

  it("accredit y link no llevan resultado", () => {
    expect(parse(["sur", "accredit"])).toMatchObject({ mode: "accredit" });
    expect(parse(["sur", "link"])).toMatchObject({ mode: "link" });
    expect(() => parse(["sur", "accredit"], "--pending")).toThrow(DemoError);
    expect(() => parse(["sur", "link"], "--rejected")).toThrow(DemoError);
  });

  it("rechaza inmobiliarias y subcomandos desconocidos y banderas incompatibles", () => {
    expect(() => parsePayArgs(["pay"], new Set())).toThrow(/Uso: pnpm demo pay/);
    expect(() => parse(["otra"])).toThrow(DemoError);
    expect(() => parse(["sur", "refund"])).toThrow(/Uso: pnpm demo pay/);
    expect(() => parse(["sur", "setup"], "--pending", "--rejected")).toThrow(/no se combinan/);
  });
});

describe("pagina de pago simulada", () => {
  it("el init_point de Mercado Pago pasa al host del simulador con el mismo path y query", () => {
    expect(
      simulatorUrl(
        "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=mpdemo-prf_1",
        "http://127.0.0.1:7105",
      ),
    ).toBe("http://127.0.0.1:7105/checkout/v1/redirect?pref_id=mpdemo-prf_1");
    expect(
      simulatorUrl(
        "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=mpdemo-pre_2",
        "http://127.0.0.1:7105",
      ),
    ).toBe("http://127.0.0.1:7105/subscriptions/checkout?preapproval_id=mpdemo-pre_2");
  });
});

/** Un cliente de base de datos de mentira que anota cada consulta (y el rol activo al momento de hacerla). */
function recordingDb() {
  const calls: { sql: string; params: unknown[] | undefined; role: string }[] = [];
  let role = "";
  const client = {
    query(sql: string, params?: unknown[]) {
      const set =
        /set_config\('app\.role', '([^']*)'/.exec(sql) ??
        /SET LOCAL app\.role = '([^']*)'/.exec(sql);
      if (set) role = set[1] ?? "";
      calls.push({ sql, params, role });
      // `SET LOCAL` solo vale hasta el fin de la transaccion.
      if (/^(COMMIT|ROLLBACK)$/.test(sql)) role = "";
      return Promise.resolve({ rowCount: 2, rows: [] });
    },
  };
  return { client: client as unknown as pg.Client, calls };
}

describe("seed de la demo para D43", () => {
  it("el estado nuevo trae al piloto y el piloto es un tenant sin suscripcion", () => {
    const state = newState(7100);
    expect(state.tenants.pilot?.id).toBeTruthy();
    expect(DEMO_PILOT_TENANT.slug).toBe("demo-piloto");
    expect(userEmail(DEMO_PILOT_TENANT.slug, "owner")).toBe("dueno@demo-piloto.example.com");
  });

  it("bonifica la configuracion SOLO de los tenants con suscripcion, con el rol de backoffice y sin tocar al piloto", async () => {
    const state = newState(7100);
    const { client, calls } = recordingDb();
    expect(await waiveDemoSetup(client, state)).toBe(2);
    const insert = calls.find((c) => c.sql.includes('INSERT INTO "Charge"'));
    expect(insert?.role).toBe("superadmin");
    expect(insert?.sql).toContain("'waived'");
    expect(insert?.sql).toContain('NOT EXISTS (SELECT 1 FROM "Charge" c');
    const ids = (insert?.params?.[0] ?? []) as string[];
    expect(ids).toContain(state.tenants.norte.id);
    expect(ids).toContain(state.tenants.sur.id);
    expect(ids).not.toContain(state.tenants.pilot?.id);
    // El rol solo vale dentro de la transaccion (`SET LOCAL`): el INSERT queda entre BEGIN y COMMIT.
    const sqls = calls.map((c) => c.sql);
    expect(sqls[0]).toBe("BEGIN");
    expect(sqls.at(-1)).toBe("COMMIT");
    expect(sqls.some((q) => q.includes("set_config"))).toBe(false);
  });

  it("siembra al piloto sin crear una suscripcion", async () => {
    const state = newState(7100);
    const sql: string[] = [];
    const client = {
      query(text: string) {
        sql.push(text);
        return Promise.resolve({ rows: [{ id: "plan-1", priceAmount: 1 }], rowCount: 1 });
      },
    } as unknown as pg.Client;
    await seedPilotTenant(client, state);
    expect(sql.some((s) => s.includes('INSERT INTO "Tenant"'))).toBe(true);
    expect(sql.some((s) => s.includes('INSERT INTO "User"'))).toBe(true);
    expect(sql.some((s) => s.includes('INSERT INTO "Subscription"'))).toBe(false);
  });
});
