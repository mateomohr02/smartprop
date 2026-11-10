import { Router } from "express";
import { str } from "../http.js";

interface Provincia {
  id: string;
  nombre: string;
  centroide: { lat: number; lon: number };
}
interface Localidad {
  id: string;
  nombre: string;
  provincia: { id: string; nombre: string };
  departamento: { id: string; nombre: string };
  centroide: { lat: number; lon: number };
}

/** Snapshot minimo de ejemplo con los ids oficiales de las provincias de la zona de los pilotos. */
export const PROVINCIAS: Provincia[] = [
  { id: "06", nombre: "Buenos Aires", centroide: { lat: -36.67, lon: -60.56 } },
  { id: "14", nombre: "Córdoba", centroide: { lat: -32.14, lon: -63.8 } },
  { id: "30", nombre: "Entre Ríos", centroide: { lat: -32.06, lon: -59.2 } },
  { id: "82", nombre: "Santa Fe", centroide: { lat: -30.71, lon: -60.95 } },
];

const prov = (id: string) => {
  const p = PROVINCIAS.find((x) => x.id === id);
  if (!p) throw new Error(`provincia ${id}`);
  return { id: p.id, nombre: p.nombre };
};

export const LOCALIDADES: Localidad[] = [
  {
    id: "30028010000",
    nombre: "Crespo",
    provincia: prov("30"),
    departamento: { id: "30028", nombre: "Paraná" },
    centroide: { lat: -32.03, lon: -60.31 },
  },
  {
    id: "30028020000",
    nombre: "Paraná",
    provincia: prov("30"),
    departamento: { id: "30028", nombre: "Paraná" },
    centroide: { lat: -31.73, lon: -60.52 },
  },
  {
    id: "14014010000",
    nombre: "Córdoba",
    provincia: prov("14"),
    departamento: { id: "14014", nombre: "Capital" },
    centroide: { lat: -31.42, lon: -64.18 },
  },
  {
    id: "82084010000",
    nombre: "Rosario",
    provincia: prov("82"),
    departamento: { id: "82084", nombre: "Rosario" },
    centroide: { lat: -32.95, lon: -60.64 },
  },
  {
    id: "06028010000",
    nombre: "Azul",
    provincia: prov("06"),
    departamento: { id: "06028", nombre: "Azul" },
    centroide: { lat: -36.78, lon: -59.86 },
  },
];

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Fake de la API Georef (formato de respuesta del servicio oficial, sobre un snapshot minimo). */
export function georefRouter(): Router {
  const router = Router();

  router.get("/api/provincias", (req, res) => {
    const nombre = str(req.query["nombre"]);
    const max = Number(str(req.query["max"]) ?? 24);
    const items = PROVINCIAS.filter(
      (p) => !nombre || normalize(p.nombre).includes(normalize(nombre)),
    ).slice(0, max);
    res.json({
      cantidad: items.length,
      total: items.length,
      inicio: 0,
      parametros: { nombre: nombre ?? null, max },
      provincias: items,
    });
  });

  router.get("/api/localidades", (req, res) => {
    const provincia = str(req.query["provincia"]);
    const nombre = str(req.query["nombre"]);
    const max = Number(str(req.query["max"]) ?? 10);
    const matches = LOCALIDADES.filter(
      (l) =>
        (!provincia ||
          l.provincia.id === provincia ||
          normalize(l.provincia.nombre) === normalize(provincia)) &&
        (!nombre || normalize(l.nombre).includes(normalize(nombre))),
    );
    const items = matches.slice(0, max);
    res.json({
      cantidad: items.length,
      total: matches.length,
      inicio: 0,
      parametros: { provincia: provincia ?? null, nombre: nombre ?? null, max },
      localidades: items,
    });
  });

  return router;
}
