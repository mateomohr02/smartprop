import { Router } from "express";
import { str } from "../http.js";

interface Centroide {
  lat: number;
  lon: number;
}
interface Provincia {
  id: string;
  nombre: string;
  centroide: Centroide;
}
interface Departamento {
  id: string;
  nombre: string;
  provincia: { id: string; nombre: string };
  centroide: Centroide;
}
interface Localidad {
  id: string;
  nombre: string;
  categoria: string;
  provincia: { id: string; nombre: string };
  departamento: { id: string; nombre: string };
  centroide: Centroide;
}

/** Tope real de `max` en la API Georef (pedir mas devuelve 400). */
export const GEOREF_MAX = 5000;

/**
 * Snapshot minimo con ids y nombres oficiales de las provincias de la zona de los pilotos. Los ids de
 * localidades son los reales (8 digitos para localidades censales, 10 para entidades BAHRA): incluye un
 * nombre repetido dentro de un departamento (Concordia: localidad y entidad), que Georef si devuelve.
 */
export const PROVINCIAS: Provincia[] = [
  { id: "06", nombre: "Buenos Aires", centroide: { lat: -36.67, lon: -60.56 } },
  { id: "14", nombre: "Córdoba", centroide: { lat: -32.14, lon: -63.8 } },
  { id: "30", nombre: "Entre Ríos", centroide: { lat: -32.06, lon: -59.2 } },
  { id: "54", nombre: "Misiones", centroide: { lat: -26.88, lon: -54.65 } },
  { id: "82", nombre: "Santa Fe", centroide: { lat: -30.71, lon: -60.95 } },
];

const prov = (id: string) => {
  const p = PROVINCIAS.find((x) => x.id === id);
  if (!p) throw new Error(`provincia ${id}`);
  return { id: p.id, nombre: p.nombre };
};

const centro = (lat: number, lon: number): Centroide => ({ lat, lon });

export const DEPARTAMENTOS: Departamento[] = [
  { id: "06063", nombre: "Azul", provincia: prov("06"), centroide: centro(-36.8, -59.9) },
  { id: "14014", nombre: "Capital", provincia: prov("14"), centroide: centro(-31.4, -64.2) },
  { id: "14091", nombre: "Punilla", provincia: prov("14"), centroide: centro(-31.1, -64.5) },
  { id: "30008", nombre: "Colón", provincia: prov("30"), centroide: centro(-32.2, -58.2) },
  { id: "30015", nombre: "Concordia", provincia: prov("30"), centroide: centro(-31.4, -58.0) },
  { id: "30056", nombre: "Gualeguaychú", provincia: prov("30"), centroide: centro(-33.0, -58.5) },
  { id: "30084", nombre: "Paraná", provincia: prov("30"), centroide: centro(-31.8, -60.3) },
  { id: "54028", nombre: "Capital", provincia: prov("54"), centroide: centro(-27.4, -55.9) },
  { id: "54042", nombre: "Eldorado", provincia: prov("54"), centroide: centro(-26.4, -54.7) },
  { id: "54091", nombre: "Oberá", provincia: prov("54"), centroide: centro(-27.5, -55.1) },
  { id: "82021", nombre: "Castellanos", provincia: prov("82"), centroide: centro(-31.3, -61.5) },
  { id: "82056", nombre: "Iriondo", provincia: prov("82"), centroide: centro(-32.8, -61.4) },
  { id: "82063", nombre: "La Capital", provincia: prov("82"), centroide: centro(-31.5, -60.9) },
  { id: "82084", nombre: "Rosario", provincia: prov("82"), centroide: centro(-33.0, -60.7) },
];

const dep = (id: string) => {
  const d = DEPARTAMENTOS.find((x) => x.id === id);
  if (!d) throw new Error(`departamento ${id}`);
  return { id: d.id, nombre: d.nombre };
};

const SIMPLE = "Localidad simple";
const COMPONENTE = "Componente de localidad compuesta";
const ENTIDAD = "Entidad";

function localidad(
  id: string,
  nombre: string,
  categoria: string,
  provinciaId: string,
  departamentoId: string,
  lat: number,
  lon: number,
): Localidad {
  return {
    id,
    nombre,
    categoria,
    provincia: prov(provinciaId),
    departamento: dep(departamentoId),
    centroide: centro(lat, lon),
  };
}

