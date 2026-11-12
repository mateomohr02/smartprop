import { Router } from "express";

interface Regiao {
  id: number;
  sigla: string;
  nome: string;
}
interface Estado {
  id: number;
  sigla: string;
  nome: string;
  regiao: Regiao;
}

const SUL: Regiao = { id: 4, sigla: "S", nome: "Sul" };

/**
 * Estados de lanzamiento (ids y siglas oficiales del IBGE). Las microrregiones y los municipios son
 * datos de PRUEBA con la forma real de la API (ids aproximados), no una copia del catalogo oficial.
 */
export const ESTADOS: Estado[] = [
  { id: 41, sigla: "PR", nome: "Paraná", regiao: SUL },
  { id: 42, sigla: "SC", nome: "Santa Catarina", regiao: SUL },
  { id: 43, sigla: "RS", nome: "Rio Grande do Sul", regiao: SUL },
];

interface Microrregiao {
  id: number;
  nome: string;
  uf: number;
  /** Mesorregion de pertenencia (el IBGE la anida en la respuesta). */
  mesorregiao: { id: number; nome: string };
}

export const MICRORREGIOES: Microrregiao[] = [
  { id: 41001, nome: "Paranavaí", uf: 41, mesorregiao: { id: 4101, nome: "Noroeste Paranaense" } },
  {
    id: 41037,
    nome: "Curitiba",
    uf: 41,
    mesorregiao: { id: 4110, nome: "Metropolitana de Curitiba" },
  },
  {
    id: 42001,
    nome: "São Miguel do Oeste",
    uf: 42,
    mesorregiao: { id: 4201, nome: "Oeste Catarinense" },
  },
  {
    id: 42016,
    nome: "Florianópolis",
    uf: 42,
    mesorregiao: { id: 4206, nome: "Grande Florianópolis" },
  },
  {
    id: 43033,
    nome: "Porto Alegre",
    uf: 43,
    mesorregiao: { id: 4306, nome: "Metropolitana de Porto Alegre" },
  },
  {
    id: 43003,
    nome: "Passo Fundo",
    uf: 43,
    mesorregiao: { id: 4301, nome: "Noroeste Rio-grandense" },
  },
];

interface Municipio {
  id: number;
  nome: string;
  /** Null: el IBGE devuelve algunos municipios sin microrregion; el fake permite probarlo. */
  microrregiao: number | null;
  uf: number;
}

export const MUNICIPIOS: Municipio[] = [
  { id: 4101051, nome: "Apucarana", microrregiao: 41037, uf: 41 },
  { id: 4106902, nome: "Curitiba", microrregiao: 41037, uf: 41 },
  { id: 4117602, nome: "Paranavaí", microrregiao: 41001, uf: 41 },
  { id: 4202404, nome: "Blumenau", microrregiao: 42016, uf: 42 },
  { id: 4205407, nome: "Florianópolis", microrregiao: 42016, uf: 42 },
  { id: 4217303, nome: "São Miguel do Oeste", microrregiao: 42001, uf: 42 },
  { id: 4314100, nome: "Passo Fundo", microrregiao: 43003, uf: 43 },
  { id: 4314902, nome: "Porto Alegre", microrregiao: 43033, uf: 43 },
  // Sin microrregion: la API real devuelve `null` en algunos municipios; cubre esa rama.
  { id: 4300001, nome: "Município de Prueba Sem Microrregião", microrregiao: null, uf: 43 },
];

const estadoOf = (id: number): Estado => {
  const e = ESTADOS.find((x) => x.id === id);
  if (!e) throw new Error(`estado ${id}`);
  return e;
};

const ufBlock = (id: number) => {
  const e = estadoOf(id);
  return { id: e.id, sigla: e.sigla, nome: e.nome, regiao: e.regiao };
};

const microToJson = (m: Microrregiao) => ({
  id: m.id,
  nome: m.nome,
  mesorregiao: { id: m.mesorregiao.id, nome: m.mesorregiao.nome, UF: ufBlock(m.uf) },
});

const municipioToJson = (m: Municipio) => {
  const micro = MICRORREGIOES.find((x) => x.id === m.microrregiao);
  return {
    id: m.id,
    nome: m.nome,
    microrregiao: micro ? microToJson(micro) : null,
    "regiao-imediata": { id: Number(`${m.uf}0001`), nome: m.nome },
  };
};

/** Resuelve `{uf}` como id numerico o sigla (el IBGE acepta ambos). */
function findEstado(param: string | undefined): Estado | undefined {
  if (!param) return undefined;
  return ESTADOS.find((e) => String(e.id) === param || e.sigla === param.toUpperCase());
}

/**
 * Fake de la API de Localidades del IBGE (forma real de las respuestas: sin paginacion, UTF-8, ids
 * numericos). Solo las rutas que usa `IbgeSource`: estados, microrregioes de un estado y municipios de
 * un estado o de una microrregiao.
 */
export function ibgeRouter(): Router {
  const router = Router();
  const base = "/api/v1/localidades";

  router.get(`${base}/estados`, (_req, res) => {
    res.json(ESTADOS);
  });

  router.get(`${base}/estados/:uf`, (req, res) => {
    // El IBGE responde 200 con `[]` cuando no existe el id.
    res.json(findEstado(req.params["uf"]) ?? []);
  });

  router.get(`${base}/estados/:uf/microrregioes`, (req, res) => {
    const estado = findEstado(req.params["uf"]);
    res.json(estado ? MICRORREGIOES.filter((m) => m.uf === estado.id).map(microToJson) : []);
  });

  router.get(`${base}/estados/:uf/municipios`, (req, res) => {
    const estado = findEstado(req.params["uf"]);
    res.json(estado ? MUNICIPIOS.filter((m) => m.uf === estado.id).map(municipioToJson) : []);
  });

  router.get(`${base}/microrregioes/:id/municipios`, (req, res) => {
    const id = Number(req.params["id"]);
    res.json(MUNICIPIOS.filter((m) => m.microrregiao === id).map(municipioToJson));
  });

  return router;
}
