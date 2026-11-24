import { readFileSync } from "node:fs";
import type { DemoAccounts } from "./accounts.js";
import { CLOUDINARY_REAL_API_ORIGIN } from "./cloudinary.js";
import { DemoError } from "./config.js";
import { placeholderPng } from "./crypto.js";
import { ALTOS_DEL_VALLE_LOGO_SVG, COSTA_NORTE_LOGO_SVG } from "./public-demos-brand.js";
import {
  ALTOS_POSTS,
  ALTOS_PROPERTIES,
  COSTA_NORTE_POSTS,
  COSTA_NORTE_PROPERTIES,
  type DemoPost,
  type PublicDemoProperty,
} from "./public-demos-data.js";
import { ALTOS_PHOTOS, COSTA_NORTE_PHOTOS } from "./public-demos-photos.js";
import {
  DEMO_ALTOS_TENANT,
  DEMO_COSTA_TENANT,
  DEMO_REAL_TENANT,
  DEMO_SMARTPROP_TENANT,
  userEmail,
  type TenantPlan,
} from "./seed-db.js";
import { brandLogoPublicId } from "./sitecfg.js";
import { cachePhoto, uploadLogo, uploadTargetFor } from "./smartprop-assets.js";
import {
  SMARTPROP_PROPERTIES,
  buildListingBody,
  buildPropertyBody,
  type DemoPropertyInput,
} from "./smartprop-data.js";
import { SMARTPROP_PHOTOS, type DemoPhoto } from "./smartprop-photos.js";

/**
 * Siembra de contenido POR LA API real (sesion del owner, como el panel): propiedades y publicaciones con fotos de
 * placeholder subidas al Cloudinary FALSO, consultas de ejemplo y una nota del blog. Se usa la API y no SQL para que
 * los datos pasen por las mismas validaciones, el guard del ORM, RLS y el outbox que en produccion.
 */
interface Envelope {
  success?: boolean;
  data?: unknown;
}

class Api {
  constructor(private readonly base: string) {}

  async call(
    method: string,
    path: string,
    options: { token?: string; data?: unknown } = {},
  ): Promise<{ status: number; body: Envelope; cookies: Record<string, string> }> {
    const response = await fetch(`${this.base}${path}`, {
      method,
      headers: {
        ...(options.data === undefined ? {} : { "content-type": "application/json" }),
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      },
      ...(options.data === undefined ? {} : { body: JSON.stringify(options.data) }),
      signal: AbortSignal.timeout(30_000),
    });
    const cookies: Record<string, string> = {};
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const index = pair.indexOf("=");
      cookies[pair.slice(0, index)] = pair.slice(index + 1);
    }
    const text = await response.text();
    let body: Envelope = {};
    try {
      body = text ? (JSON.parse(text) as Envelope) : {};
    } catch {
      body = {};
    }
    return { status: response.status, body, cookies };
  }

  async ok<T>(
    method: string,
    path: string,
    expected: number,
    options: { token?: string; data?: unknown } = {},
  ): Promise<T> {
    const r = await this.call(method, path, options);
    if (r.status !== expected) {
      throw new DemoError(
        `${method} ${path} -> ${String(r.status)} (esperado ${String(expected)}): ${JSON.stringify(r.body).slice(0, 300)}`,
      );
    }
    return r.body.data as T;
  }
}

async function login(api: Api, email: string, password: string): Promise<string> {
  const r = await api.call("POST", "/api/v1/auth/login", { data: { email, password } });
  const token = r.cookies["sp_access"];
  if (r.status !== 200 || !token)
    throw new DemoError(`No se pudo iniciar sesion con el dueno (HTTP ${String(r.status)}).`);
  return token;
}

interface PropertySeed {
  title: string;
  description: string;
  operation: "sale" | "rent";
  /** En la unidad minima de USD o ARS (centavos). */
  price: number;
  currency: "USD" | "ARS";
  typeSlug: "casa" | "departamento";
  locality: [name: string, province: string];
  address: string;
  bedrooms: number;
  coveredM2: number;
  /** Datos para los filtros nuevos (D32): superficie total, banos, expensas (centavos de ARS) y amenities del catalogo. */
  totalM2: number;
  bathrooms: number;
  expenses?: number;
  amenities: readonly string[];
  featured?: boolean;
  color: [number, number, number];
}

