#!/usr/bin/env node
/**
 * Genera el snapshot versionado de ubicaciones (D9 y su ampliacion del 2026-11-12).
 *
 * Consulta UNA VEZ las APIs publicas oficiales:
 *   - Georef AR (https://apis.datos.gob.ar/georef/api): provincias, departamentos y localidades de
 *     Entre Rios, Santa Fe, Cordoba y Misiones.
 *   - API de Localidades del IBGE (https://servicodados.ibge.gov.br/api/v1/localidades): estados (UF),
 *     microrregioes y municipios de Santa Catarina, Rio Grande do Sul y Parana.
 * Equivalencia con el modelo: estado (UF) -> provincia, microrregion -> departamento,
 * municipio -> localidad.
 *
 * Node puro (>= 22), sin dependencias. NO se usa en tests ni en CI: las pruebas leen el snapshot y los
 * fakes de `infra/fakes`. Solo escribe ubicaciones publicas (sin datos personales). Si una API no
 * responde o cambia de forma, el script falla SIN escribir el archivo: nunca completa con datos propios.
 *
 * Uso:
 *   node scripts/snapshots/build-geo-snapshot.mjs [--out <archivo>] [--countries AR,BR]
 *        [--georef-base <url>] [--ibge-base <url>]
 * (las URL base se pueden apuntar al servidor de fakes para probar el propio script).
 *
 * Para ampliar a otra provincia o estado: agregarlo a `TARGETS` y regenerar (ver
 * apps/api/src/db/seeds/README.md).
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SNAPSHOT_VERSION = 1;

/** Unidades del seed: id oficial de la fuente y nombre esperado (se verifica contra la respuesta). */
export const TARGETS = {
  AR: {
    name: "Argentina",
    source: "georef",
    provinces: [
      { externalId: "30", name: "Entre Ríos" },
      { externalId: "82", name: "Santa Fe" },
      { externalId: "14", name: "Córdoba" },
      { externalId: "54", name: "Misiones" },
    ],
  },
  BR: {
    name: "Brasil",
    source: "ibge",
    provinces: [
      { externalId: "42", name: "Santa Catarina" },
      { externalId: "43", name: "Rio Grande do Sul" },
      { externalId: "41", name: "Paraná" },
    ],
  },
};

const GEOREF_BASE = "https://apis.datos.gob.ar/georef/api";
const IBGE_BASE = "https://servicodados.ibge.gov.br/api/v1/localidades";
const GEOREF_MAX = 5000;
const ATTEMPTS = 4;
const TIMEOUT_MS = 30_000;

const clean = (text) => String(text).normalize("NFC").replace(/\s+/g, " ").trim();
const byExternalId = (a, b) =>
  a.externalId.length - b.externalId.length || a.externalId.localeCompare(b.externalId);

function fail(message) {
  throw new Error(message);
}

/** GET JSON con timeout y reintento acotado ante 5xx/429/red. */
async function getJson(url) {
  let last = "sin respuesta";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    let response;
    try {
      response = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      last = error instanceof Error ? String(error.cause?.code ?? error.name) : "error";
    }
    if (response) {
      if (response.ok) return await response.json();
      last = `HTTP ${response.status}`;
      // Un 4xx no se reintenta.
      if (response.status < 500 && response.status !== 429) fail(`${url}: ${last}`);
    }
    if (attempt < ATTEMPTS) await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1)));
  }
  throw new Error(`${url}: no disponible tras ${ATTEMPTS} intentos (${last})`);
}

