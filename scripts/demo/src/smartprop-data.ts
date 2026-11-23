import type { PropertyCondition } from "@smartprop/shared";
import type { SmartpropPropertyKey } from "./smartprop-photos.js";

/**
 * D37 · Las 10 publicaciones de la inmobiliaria de prueba «SmartProp». Datos ficticios (direcciones y superficies
 * inventadas) sobre localidades reales del seed de Georef (Córdoba, Santa Fe y Entre Ríos) con coordenadas plausibles.
 * Montos en la unidad minima (centavos) y la moneda; las expensas siempre en ARS.
 *
 * El modelo no tiene campo de orientacion: cuando importa, va en la descripcion. Las cocheras se cargan como ambiente
 * «garaje» (`roomDetails`) y, ademas, con el amenity «cochera» del catalogo.
 */
export interface SmartpropProperty {
  key: SmartpropPropertyKey;
  title: string;
  description: string;
  operation: "sale" | "rent";
  price: number;
  currency: "USD" | "ARS";
  /** Expensas mensuales en centavos de ARS. */
  expenses?: number;
  /** Slug del tipo de inmueble del catalogo. */
  typeSlug: "casa" | "departamento" | "ph" | "duplex" | "terreno" | "local" | "oficina" | "quinta";
  /** [localidad, provincia] tal como figuran en el seed de Georef. */
  locality: [name: string, province: string];
  address: string;
  geo: { lat: number; lng: number };
  coveredM2?: number;
  totalM2: number;
  rooms?: number;
  bedrooms?: number;
  bathrooms?: number;
  /** Cantidad de cocheras (ambiente «garaje»). */
  garages: number;
  ageYears?: number;
  condition?: PropertyCondition;
  /** Slugs del catalogo global de amenities. */
  amenities: readonly string[];
  featured: boolean;
  /** `true`: la publicacion se asigna al agente de la demo (si no, queda sin agente). */
  withAgent: boolean;
  /**
   * D32 (todavia NO existe en la API, por eso NO se envia): financiacion de la publicacion. Los datos ya estan listos.
   * TODO(D32): cuando la API acepte `financingAvailable` y `financingDetail` en `POST /listings`, activarlo en
   * `buildListingBody` (abajo, buscar `TODO(D32)`) y borrar este aviso.
   */
  financing?: { available: true; detail: string };
}