const NORTE_PROPS: PropertySeed[] = [
  {
    title: "Casa con quincho y pileta en barrio residencial",
    description:
      "Amplia casa de tres dormitorios en un barrio tranquilo de Crespo, con pileta, quincho para reuniones y cochera para dos autos. Lista para mudarse.",
    operation: "sale",
    price: 14_500_000,
    currency: "USD",
    typeSlug: "casa",
    locality: ["Crespo", "Entre Ríos"],
    address: "San Martín 120",
    bedrooms: 3,
    coveredM2: 160,
    totalM2: 420,
    bathrooms: 2,
    amenities: ["pileta", "quincho", "parrilla", "cochera", "jardin", "gas-natural"],
    featured: true,
    color: [11, 61, 92],
  },
  {
    title: "Departamento luminoso de dos ambientes cerca del centro",
    description:
      "Departamento al frente en segundo piso, con balcón, cocina separada y muy buena luz natural. A dos cuadras de la plaza principal.",
    operation: "rent",
    price: 45_000_000,
    currency: "ARS",
    typeSlug: "departamento",
    locality: ["Paraná", "Entre Ríos"],
    address: "Urquiza 845 2°B",
    bedrooms: 1,
    coveredM2: 52,
    totalM2: 56,
    bathrooms: 1,
    expenses: 4_800_000,
    amenities: ["balcon", "ascensor", "calefaccion"],
    featured: true,
    color: [58, 110, 140],
  },
  {
    title: "Casa a refaccionar con terreno amplio",
    description:
      "Casa antigua de buena estructura sobre lote de 400 m2, ideal para refaccionar o desarrollar. Servicios completos en la puerta.",
    operation: "sale",
    price: 7_800_000,
    currency: "USD",
    typeSlug: "casa",
    locality: ["Crespo", "Entre Ríos"],
    address: "Belgrano 560",
    bedrooms: 2,
    coveredM2: 110,
    totalM2: 400,
    bathrooms: 1,
    amenities: ["jardin", "gas-natural", "agua-corriente", "cloacas"],
    color: [120, 90, 60],
  },
  {
    title: "Departamento de tres ambientes con cochera",
    description:
      "Departamento moderno de tres ambientes, dos baños y cochera cubierta. Edificio con SUM y seguridad.",
    operation: "sale",
    price: 11_900_000,
    currency: "USD",
    typeSlug: "departamento",
    locality: ["Paraná", "Entre Ríos"],
    address: "Gualeguaychú 1020 5°A",
    bedrooms: 2,
    coveredM2: 78,
    totalM2: 84,
    bathrooms: 2,
    expenses: 9_500_000,
    amenities: ["cochera", "sum", "seguridad", "ascensor", "baulera"],
    color: [80, 130, 100],
  },
];

const SUR_PROPS: PropertySeed[] = [
  {
    title: "Casa moderna con jardín y parrilla",
    description:
      "Casa a estrenar de tres dormitorios en suite, jardín al frente y parrilla en el fondo. Zona de rápido acceso a la autopista.",
    operation: "sale",
    price: 19_800_000,
    currency: "USD",
    typeSlug: "casa",
    locality: ["Rosario", "Santa Fe"],
    address: "Bulevar Oroño 1500",
    bedrooms: 3,
    coveredM2: 190,
    totalM2: 360,
    bathrooms: 3,
    amenities: ["parrilla", "jardin", "cochera", "aire-acondicionado", "calefaccion"],
    featured: true,
    color: [122, 31, 43],
  },
  {
    title: "Departamento de un dormitorio para inversión",
    description:
      "Departamento en pozo con entrega pactada, ideal para renta. Amenities y financiación en cuotas.",
    operation: "sale",
    price: 8_200_000,
    currency: "USD",
    typeSlug: "departamento",
    locality: ["Rosario", "Santa Fe"],
    address: "Pellegrini 2300 3°C",
    bedrooms: 1,
    coveredM2: 44,
    totalM2: 48,
    bathrooms: 1,
    expenses: 6_000_000,
    amenities: ["gimnasio", "sum", "terraza", "ascensor", "seguridad"],
    color: [47, 143, 131],
  },
];

const NORTE_LEADS: {
  name: string;
  phone: string;
  email?: string;
  source: "manual_whatsapp" | "manual_phone" | "manual_office";
  message: string;
  listing: number;
  to?: "contacted" | "lost";
}[] = [
  {
    name: "Carolina Méndez",
    phone: "+5493434000201",
    email: "carolina.mendez@example.com",
    source: "manual_whatsapp",
    message: "Hola, ¿la casa de San Martín acepta permuta por un departamento?",
    listing: 0,
  },
  {
    name: "Sebastián Rojas",
    phone: "+5493434000202",
    source: "manual_phone",
    message: "Quiero coordinar una visita para el sábado a la mañana.",
    listing: 0,
    to: "contacted",
  },
  {
    name: "Valeria Ortiz",
    phone: "+5493434000203",
    email: "valeria.ortiz@example.com",
    source: "manual_office",
    message: "Busco alquilar por un año, ¿aceptan garantía propietaria?",
    listing: 1,
    to: "contacted",
  },
  {
    name: "Martín Giménez",
    phone: "+5493434000204",
    source: "manual_whatsapp",
    message: "¿Cuánto son las expensas del departamento?",
    listing: 3,
  },
  {
    name: "Florencia Paz",
    phone: "+5493434000205",
    email: "florencia.paz@example.com",
    source: "manual_whatsapp",
    message: "Me interesa pero está fuera de mi presupuesto.",
    listing: 2,
    to: "lost",
  },
  {
    name: "Ignacio Silva",
    phone: "+5493434000206",
    source: "manual_phone",
    message: "¿El terreno de Belgrano tiene escritura?",
    listing: 2,
  },
];

