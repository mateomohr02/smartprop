import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ALLOWED_COMMANDS,
  STAGING_RAILWAY_PROJECT_ID,
  buildMarker,
  isStagingProxyHost,
  parseMarker,
  parseProxyArg,
  parseStagingDatabaseUrl,
  resolveCommand,
  withProxyTarget,
} from "../staging-guard.mjs";

const read = (name: string): string => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

describe("host del proxy: tiene que terminar en .proxy.rlwy.net", () => {
  it.each(["viaduct-1.proxy.rlwy.net", "a.proxy.rlwy.net", "UPPER.PROXY.RLWY.NET"])(
    "acepta %s",
    (host) => {
      expect(isStagingProxyHost(host)).toBe(true);
    },
  );

  it.each([
    "",
    "proxy.rlwy.net",
    ".proxy.rlwy.net",
    "evilproxy.rlwy.net",
    "x.proxy.rlwy.net.evil.com",
    "x.proxy.rlwy.net/",
    "x.proxy.rlwy.net@evil.com",
    "x y.proxy.rlwy.net",
    "x_y.proxy.rlwy.net",
    "localhost",
    "127.0.0.1",
    "db.example.com",
  ])("rechaza %j", (host) => {
    expect(isStagingProxyHost(host)).toBe(false);
  });

  it("el argumento host:puerto exige host del proxy y un puerto valido", () => {
    expect(parseProxyArg("viaduct-1.proxy.rlwy.net:12345")).toEqual({
      host: "viaduct-1.proxy.rlwy.net",
      port: "12345",
    });
    for (const bad of [
      "viaduct-1.proxy.rlwy.net",
      "viaduct-1.proxy.rlwy.net:0",
      "viaduct-1.proxy.rlwy.net:70000",
      "viaduct-1.proxy.rlwy.net:abc",
      "viaduct-1.proxy.rlwy.net:1:2",
      "db.example.com:5432",
      "proxy.example:1234",
      "localhost:5432",
      "10.0.0.5:5432",
      undefined,
    ]) {
      expect(parseProxyArg(bad)).toBeNull();
    }
  });
});

describe("comandos: lista cerrada", () => {
  it("acepta exactamente los cuatro comandos y los traduce a argumentos fijos de pnpm", () => {
    expect([...ALLOWED_COMMANDS].sort()).toEqual(
      ["api db:seed:geo", "staging-seed", "staging-set-password", "staging-status"].sort(),
    );
    expect(resolveCommand(["staging-seed"])).toEqual(["demo", "staging-seed"]);
    expect(resolveCommand(["staging-status"])).toEqual(["demo", "staging-status"]);
    expect(resolveCommand(["staging-set-password"])).toEqual(["demo", "staging-set-password"]);
    expect(resolveCommand(["api", "db:seed:geo"])).toEqual([
      "--filter",
      "@smartprop/api",
      "run",
      "db:seed:geo",
    ]);
  });

  it.each([
    [[]],
    [["status"]],
    [["totp", "--staging"]],
    [["staging-seed", "--foo"]],
    [["staging-seed", "&&", "calc"]],
    [["staging-seed;calc"]],
    [["demo", "staging-seed"]],
    [["api", "db:migrate"]],
    [["api", "db:seed:geo", "--allow-production"]],
    [["api", "db:seed:geo && calc"]],
    [["api"]],
    [["--filter", "x", "run", "y"]],
    [["STAGING-SEED"]],
  ])("rechaza %j", (args) => {
    expect(resolveCommand(args)).toBeNull();
  });

  it("devuelve una copia: modificarla no cambia la lista", () => {
    const first = resolveCommand(["staging-seed"]);
    first?.push("--otra-cosa");
    expect(resolveCommand(["staging-seed"])).toEqual(["demo", "staging-seed"]);
  });
});