export const SMARTPROP_PROPERTIES: readonly SmartpropProperty[] = [
  {
    key: "depto-nueva-cordoba",
    title: "Departamento de dos ambientes con balcón en Nueva Córdoba",
    description:
      "Departamento de dos ambientes en un cuarto piso por ascensor, con balcón corrido al frente y orientación norte: entra el sol todo el día. Living comedor integrado, cocina separada con mesada de granito y bajo mesada, dormitorio con placard y baño completo con mampara. A pocas cuadras de la Facultad de Ciencias Económicas, del Parque Sarmiento y de todas las líneas de transporte. Edificio con seguridad y baulera. Ideal para estudiantes o profesionales; contrato por dos años, ajuste semestral.",
    operation: "rent",
    price: 42_000_000,
    currency: "ARS",
    expenses: 8_500_000,
    typeSlug: "departamento",
    locality: ["Córdoba", "Córdoba"],
    address: "Obispo Trejo 420 4°B",
    geo: { lat: -31.4262, lng: -64.1865 },
    coveredM2: 46,
    totalM2: 52,
    rooms: 2,
    bedrooms: 1,
    bathrooms: 1,
    garages: 0,
    ageYears: 12,
    condition: "good",
    amenities: ["balcon", "ascensor", "seguridad", "baulera", "calefaccion", "gas-natural"],
    featured: false,
    withAgent: true,
  },
  {
    key: "casa-villa-allende",
    title: "Casa moderna con pileta y quincho en Villa Allende",
    description:
      "Casa de líneas contemporáneas sobre lote de 600 m² en un barrio con seguridad las 24 horas. En planta baja: living comedor con ventanales al jardín, cocina integrada con isla, toilette y quincho con parrilla y baño propio. En planta alta, tres dormitorios, el principal en suite con vestidor, y un escritorio. Pileta con solárium, riego automático, cochera cubierta para dos autos y losa radiante. Construida con materiales de primera y lista para mudarse. Frente al este.",
    operation: "sale",
    price: 29_500_000,
    currency: "USD",
    expenses: 6_000_000,
    typeSlug: "casa",
    locality: ["Villa Allende", "Córdoba"],
    address: "Los Aromos 1180",
    geo: { lat: -31.2931, lng: -64.2952 },
    coveredM2: 240,
    totalM2: 600,
    rooms: 6,
    bedrooms: 3,
    bathrooms: 3,
    garages: 2,
    ageYears: 4,
    condition: "excellent",
    amenities: [
      "pileta",
      "quincho",
      "parrilla",
      "cochera",
      "jardin",
      "seguridad",
      "aire-acondicionado",
      "calefaccion",
      "gas-natural",
      "agua-corriente",
      "cloacas",
    ],
    featured: true,
    withAgent: false,
  },
  {
    key: "ph-santa-fe",
    title: "PH al frente con patio y terraza en barrio Candioti",
    description:
      "PH en planta baja y primer piso, sin expensas, a una cuadra de Bulevar Pellegrini. Living comedor con piso de pinotea, cocina con comedor diario, dos dormitorios con placard, baño completo y toilette. Patio con deck y parrilla, lavadero cubierto y terraza propia con vista despejada. Muy buen estado, con losa y techos impermeabilizados recientemente. Escritura inmediata. Se puede financiar parte del valor.",
    operation: "sale",
    price: 9_800_000,
    currency: "USD",
    typeSlug: "ph",
    locality: ["Santa Fe", "Santa Fe"],
    address: "Salta 2840",
    geo: { lat: -31.6369, lng: -60.7003 },
    coveredM2: 96,
    totalM2: 135,
    rooms: 4,
    bedrooms: 2,
    bathrooms: 2,
    garages: 1,
    ageYears: 25,
    condition: "good",
    amenities: ["parrilla", "terraza", "jardin", "cochera", "gas-natural", "agua-corriente"],
    featured: false,
    withAgent: true,
    financing: {
      available: true,
      detail: "Anticipo del 50% y saldo en 24 cuotas en dólares, sin interés.",
    },
  },
  {
    key: "local-rosario",
    title: "Local comercial a la calle sobre Córdoba, a metros de peatonal",
    description:
      "Local de 80 m² con vidriera de 6 metros sobre calle Córdoba, en pleno corredor comercial y a una cuadra de la peatonal. Salón a un solo nivel con piso de cemento alisado, depósito, kitchenette y baño con accesibilidad. Instalación eléctrica trifásica, cortina metálica de seguridad y aire acondicionado frío calor. Apto rubros gastronomía liviana, indumentaria o servicios. Alquiler por tres años, con garantía propietaria o seguro de caución.",
    operation: "rent",
    price: 135_000_000,
    currency: "ARS",
    expenses: 12_000_000,
    typeSlug: "local",
    locality: ["Rosario", "Santa Fe"],
    address: "Córdoba 1520",
    geo: { lat: -32.9469, lng: -60.6458 },
    coveredM2: 80,
    totalM2: 92,
    rooms: 2,
    bathrooms: 1,
    garages: 0,
    ageYears: 18,
    condition: "good",
    amenities: ["aire-acondicionado", "seguridad", "gas-natural", "agua-corriente", "cloacas"],
    featured: false,
    withAgent: false,
  },
  {
    key: "lote-alta-gracia",
    title: "Lote de 800 m² con todos los servicios en Alta Gracia",
    description:
      "Terreno llano de 20 por 40 metros en un barrio residencial en crecimiento, a diez minutos del centro de Alta Gracia y de la Estancia Jesuítica. Cuenta con agua corriente, luz, gas natural a pie de lote y calle consolidada. Ideal para construir una vivienda o dos unidades. Frente al norte, con escritura inmediata y libre de deudas. Financiación directa del propietario.",
    operation: "sale",
    price: 4_200_000,
    currency: "USD",
    typeSlug: "terreno",
    locality: ["Alta Gracia", "Córdoba"],
    address: "Pasaje Los Ceibos s/n",
    geo: { lat: -31.6586, lng: -64.4315 },
    totalM2: 800,
    garages: 0,
    amenities: ["gas-natural", "agua-corriente"],
    featured: false,
    withAgent: true,
    financing: {
      available: true,
      detail: "Anticipo de USD 12.000 y 36 cuotas en pesos ajustadas por CAC.",
    },
  },
  {
    key: "oficina-cordoba",
    title: "Oficina de tres ambientes en edificio corporativo del centro",
    description:
      "Oficina de 70 m² en un séptimo piso, con tres ambientes: recepción, dos despachos y sala de reuniones con ventanal. Piso técnico, aire acondicionado split en cada ambiente, cableado estructurado y dos baños. Edificio con seguridad, ascensores de alta velocidad, cochera en subsuelo y recepción. A dos cuadras de Plaza San Martín. Apta profesionales, estudio contable o jurídico, o consultora. Disponible desde el primer día del mes próximo.",
    operation: "rent",
    price: 78_000_000,
    currency: "ARS",
    expenses: 19_000_000,
    typeSlug: "oficina",
    locality: ["Córdoba", "Córdoba"],
    address: "Av. General Paz 150 7°A",
    geo: { lat: -31.4157, lng: -64.1879 },
    coveredM2: 70,
    totalM2: 75,
    rooms: 3,
    bathrooms: 2,
    garages: 1,
    ageYears: 9,
    condition: "excellent",
    amenities: ["aire-acondicionado", "ascensor", "seguridad", "cochera", "apto-profesional"],
    featured: false,
    withAgent: true,
  },
  {
    key: "depto-cerro-de-las-rosas",
    title: "Departamento de tres ambientes con cochera en Cerro de las Rosas",
    description:
      "Departamento de categoría en un octavo piso, al frente y con orientación norte, en el corazón de Cerro de las Rosas. Living comedor con salida a un balcón terraza con parrilla, cocina independiente con lavadero, dos dormitorios con placard (el principal en suite) y toilette de recepción. Cochera cubierta y baulera incluidas. El edificio cuenta con SUM, gimnasio, pileta y seguridad. Muy luminoso y con vista despejada a las sierras. Aceptamos propuestas con financiación.",
    operation: "sale",
    price: 16_500_000,
    currency: "USD",
    expenses: 21_000_000,
    typeSlug: "departamento",
    locality: ["Córdoba", "Córdoba"],
    address: "Av. Rafael Núñez 4120 8°C",
    geo: { lat: -31.3794, lng: -64.2318 },
    coveredM2: 88,
    totalM2: 96,
    rooms: 3,
    bedrooms: 2,
    bathrooms: 3,
    garages: 1,
    ageYears: 6,
    condition: "excellent",
    amenities: [
      "balcon",
      "terraza",
      "parrilla",
      "cochera",
      "ascensor",
      "gimnasio",
      "sum",
      "pileta",
      "seguridad",
      "baulera",
      "aire-acondicionado",
      "calefaccion",
    ],
    featured: true,
    withAgent: false,
    financing: {
      available: true,
      detail: "Anticipo del 40% y 36 cuotas en dólares. Se financia con garantía hipotecaria.",
    },
  },
  {
    key: "casa-funes",
    title: "Casa de tres dormitorios en barrio abierto de Funes",
    description:
      "Casa en dos plantas en un barrio abierto de Funes, a minutos de Rosario por Ruta 9 y cerca de colegios y de la Avenida Santa Fe. Planta baja con living comedor, cocina con desayunador, toilette y lavadero cubierto; en planta alta, tres dormitorios y dos baños. Jardín al frente y al fondo con parrilla, y cochera doble con portón automático. Calefacción por radiadores y aire acondicionado frío calor. Orientación este.",
    operation: "sale",
    price: 23_800_000,
    currency: "USD",
    expenses: 9_500_000,
    typeSlug: "casa",
    locality: ["Funes", "Santa Fe"],
    address: "Los Tulipanes 650",
    geo: { lat: -32.9172, lng: -60.8105 },
    coveredM2: 180,
    totalM2: 420,
    rooms: 5,
    bedrooms: 3,
    bathrooms: 3,
    garages: 2,
    ageYears: 8,
    condition: "excellent",
    amenities: [
      "parrilla",
      "jardin",
      "cochera",
      "seguridad",
      "aire-acondicionado",
      "calefaccion",
      "gas-natural",
      "agua-corriente",
    ],
    featured: false,
    withAgent: true,
  },
  {
    key: "duplex-parana",
    title: "Dúplex de dos dormitorios con patio cerca del Parque Urquiza",
    description:
      "Dúplex a estrenar a cuatro cuadras del Parque Urquiza y de la costanera. Planta baja con living comedor, cocina con barra, toilette y patio con parrilla; planta alta con dos dormitorios con placard y baño completo con bañadera. Cochera descubierta y espacio para bicicletas. Acepta mascotas. Contrato a dos años con actualización cuatrimestral; se pide garantía propietaria o seguro de caución.",
    operation: "rent",
    price: 65_000_000,
    currency: "ARS",
    expenses: 7_000_000,
    typeSlug: "duplex",
    locality: ["Paraná", "Entre Ríos"],
    address: "Laprida 1180",
    geo: { lat: -31.7283, lng: -60.5249 },
    coveredM2: 84,
    totalM2: 110,
    rooms: 4,
    bedrooms: 2,
    bathrooms: 2,
    garages: 1,
    ageYears: 1,
    condition: "new",
    amenities: ["parrilla", "cochera", "acepta-mascotas", "gas-natural", "calefaccion", "jardin"],
    featured: false,
    withAgent: false,
  },
  {
    key: "quinta-carlos-paz",
    title: "Quinta con pileta y parque de media hectárea en Villa Carlos Paz",
    description:
      "Quinta de fin de semana o vivienda permanente sobre un terreno de 5.000 m² totalmente parquizado, con vista a las sierras. Casa principal de tres dormitorios, living con hogar a leña, cocina comedor y galería que rodea la propiedad. Pileta de 10 por 5 con deck y reposeras, quincho con parrilla y horno de barro, y casa de huéspedes independiente. Cochera para tres autos, riego automático y perforación propia. A diez minutos del centro y del lago San Roque. Frente al norte.",
    operation: "sale",
    price: 21_000_000,
    currency: "USD",
    typeSlug: "quinta",
    locality: ["Villa Carlos Paz", "Córdoba"],
    address: "Camino a San Antonio 2300",
    geo: { lat: -31.4118, lng: -64.5062 },
    coveredM2: 210,
    totalM2: 5000,
    rooms: 6,
    bedrooms: 4,
    bathrooms: 3,
    garages: 3,
    ageYears: 15,
    condition: "good",
    amenities: [
      "pileta",
      "quincho",
      "parrilla",
      "cochera",
      "jardin",
      "terraza",
      "calefaccion",
      "acepta-mascotas",
      "agua-corriente",
    ],
    featured: true,
    withAgent: true,
    financing: {
      available: true,
      detail:
        "Anticipo del 60% y saldo en 18 cuotas en dólares. Se acepta vehículo como parte de pago.",
    },
  },
];