async function georefAll(base, resource, params) {
  const rows = [];
  let inicio = 0;
  for (;;) {
    const url = new URL(`${base}/${resource}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set("max", String(GEOREF_MAX));
    url.searchParams.set("inicio", String(inicio));
    const body = await getJson(url);
    const page = body?.[resource];
    if (!Array.isArray(page) || typeof body.total !== "number") {
      fail(`Georef /${resource}: forma inesperada`);
    }
    rows.push(...page);
    inicio += page.length;
    if (page.length === 0 || inicio >= body.total) {
      if (rows.length !== body.total)
        fail(`Georef /${resource}: total ${body.total} != ${rows.length}`);
      return rows;
    }
  }
}

async function fetchGeorefProvince(base, target) {
  const [prov] = await georefAll(base, "provincias", {
    id: target.externalId,
    campos: "id,nombre",
  });
  if (!prov || prov.id !== target.externalId || clean(prov.nombre) !== target.name) {
    fail(`Georef: la provincia ${target.externalId} no es "${target.name}"`);
  }
  const deptRows = await georefAll(base, "departamentos", {
    provincia: target.externalId,
    campos: "id,nombre,provincia.id",
  });
  const locRows = await georefAll(base, "localidades", {
    provincia: target.externalId,
    campos: "id,nombre,categoria,departamento.id,provincia.id",
  });
  const departments = new Map();
  for (const d of deptRows) {
    if (typeof d.id !== "string" || typeof d.nombre !== "string")
      fail("Georef: departamento invalido");
    if (d.provincia?.id !== target.externalId)
      fail(`Georef: departamento ${d.id} fuera de la provincia`);
    departments.set(d.id, { externalId: d.id, name: clean(d.nombre), localities: [] });
  }
  const seen = new Set();
  for (const l of locRows) {
    if (typeof l.id !== "string" || typeof l.nombre !== "string")
      fail("Georef: localidad invalida");
    const dept = departments.get(l.departamento?.id);
    if (!dept) fail(`Georef: la localidad ${l.id} apunta a un departamento inexistente`);
    if (l.provincia?.id !== target.externalId)
      fail(`Georef: localidad ${l.id} fuera de la provincia`);
    if (seen.has(l.id)) fail(`Georef: localidad repetida ${l.id}`);
    seen.add(l.id);
    dept.localities.push({
      externalId: l.id,
      name: clean(l.nombre),
      ...(l.categoria ? { category: String(l.categoria) } : {}),
    });
  }
  return {
    externalId: target.externalId,
    name: target.name,
    departments: [...departments.values()]
      .map((d) => ({ ...d, localities: d.localities.sort(byExternalId) }))
      .sort(byExternalId),
  };
}

async function fetchIbgeState(base, target) {
  const state = await getJson(new URL(`${base}/estados/${target.externalId}`));
  if (!state || String(state.id) !== target.externalId || clean(state.nome) !== target.name) {
    fail(`IBGE: el estado ${target.externalId} no es "${target.name}"`);
  }
  const micros = await getJson(new URL(`${base}/estados/${target.externalId}/microrregioes`));
  const cities = await getJson(new URL(`${base}/estados/${target.externalId}/municipios`));
  if (!Array.isArray(micros) || !Array.isArray(cities)) fail("IBGE: forma inesperada");
  const departments = new Map();
  for (const m of micros) {
    if (typeof m.id !== "number" || typeof m.nome !== "string") fail("IBGE: microrregiao invalida");
    if (String(m.mesorregiao?.UF?.id) !== target.externalId)
      fail(`IBGE: microrregiao ${m.id} fuera del estado`);
    departments.set(String(m.id), {
      externalId: String(m.id),
      name: clean(m.nome),
      localities: [],
    });
  }
  const seen = new Set();
  for (const c of cities) {
    if (typeof c.id !== "number" || typeof c.nome !== "string") fail("IBGE: municipio invalido");
    if (!c.microrregiao) fail(`IBGE: el municipio ${c.id} no tiene microrregiao`);
    const dept = departments.get(String(c.microrregiao.id));
    if (!dept) fail(`IBGE: el municipio ${c.id} apunta a una microrregiao inexistente`);
    if (seen.has(c.id)) fail(`IBGE: municipio repetido ${c.id}`);
    seen.add(c.id);
    dept.localities.push({ externalId: String(c.id), name: clean(c.nome) });
  }
  return {
    externalId: target.externalId,
    name: target.name,
    departments: [...departments.values()]
      .map((d) => ({ ...d, localities: d.localities.sort(byExternalId) }))
      .sort(byExternalId),
  };
}

const countsOf = (countries) =>
  Object.fromEntries(
    countries.map((country) => {
      const departments = country.provinces.flatMap((p) => p.departments);
      return [
        country.code,
        {
          provinces: country.provinces.length,
          departments: departments.length,
          localities: departments.reduce((n, d) => n + d.localities.length, 0),
        },
      ];
    }),
  );

/** Hash estable del contenido (`countries`): lo recalcula la prueba del snapshot. */
export const hashCountries = (countries) =>
  createHash("sha256").update(JSON.stringify(countries)).digest("hex");

export async function buildSnapshot({ codes, georefBase, ibgeBase, now = new Date() }) {
  const countries = [];
  const sources = {};
  for (const code of codes) {
    const target = TARGETS[code] ?? fail(`pais desconocido: ${code}`);
    const base = target.source === "georef" ? georefBase : ibgeBase;
    const provinces = [];
    for (const province of target.provinces) {
      console.warn(`[${code}] ${province.name}...`);
      provinces.push(
        target.source === "georef"
          ? await fetchGeorefProvince(base, province)
          : await fetchIbgeState(base, province),
      );
    }
    countries.push({ code, name: target.name, source: target.source, provinces });
    sources[target.source] = { baseUrl: base, retrievedAt: now.toISOString() };
  }
  return {
    version: SNAPSHOT_VERSION,
    generatedAt: now.toISOString(),
    sources,
    counts: countsOf(countries),
    sha256: hashCountries(countries),
    countries,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 ? (args[i + 1] ?? fail(`falta el valor de ${name}`)) : fallback;
  };
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const out = resolve(
    flag("--out", resolve(root, "apps/api/src/db/seeds/data/geo-snapshot.v1.json")),
  );
  const codes = flag("--countries", "AR,BR").split(",");
  const snapshot = await buildSnapshot({
    codes,
    georefBase: flag("--georef-base", GEOREF_BASE).replace(/\/+$/, ""),
    ibgeBase: flag("--ibge-base", IBGE_BASE).replace(/\/+$/, ""),
  });
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  console.warn(`Snapshot escrito en ${out}`);
  console.warn(JSON.stringify(snapshot.counts));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(
      `Fallo la generacion del snapshot: ${error instanceof Error ? error.message : error}`,
    );
    process.exit(1);
  });
}