const SUR_LEADS = [
  {
    name: "Paula Domínguez",
    phone: "+5493410000301",
    email: "paula.dominguez@example.com",
    source: "manual_whatsapp" as const,
    message: "¿Se puede visitar la casa de Oroño esta semana?",
    listing: 0,
  },
  {
    name: "Diego Castro",
    phone: "+5493410000302",
    source: "manual_phone" as const,
    message: "Consulta por financiación del departamento en pozo.",
    listing: 1,
  },
];

export interface ApiSeedResult {
  listingIds: Record<"norte" | "sur", string[]>;
}

async function seedTenantContent(
  api: Api,
  token: string,
  props: PropertySeed[],
  leads: typeof NORTE_LEADS,
  withBlog: boolean,
): Promise<string[]> {
  const types = await api.ok<{ id: string; slug: string }[]>(
    "GET",
    "/api/v1/catalog/property-types",
    200,
    { token },
  );
  const amenities = await api.ok<{ id: string; slug: string }[]>(
    "GET",
    "/api/v1/catalog/amenities",
    200,
    { token },
  );
  const listingIds: string[] = [];
  for (const prop of props) {
    const typeId = types.find((t) => t.slug === prop.typeSlug)?.id;
    if (!typeId) throw new DemoError(`No existe el tipo de inmueble ${prop.typeSlug}`);
    const hits = await api.ok<{ id: string; name: string; path: string[] }[]>(
      "GET",
      `/api/v1/catalog/locations?${new URLSearchParams({ q: prop.locality[0], kind: "locality", limit: "50" }).toString()}`,
      200,
      { token },
    );
    const locality =
      hits.find((h) => h.name === prop.locality[0] && h.path[2] === prop.locality[1]) ?? hits[0];
    if (!locality) throw new DemoError(`No existe la localidad ${prop.locality[0]} en el catalogo`);
    const property = await api.ok<{ id: string }>("POST", "/api/v1/properties", 201, {
      token,
      data: {
        propertyTypeId: typeId,
        localityId: locality.id,
        address: prop.address,
        coveredM2: prop.coveredM2,
        totalM2: prop.totalM2,
        bedrooms: prop.bedrooms,
        bathrooms: prop.bathrooms,
        amenityIds: prop.amenities.map((slug) => {
          const id = amenities.find((a) => a.slug === slug)?.id;
          if (!id) throw new DemoError(`No existe la comodidad ${slug} en el catalogo`);
          return id;
        }),
      },
    });
    const listing = await api.ok<{ id: string }>("POST", "/api/v1/listings", 201, {
      token,
      data: {
        propertyId: property.id,
        operation: prop.operation,
        priceCurrency: prop.currency,
        priceAmount: prop.price,
        ...(prop.expenses === undefined ? {} : { expensesAmountArs: prop.expenses }),
        ...(prop.featured ? { isFeatured: true } : {}),
        translations: [{ locale: "es", title: prop.title, description: prop.description }],
      },
    });
    await addPhoto(api, token, property.id, `Foto de ejemplo: ${prop.title}`, prop.color);
    await api.ok("POST", `/api/v1/listings/${listing.id}/transition`, 200, {
      token,
      data: { to: "published" },
    });
    listingIds.push(listing.id);
  }

  for (const lead of leads) {
    const listingId = listingIds[lead.listing];
    const created = await api.ok<{ id: string }>("POST", "/api/v1/leads", 201, {
      token,
      data: {
        source: lead.source,
        name: lead.name,
        phone: lead.phone,
        ...(lead.email ? { email: lead.email } : {}),
        message: lead.message,
        ...(listingId ? { listingId } : {}),
      },
    });
    if (lead.to === "contacted") {
      await api.ok("POST", `/api/v1/leads/${created.id}/transition`, 200, {
        token,
        data: { to: "contacted" },
      });
    } else if (lead.to === "lost") {
      await api.ok("POST", `/api/v1/leads/${created.id}/transition`, 200, {
        token,
        data: { to: "lost", lostReason: "price" },
      });
    }
  }

  if (withBlog) {
    const body = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "Cuando se decide vender una casa, la pregunta más frecuente es cuánto vale. La respuesta empieza por mirar propiedades comparables de la misma zona, revisar el estado de conservación, la antigüedad y la demanda real del barrio. Con esos datos se arma un precio de publicación competitivo.",
            },
          ],
        },
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "Una buena tasación también tiene en cuenta los gastos de escrituración y el tiempo promedio de venta: un precio demasiado alto deja la publicación estancada, y uno demasiado bajo regala valor. Estamos para ayudarte a encontrar el punto justo.",
            },
          ],
        },
      ],
    };
    const post = await api.ok<{ id: string }>("POST", "/api/v1/posts", 201, {
      token,
      data: {
        coverCloudinaryId: await uploadPlaceholder(
          api,
          token,
          "/api/v1/posts/media/sign",
          [11, 61, 92],
        ),
        listingIds: listingIds.slice(0, 1),
        translations: [
          {
            locale: "es",
            title: "Cómo calcular el valor de tu casa antes de venderla",
            excerpt: "Tres pasos simples para fijar un precio de publicación realista.",
            coverAlt: "Frente de una casa en venta",
            status: "draft",
            contentJson: body,
          },
        ],
      },
    });
    await api.ok("POST", `/api/v1/posts/${post.id}/transition`, 200, {
      token,
      data: { to: "published" },
    });
  }
  return listingIds;
}