/** Cuerpo de `POST /properties` de una publicacion de SmartProp (con los ids del catalogo ya resueltos). */
export function buildPropertyBody(
  prop: SmartpropProperty,
  ids: {
    typeId: string;
    localityId: string;
    amenityIds: readonly string[];
    garageId: string | undefined;
  },
): Record<string, unknown> {
  return {
    propertyTypeId: ids.typeId,
    localityId: ids.localityId,
    address: prop.address,
    geo: prop.geo,
    totalM2: prop.totalM2,
    ...(prop.coveredM2 === undefined ? {} : { coveredM2: prop.coveredM2 }),
    ...(prop.rooms === undefined ? {} : { rooms: prop.rooms }),
    ...(prop.bedrooms === undefined ? {} : { bedrooms: prop.bedrooms }),
    ...(prop.bathrooms === undefined ? {} : { bathrooms: prop.bathrooms }),
    ...(prop.ageYears === undefined ? {} : { ageYears: prop.ageYears }),
    ...(prop.condition === undefined ? {} : { condition: prop.condition }),
    amenityIds: ids.amenityIds,
    ...(ids.garageId
      ? { roomDetails: [{ roomTypeId: ids.garageId, quantity: prop.garages }] }
      : {}),
  };
}

/** Cuerpo de `POST /listings` de una publicacion de SmartProp. */
export function buildListingBody(
  prop: SmartpropProperty,
  propertyId: string,
  agentId: string,
): Record<string, unknown> {
  return {
    propertyId,
    operation: prop.operation,
    priceCurrency: prop.currency,
    priceAmount: prop.price,
    priceVisible: true,
    ...(prop.expenses === undefined ? {} : { expensesAmountArs: prop.expenses }),
    ...(prop.featured ? { isFeatured: true } : {}),
    ...(prop.withAgent ? { agentId } : {}),
    // TODO(D32): ACTIVAR AQUI cuando la API acepte la financiacion (hoy un campo desconocido haria fallar el alta).
    // Los datos de cada publicacion ya estan en `financing`. Descomentar:
    // ...(prop.financing
    //   ? { financingAvailable: true, financingDetail: prop.financing.detail }
    //   : { financingAvailable: false }),
    translations: [{ locale: "es", title: prop.title, description: prop.description }],
  };
}