describe("marcador y URL de destino", () => {
  it("el marcador es <proyecto>:<base> y se lee de vuelta", () => {
    const marker = buildMarker(STAGING_RAILWAY_PROJECT_ID, "railway");
    expect(parseMarker(marker)).toEqual({
      projectId: STAGING_RAILWAY_PROJECT_ID,
      database: "railway",
    });
    for (const bad of [
      undefined,
      "",
      "railway",
      "x:railway",
      `${marker}:extra`,
      `${STAGING_RAILWAY_PROJECT_ID}:a b`,
    ]) {
      expect(parseMarker(bad)).toBeNull();
    }
  });

  it("parseStagingDatabaseUrl exige postgres, host del proxy, puerto y base", () => {
    const ok = parseStagingDatabaseUrl("postgresql://migrator:clave@a.proxy.rlwy.net:1234/railway");
    expect(ok?.database).toBe("railway");
    for (const bad of [
      "postgresql://migrator:clave@a.example.com:1234/railway",
      "postgresql://migrator:clave@a.proxy.rlwy.net/railway",
      "postgresql://migrator:clave@a.proxy.rlwy.net:1234/",
      "postgresql://migrator:clave@a.proxy.rlwy.net:1234/rail%20way",
      "mysql://migrator:clave@a.proxy.rlwy.net:1234/railway",
      "no es una url",
    ]) {
      expect(parseStagingDatabaseUrl(bad)).toBeNull();
    }
  });

  it("withProxyTarget pone el host del proxy y conserva usuario y base", () => {
    const target = withProxyTarget(
      "postgresql://migrator:clave@postgres.railway.internal:5432/railway",
      { host: "a.proxy.rlwy.net", port: "4321" },
    );
    expect(target.database).toBe("railway");
    expect(new URL(target.url).hostname).toBe("a.proxy.rlwy.net");
    expect(new URL(target.url).port).toBe("4321");
    expect(new URL(target.url).username).toBe("migrator");
  });

  it("una query o un fragmento no pueden redirigir host ni puerto (pg los lee de la query)", () => {
    for (const bad of [
      "postgresql://migrator:clave@a.proxy.rlwy.net:1234/railway?host=evil.example.com",
      "postgresql://migrator:clave@a.proxy.rlwy.net:1234/railway?port=6543",
      "postgresql://migrator:clave@a.proxy.rlwy.net:1234/railway?sslmode=disable",
      "postgresql://migrator:clave@a.proxy.rlwy.net:1234/railway#x",
    ]) {
      expect(parseStagingDatabaseUrl(bad)).toBeNull();
    }
    const target = withProxyTarget(
      "postgresql://migrator:clave@postgres.railway.internal:5432/railway?host=evil.example.com#x",
      { host: "a.proxy.rlwy.net", port: "4321" },
    );
    const url = new URL(target.url);
    expect(url.search).toBe("");
    expect(url.hash).toBe("");
    expect(url.hostname).toBe("a.proxy.rlwy.net");
  });

  it("una URL invalida da un mensaje fijo que no incluye la entrada", () => {
    const secret = "sup3r-secreto";
    for (const raw of [`${secret} no es url`, `mysql://u:${secret}@h:1/x`]) {
      let message = "";
      try {
        withProxyTarget(raw, { host: "a.proxy.rlwy.net", port: "1" });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toBe("");
      expect(message).not.toContain(secret);
    }
  });

  it("withProxyTarget tambien se niega si el host del proxy no es del proxy", () => {
    expect(() =>
      withProxyTarget("postgresql://migrator:clave@h:5432/railway", {
        host: "db.example.com",
        port: "5432",
      }),
    ).toThrow(/TCP proxy/);
  });
});

describe("staging-run.mjs: sin atajos", () => {
  const runner = read("staging-run.mjs");

  it("toda validacion pasa por la guarda: no arma URLs ni comandos por su cuenta", () => {
    // Solo `new URL` para rutas de archivo (fileURLToPath): la URL de la base la parsea la guarda.
    expect(runner).not.toMatch(/new URL\(raw|new URL\(proxy/);
    expect(runner).toContain("parseProxyArg(");
    expect(runner).toContain("resolveCommand(");
    expect(runner).toContain("withProxyTarget(");
    expect(runner).toContain("STAGING_DB_MARKER");
  });

  it("no usa shell salvo el reintento de Windows para el atajo .cmd, y nunca con texto libre", () => {
    expect(runner).not.toMatch(/shell:\s*(shell|process)/);
    expect(runner).toContain("shell: false");
    expect(runner.match(/shell: true/g)).toHaveLength(1);
    // Los argumentos de `railway run ... pnpm` salen de la lista cerrada o de constantes del archivo.
    expect(runner).not.toMatch(/process\.argv[^;]*pnpm/);
    expect(runner).toContain('"pnpm", ...pnpmArgs');
  });
});