async function addPhoto(
  api: Api,
  token: string,
  propertyId: string,
  alt: string,
  color: [number, number, number],
): Promise<void> {
  const publicId = await uploadPlaceholder(
    api,
    token,
    `/api/v1/properties/${propertyId}/media/sign`,
    color,
  );
  await api.ok("POST", `/api/v1/properties/${propertyId}/media`, 201, {
    token,
    data: { type: "image", cloudinaryId: publicId, altByLocale: { es: alt } },
  });
}

/** Firma con la API, sube un PNG de placeholder al Cloudinary FALSO y devuelve su `public_id`. */
async function uploadPlaceholder(
  api: Api,
  token: string,
  signPath: string,
  color: [number, number, number],
): Promise<string> {
  return uploadImage(api, token, signPath, placeholderPng(color), "image/png");
}

/** Firma con la API y sube los bytes de una imagen (PNG o JPEG) a Cloudinary (falso o real). Devuelve el `public_id`. */
async function uploadImage(
  api: Api,
  token: string,
  signPath: string,
  bytes: Uint8Array,
  contentType: "image/png" | "image/jpeg",
): Promise<string> {
  const signed = await api.ok<{
    apiKey: string;
    timestamp: number;
    signature: string;
    folder: string;
    cloudName: string;
    resourceType: string;
    allowedFormats?: string;
    uploadPreset?: string;
  }>("POST", signPath, 200, {
    token,
    data: { type: "image", contentType, sizeBytes: bytes.length },
  });
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(bytes)], { type: contentType }), "upload");
  form.set("api_key", signed.apiKey);
  form.set("timestamp", String(signed.timestamp));
  form.set("signature", signed.signature);
  form.set("folder", signed.folder);
  if (signed.allowedFormats !== undefined) form.set("allowed_formats", signed.allowedFormats);
  // Lo firmado se reenvia IGUAL (como el panel): con un preset configurado, Cloudinary real exige `upload_preset`.
  if (signed.uploadPreset !== undefined) form.set("upload_preset", signed.uploadPreset);
  const uploaded = await fetch(
    `${uploadBase}/v1_1/${encodeURIComponent(signed.cloudName)}/${signed.resourceType}/upload`,
    { method: "POST", body: form },
  );
  const result = (await uploaded.json()) as { public_id?: string };
  if (uploaded.status !== 200 || !result.public_id)
    throw new DemoError(
      `${uploadIsReal ? "Cloudinary" : "El Cloudinary falso"} rechazo la foto (HTTP ${String(uploaded.status)})`,
    );
  return result.public_id;
}

/** Raiz de la subida directa: el Cloudinary falso del servidor de fakes o `api.cloudinary.com` (cuenta real, D30). */
let uploadBase = "";
let uploadIsReal = false;

function useUploadTarget(input: { fakesUrl: string; cloudinaryUploadBase?: string }): void {
  uploadIsReal = input.cloudinaryUploadBase !== undefined;
  uploadBase = input.cloudinaryUploadBase ?? `${input.fakesUrl}/cloudinary`;
}

export async function seedContent(input: {
  apiUrl: string;
  fakesUrl: string;
  password: string;
  /** D30: `https://api.cloudinary.com` con la cuenta real; sin esto, el Cloudinary falso. */
  cloudinaryUploadBase?: string;
}): Promise<ApiSeedResult> {
  useUploadTarget(input);
  const api = new Api(input.apiUrl);
  const norteToken = await login(api, userEmail("demo-norte", "owner"), input.password);
  const surToken = await login(api, userEmail("demo-sur", "owner"), input.password);
  const norte = await seedTenantContent(api, norteToken, NORTE_PROPS, NORTE_LEADS, true);
  const sur = await seedTenantContent(
    api,
    surToken,
    SUR_PROPS,
    SUR_LEADS as typeof NORTE_LEADS,
    false,
  );
  return { listingIds: { norte, sur } };
}