export const LOCALIDADES: Localidad[] = [
  localidad("30008020", "Colón", SIMPLE, "30", "30008", -32.22, -58.14),
  localidad("30015060", "Concordia", COMPONENTE, "30", "30015", -31.39, -58.02),
  localidad("3001506005", "Concordia", ENTIDAD, "30", "30015", -31.39, -58.03),
  localidad("30056070", "Gualeguaychú", SIMPLE, "30", "30056", -33.01, -58.52),
  localidad("30084070", "Crespo", SIMPLE, "30", "30084", -32.03, -60.31),
  localidad("30084160", "Paraná", COMPONENTE, "30", "30084", -31.73, -60.52),
  localidad("82021310", "Rafaela", SIMPLE, "82", "82021", -31.25, -61.49),
  localidad("82056030", "Cañada de Gómez", SIMPLE, "82", "82056", -32.82, -61.4),
  localidad("82063170", "Santa Fe", COMPONENTE, "82", "82063", -31.63, -60.7),
  localidad("82084270", "Rosario", COMPONENTE, "82", "82084", -32.95, -60.64),
  localidad("82084310", "Villa Gobernador Gálvez", SIMPLE, "82", "82084", -33.02, -60.63),
  localidad("14014010", "Córdoba", COMPONENTE, "14", "14014", -31.42, -64.18),
  localidad("1401401003", "Córdoba", ENTIDAD, "14", "14014", -31.41, -64.19),
  localidad("14091020", "Bialet Massé", COMPONENTE, "14", "14091", -31.3, -64.46),
  localidad("14091250", "Villa Carlos Paz", COMPONENTE, "14", "14091", -31.42, -64.5),
  localidad("54028030", "Posadas", COMPONENTE, "54", "54028", -27.37, -55.9),
  localidad("54042020", "Eldorado", SIMPLE, "54", "54042", -26.4, -54.63),
  localidad("54091080", "Oberá", SIMPLE, "54", "54091", -27.49, -55.12),
  localidad("06063010", "Azul", SIMPLE, "06", "06063", -36.78, -59.86),
];

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Proyecta `campos` (lista separada por comas; admite `a.b`), como la API real. */
function project(item: object, campos: string[] | undefined): Record<string, unknown> {
  if (!campos || campos.length === 0) return item as Record<string, unknown>;
  const source = item as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const path of campos) {
    const [head = "", tail] = path.split(".");
    const value = source[head];
    if (value === undefined) continue;
    if (tail === undefined) {
      out[head] = value;
    } else if (typeof value === "object" && value !== null) {
      const nested = (out[head] ?? {}) as Record<string, unknown>;
      nested[tail] = (value as Record<string, unknown>)[tail];
      out[head] = nested;
    }
  }
  return out;
}

const matchesProvince = (item: { provincia: { id: string; nombre: string } }, wanted?: string) =>
  !wanted || item.provincia.id === wanted || normalize(item.provincia.nombre) === normalize(wanted);

/**
 * Fake de la API Georef (formato de respuesta del servicio oficial, sobre un snapshot minimo).
 * Respeta `campos`, `max` (tope 5000, error 400 con la forma real), `inicio` y los filtros `provincia`,
 * `departamento` y `nombre`.
 */
export function georefRouter(): Router {
  const router = Router();

  const respond = (
    query: Record<string, unknown>,
    res: {
      status(code: number): { json(body: unknown): void };
      json(body: unknown): void;
    },
    key: string,
    matches: object[],
    defaultMax: number,
  ): void => {
    const maxText = str(query["max"]);
    const max = maxText === undefined ? defaultMax : Number(maxText);
    if (!Number.isInteger(max) || max < 1 || max > GEOREF_MAX) {
      res.status(400).json({
        errores: [
          {
            codigo_interno: 1001,
            mensaje: `El número debe ser menor o igual que ${GEOREF_MAX}.`,
            nombre_parametro: "max",
            ubicacion: "querystring",
          },
        ],
      });
      return;
    }
    const inicio = Number(str(query["inicio"]) ?? 0);
    const camposText = str(query["campos"]);
    const campos = camposText ? camposText.split(",") : undefined;
    const items = matches.slice(inicio, inicio + max).map((item) => project(item, campos));
    res.json({
      cantidad: items.length,
      inicio,
      parametros: { ...(campos ? { campos } : {}), max },
      [key]: items,
      total: matches.length,
    });
  };

  router.get("/api/provincias", (req, res) => {
    const nombre = str(req.query["nombre"]);
    const id = str(req.query["id"]);
    const matches = PROVINCIAS.filter(
      (p) => (!id || p.id === id) && (!nombre || normalize(p.nombre).includes(normalize(nombre))),
    );
    respond(req.query, res, "provincias", matches, 24);
  });

  router.get("/api/departamentos", (req, res) => {
    const provincia = str(req.query["provincia"]);
    const nombre = str(req.query["nombre"]);
    const matches = DEPARTAMENTOS.filter(
      (d) =>
        matchesProvince(d, provincia) &&
        (!nombre || normalize(d.nombre).includes(normalize(nombre))),
    );
    respond(req.query, res, "departamentos", matches, 10);
  });

  router.get("/api/localidades", (req, res) => {
    const provincia = str(req.query["provincia"]);
    const departamento = str(req.query["departamento"]);
    const nombre = str(req.query["nombre"]);
    const matches = LOCALIDADES.filter(
      (l) =>
        matchesProvince(l, provincia) &&
        (!departamento || l.departamento.id === departamento) &&
        (!nombre || normalize(l.nombre).includes(normalize(nombre))),
    );
    respond(req.query, res, "localidades", matches, 10);
  });

  return router;
}