const REAL_PROPS: PropertySeed[] = [
  {
    title: "Casa de tres dormitorios con patio en Rosario",
    description:
      "Casa de ejemplo para probar las fotos en Cloudinary real: tres dormitorios, patio con parrilla y cochera. Datos ficticios de demostración.",
    operation: "sale",
    price: 16_500_000,
    currency: "USD",
    typeSlug: "casa",
    locality: ["Rosario", "Santa Fe"],
    address: "Bulevar Oroño 100",
    bedrooms: 3,
    coveredM2: 140,
    totalM2: 300,
    bathrooms: 2,
    amenities: ["parrilla", "jardin", "cochera", "gas-natural"],
    featured: true,
    color: [45, 90, 39],
  },
  {
    title: "Departamento de dos ambientes en alquiler",
    description:
      "Departamento de ejemplo con balcón y muy buena luz natural, para ver la publicación con su foto. Datos ficticios de demostración.",
    operation: "rent",
    price: 38_000_000,
    currency: "ARS",
    typeSlug: "departamento",
    locality: ["Paraná", "Entre Ríos"],
    address: "Urquiza 300 4°A",
    bedrooms: 1,
    coveredM2: 48,
    totalM2: 52,
    bathrooms: 1,
    expenses: 4_200_000,
    amenities: ["balcon", "ascensor", "acepta-mascotas"],
    color: [201, 162, 39],
  },
];

/** D30: contenido de la inmobiliaria real de prueba (dos propiedades con foto; sin consultas ni blog). */
export async function seedRealContent(input: {
  apiUrl: string;
  fakesUrl: string;
  password: string;
  cloudinaryUploadBase?: string;
}): Promise<string[]> {
  useUploadTarget(input);
  const api = new Api(input.apiUrl);
  const token = await login(api, userEmail(DEMO_REAL_TENANT.slug, "owner"), input.password);
  return seedTenantContent(api, token, REAL_PROPS, [], false);
}

/**
 * D30: invita a un usuario de la inmobiliaria real de prueba (como el owner, por la API). La invitacion queda
 * PENDIENTE y el worker envia el email con el enlace (la persona elige su contrasena). Devuelve `true` si ya existia.
 * Los errores NUNCA llevan el cuerpo de la respuesta ni la direccion.
 */
export async function inviteRealUser(
  input: { apiUrl: string; password: string },
  user: { email: string; name: string; role: "admin" | "agent" },
): Promise<"invited" | "already"> {
  const api = new Api(input.apiUrl);
  const token = await login(api, userEmail(DEMO_REAL_TENANT.slug, "owner"), input.password);
  const r = await api.call("POST", "/api/v1/users", { token, data: user });
  if (r.status === 201) return "invited";
  if (r.status === 409) return "already";
  throw new DemoError(
    `No se pudo invitar al ${user.role} de ${DEMO_REAL_TENANT.name} (HTTP ${String(r.status)})`,
  );
}

interface CatalogItem {
  id: string;
  slug: string;
}

/** Ids del catalogo global que usa una publicacion de SmartProp. Falla con el nombre de lo que falte (nunca adivina). */
function catalogIds(
  prop: DemoPropertyInput,
  catalog: { types: CatalogItem[]; amenities: CatalogItem[]; rooms: CatalogItem[] },
): { typeId: string; amenityIds: string[]; garageId: string | undefined } {
  const need = (list: CatalogItem[], slug: string, what: string): string => {
    const id = list.find((item) => item.slug === slug)?.id;
    if (!id) throw new DemoError(`No existe ${what} «${slug}» en el catalogo.`);
    return id;
  };
  return {
    typeId: need(catalog.types, prop.typeSlug, "el tipo de inmueble"),
    amenityIds: prop.amenities.map((slug) => need(catalog.amenities, slug, "la comodidad")),
    garageId: prop.garages > 0 ? need(catalog.rooms, "garaje", "el ambiente") : undefined,
  };
}

/**
 * D37: contenido de «SmartProp». Sube el logo (directo a Cloudinary, firmado con la cuenta de la demo: la API no tiene
 * endpoint para el logo del sitio) y crea por la API, como el owner, las 10 publicaciones con TODOS sus datos y sus fotos
 * reales de Unsplash (ver `smartprop-photos.ts`), las publica y asigna agente a las que lo piden. Las fotos se descargan
 * antes de tocar la API: si una URL no responde, falla sin dejar la siembra a medias. Devuelve los ids de publicacion.
 */
export async function seedSmartpropContent(input: {
  apiUrl: string;
  fakesUrl: string;
  password: string;
  accounts: DemoAccounts;
  tenantId: string;
  /** Carpeta del cache de fotos (por defecto `scripts/demo/.state/photos/`). */
  photosDir?: string;
  /** Direccion con la que entra el dueno (staging: la real, que NO se imprime). Por defecto, la ficticia de la demo. */
  ownerEmail?: string;
}): Promise<string[]> {
  const cloudinaryUploadBase = input.accounts.cloudinary ? CLOUDINARY_REAL_API_ORIGIN : undefined;
  useUploadTarget({
    fakesUrl: input.fakesUrl,
    ...(cloudinaryUploadBase ? { cloudinaryUploadBase } : {}),
  });

  // 1) Fotos al cache local (falla temprano si alguna URL dejo de responder).
  const cached = new Map<string, Uint8Array>();
  for (const prop of SMARTPROP_PROPERTIES) {
    for (const photo of SMARTPROP_PHOTOS[prop.key]) {
      const file = await cachePhoto(photo, input.photosDir);
      cached.set(photo.id, new Uint8Array(readFileSync(file.path)));
    }
  }

  // 2) Logo (isotipo PNG de SmartProp, D38).
  const target = uploadTargetFor(input.accounts, input.fakesUrl);
  await uploadLogo(target, input.tenantId);

  // 3) Publicaciones.
  const api = new Api(input.apiUrl);
  const token = await login(
    api,
    input.ownerEmail ?? userEmail(DEMO_SMARTPROP_TENANT.slug, "owner"),
    input.password,
  );
  const catalog = {
    types: await api.ok<CatalogItem[]>("GET", "/api/v1/catalog/property-types", 200, { token }),
    amenities: await api.ok<CatalogItem[]>("GET", "/api/v1/catalog/amenities", 200, { token }),
    rooms: await api.ok<CatalogItem[]>("GET", "/api/v1/catalog/room-types", 200, { token }),
  };
  const users = await api.ok<{ id: string; email: string; role: string }[]>(
    "GET",
    "/api/v1/users",
    200,
    { token },
  );
  const agentEmail = userEmail(DEMO_SMARTPROP_TENANT.slug, "agent");
  const agentId = users.find((user) => user.email === agentEmail)?.id;
  if (!agentId) throw new DemoError("No existe el agente de SmartProp en la API.");

  const listingIds: string[] = [];
  for (const prop of SMARTPROP_PROPERTIES) {
    const { typeId, amenityIds, garageId } = catalogIds(prop, catalog);
    const hits = await api.ok<{ id: string; name: string; path: string[] }[]>(
      "GET",
      `/api/v1/catalog/locations?${new URLSearchParams({ q: prop.locality[0], kind: "locality", limit: "50" }).toString()}`,
      200,
      { token },
    );
    const locality = hits.find(
      (h) => h.name === prop.locality[0] && h.path[2] === prop.locality[1],
    );
    if (!locality) {
      throw new DemoError(
        `No existe la localidad ${prop.locality[0]} (${prop.locality[1]}) en el catalogo.`,
      );
    }
    const property = await api.ok<{ id: string }>("POST", "/api/v1/properties", 201, {
      token,
      data: buildPropertyBody(prop, { typeId, localityId: locality.id, amenityIds, garageId }),
    });
    const listing = await api.ok<{ id: string }>("POST", "/api/v1/listings", 201, {
      token,
      data: buildListingBody(prop, property.id, agentId),
    });
    for (const photo of SMARTPROP_PHOTOS[prop.key]) {
      const bytes = cached.get(photo.id);
      if (!bytes) throw new DemoError(`Falta en el cache la foto ${photo.id}.`);
      const cloudinaryId = await uploadImage(
        api,
        token,
        `/api/v1/properties/${property.id}/media/sign`,
        bytes,
        "image/jpeg",
      );
      await api.ok("POST", `/api/v1/properties/${property.id}/media`, 201, {
        token,
        data: { type: "image", cloudinaryId, altByLocale: { es: photo.alt } },
      });
    }
    await api.ok("POST", `/api/v1/listings/${listing.id}/transition`, 200, {
      token,
      data: { to: "published" },
    });
    listingIds.push(listing.id);
  }
  return listingIds;
}

/** Consultas de ejemplo de SmartProp (staging): ficticias, sin datos reales; `listing` es el indice de la publicacion. */
const SMARTPROP_LEADS: {
  name: string;
  phone: string;
  email?: string;
  source: "manual_whatsapp" | "manual_phone" | "manual_office";
  message: string;
  listing: number;
  to?: "contacted" | "lost";
}[] = [
  {
    name: "Camila Herrera",
    phone: "+5493510000401",
    email: "camila.herrera@example.com",
    source: "manual_whatsapp",
    message: "Hola, ¿puedo coordinar una visita para este fin de semana?",
    listing: 0,
  },
  {
    name: "Nicolás Vega",
    phone: "+5493510000402",
    source: "manual_phone",
    message: "Quiero saber si aceptan financiación en cuotas.",
    listing: 1,
    to: "contacted",
  },
  {
    name: "Lucía Barrios",
    phone: "+5493510000403",
    email: "lucia.barrios@example.com",
    source: "manual_office",
    message: "Busco alquilar por dos años, ¿piden garantía propietaria?",
    listing: 2,
    to: "contacted",
  },
  {
    name: "Tomás Aguirre",
    phone: "+5493510000404",
    source: "manual_whatsapp",
    message: "¿Cuánto son las expensas?",
    listing: 3,
  },
  {
    name: "Julieta Ríos",
    phone: "+5493510000405",
    email: "julieta.rios@example.com",
    source: "manual_whatsapp",
    message: "Me gusta, pero está por encima de mi presupuesto.",
    listing: 4,
    to: "lost",
  },
];

/** Consultas de ejemplo de SmartProp por la API, como el dueno (el listado de leads del panel y sus estados). */
export async function seedSmartpropLeads(input: {
  apiUrl: string;
  ownerEmail?: string;
  password: string;
  listingIds: readonly string[];
}): Promise<number> {
  const api = new Api(input.apiUrl);
  const token = await login(
    api,
    input.ownerEmail ?? userEmail(DEMO_SMARTPROP_TENANT.slug, "owner"),
    input.password,
  );
  for (const lead of SMARTPROP_LEADS) {
    const listingId = input.listingIds[lead.listing];
    const created = await api.ok<{ id: string }>("POST", "/api/v1/leads", 201, {
      token,
      data: {
        source: lead.source,
        name: lead.name,
        phone: lead.phone,
        ...(lead.email ? { email: lead.email } : {}),
        message: lead.message,
        ...(listingId ? { listingId } : {}),
      },
    });
    if (lead.to === "contacted") {
      await api.ok("POST", `/api/v1/leads/${created.id}/transition`, 200, {
        token,
        data: { to: "contacted" },
      });
    } else if (lead.to === "lost") {
      await api.ok("POST", `/api/v1/leads/${created.id}/transition`, 200, {
        token,
        data: { to: "lost", lostReason: "price" },
      });
    }
  }
  return SMARTPROP_LEADS.length;
}

/** Documento Tiptap solo con parrafos (los nodos que ya usa la nota de ejemplo de las otras demos). */
function postDoc(paragraphs: readonly string[]): Record<string, unknown> {
  return {
    type: "doc",
    content: paragraphs.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
  };
}

/**
 * D44: contenido de una demo publica nueva («Costa Norte Propiedades» o «Altos del Valle»). Igual que `seedSmartpropContent`:
 * sube el logo SVG directo a Cloudinary (id fijo dentro de `smartprop/<tenantId>/brand/`), crea por la API, como el owner,
 * las 10 publicaciones con TODOS sus datos y sus fotos reales de Unsplash, las publica y asigna agente a las que lo piden;
 * ademas crea las notas de blog (portada = primera foto de una publicacion) y las publica. Las fotos se descargan antes
 * de tocar la API. Devuelve los ids de publicacion.
 */
export async function seedPublicDemoContent(input: {
  apiUrl: string;
  fakesUrl: string;
  password: string;
  accounts: DemoAccounts;
  tenant: "costa" | "altos";
  tenantId: string;
  photosDir?: string;
}): Promise<string[]> {
  const spec: {
    tenant: TenantPlan;
    properties: readonly PublicDemoProperty<string>[];
    photos: Record<string, readonly DemoPhoto[]>;
    posts: readonly DemoPost[];
    logo: { svg: string };
  } =
    input.tenant === "costa"
      ? {
          tenant: DEMO_COSTA_TENANT,
          properties: COSTA_NORTE_PROPERTIES,
          photos: COSTA_NORTE_PHOTOS,
          posts: COSTA_NORTE_POSTS,
          logo: { svg: COSTA_NORTE_LOGO_SVG },
        }
      : {
          tenant: DEMO_ALTOS_TENANT,
          properties: ALTOS_PROPERTIES,
          photos: ALTOS_PHOTOS,
          posts: ALTOS_POSTS,
          logo: { svg: ALTOS_DEL_VALLE_LOGO_SVG },
        };
  const cloudinaryUploadBase = input.accounts.cloudinary ? CLOUDINARY_REAL_API_ORIGIN : undefined;
  useUploadTarget({
    fakesUrl: input.fakesUrl,
    ...(cloudinaryUploadBase ? { cloudinaryUploadBase } : {}),
  });

  // 1) Fotos al cache local (falla temprano si alguna URL dejo de responder).
  const cached = new Map<string, Uint8Array>();
  for (const prop of spec.properties) {
    for (const photo of spec.photos[prop.key] ?? []) {
      const file = await cachePhoto(photo, input.photosDir);
      cached.set(photo.id, new Uint8Array(readFileSync(file.path)));
    }
  }

  // 2) Logo SVG.
  await uploadLogo(uploadTargetFor(input.accounts, input.fakesUrl), input.tenantId, fetch, {
    publicId: brandLogoPublicId(input.tenantId),
    bytes: new TextEncoder().encode(spec.logo.svg),
    contentType: "image/svg+xml",
    filename: "logo.svg",
  });

  // 3) Publicaciones.
  const api = new Api(input.apiUrl);
  const token = await login(api, userEmail(spec.tenant.slug, "owner"), input.password);
  const catalog = {
    types: await api.ok<CatalogItem[]>("GET", "/api/v1/catalog/property-types", 200, { token }),
    amenities: await api.ok<CatalogItem[]>("GET", "/api/v1/catalog/amenities", 200, { token }),
    rooms: await api.ok<CatalogItem[]>("GET", "/api/v1/catalog/room-types", 200, { token }),
  };
  const users = await api.ok<{ id: string; email: string; role: string }[]>(
    "GET",
    "/api/v1/users",
    200,
    { token },
  );
  const agentEmail = userEmail(spec.tenant.slug, "agent");
  const agentId = users.find((user) => user.email === agentEmail)?.id;
  if (!agentId) throw new DemoError(`No existe el agente de ${spec.tenant.name} en la API.`);

  const listingIds: string[] = [];
  const byKey = new Map<string, string>();
  for (const prop of spec.properties) {
    const { typeId, amenityIds, garageId } = catalogIds(prop, catalog);
    const hits = await api.ok<{ id: string; name: string; path: string[] }[]>(
      "GET",
      `/api/v1/catalog/locations?${new URLSearchParams({ q: prop.locality[0], kind: "locality", limit: "50" }).toString()}`,
      200,
      { token },
    );
    const locality = hits.find(
      (h) => h.name === prop.locality[0] && h.path[2] === prop.locality[1],
    );
    if (!locality) {
      throw new DemoError(
        `No existe la localidad ${prop.locality[0]} (${prop.locality[1]}) en el catalogo.`,
      );
    }
    const property = await api.ok<{ id: string }>("POST", "/api/v1/properties", 201, {
      token,
      data: buildPropertyBody(prop, { typeId, localityId: locality.id, amenityIds, garageId }),
    });
    const listing = await api.ok<{ id: string }>("POST", "/api/v1/listings", 201, {
      token,
      data: buildListingBody(prop, property.id, agentId),
    });
    for (const photo of spec.photos[prop.key] ?? []) {
      const bytes = cached.get(photo.id);
      if (!bytes) throw new DemoError(`Falta en el cache la foto ${photo.id}.`);
      const cloudinaryId = await uploadImage(
        api,
        token,
        `/api/v1/properties/${property.id}/media/sign`,
        bytes,
        "image/jpeg",
      );
      await api.ok("POST", `/api/v1/properties/${property.id}/media`, 201, {
        token,
        data: { type: "image", cloudinaryId, altByLocale: { es: photo.alt } },
      });
    }
    await api.ok("POST", `/api/v1/listings/${listing.id}/transition`, 200, {
      token,
      data: { to: "published" },
    });
    listingIds.push(listing.id);
    byKey.set(prop.key, listing.id);
  }

  // 4) Blog: portada = primera foto de la publicacion que cada nota nombra, asociada a esa publicacion.
  for (const post of spec.posts) {
    const cover = spec.photos[post.coverOf]?.[0];
    const coverBytes = cover ? cached.get(cover.id) : undefined;
    const listingId = byKey.get(post.coverOf);
    if (!cover || !coverBytes || !listingId) {
      throw new DemoError(`La nota «${post.title}» apunta a una publicacion que no existe.`);
    }
    const created = await api.ok<{ id: string }>("POST", "/api/v1/posts", 201, {
      token,
      data: {
        coverCloudinaryId: await uploadImage(
          api,
          token,
          "/api/v1/posts/media/sign",
          coverBytes,
          "image/jpeg",
        ),
        listingIds: [listingId],
        translations: [
          {
            locale: "es",
            title: post.title,
            excerpt: post.excerpt,
            coverAlt: cover.alt,
            status: "draft",
            contentJson: postDoc(post.paragraphs),
          },
        ],
      },
    });
    await api.ok("POST", `/api/v1/posts/${created.id}/transition`, 200, {
      token,
      data: { to: "published" },
    });
  }
  return listingIds;
}
