/**
 * D37 · Fotos de las 10 publicaciones de la inmobiliaria de prueba «SmartProp» y sus creditos.
 *
 * Todas son de Unsplash y se usan bajo la Unsplash License (uso libre, incluso comercial, sin obligacion de atribuir;
 * https://unsplash.com/license). Los creditos se dejan igual por cortesia y para poder rastrear cada archivo. Solo para
 * la demo local: no se usan en produccion.
 *
 * `id` es el identificador de la imagen en `images.unsplash.com` (`photo-<id>`) y `page` el enlace de su pagina con el
 * autor. La demo descarga cada una (1600 px de ancho, calidad 80, JPEG) a `scripts/demo/.state/photos/` (ignorado por
 * git) y la sube a Cloudinary por la firma de la API, igual que cualquier foto del panel. Si una URL deja de responder,
 * se reemplaza aca por otra de Unsplash: no se inventan fotos.
 */
export interface DemoPhoto {
  /** Sufijo del id de la imagen: `https://images.unsplash.com/photo-<id>`. */
  id: string;
  author: string;
  /** Pagina de la foto en Unsplash (autor, licencia). */
  page: string;
  /** Texto alternativo en espanol (la primera foto de cada publicacion lo exige para publicar). */
  alt: string;
}

const unsplash = (shortId: string): string => `https://unsplash.com/photos/${shortId}`;

export type SmartpropPropertyKey =
  | "depto-nueva-cordoba"
  | "casa-villa-allende"
  | "ph-santa-fe"
  | "local-rosario"
  | "lote-alta-gracia"
  | "oficina-cordoba"
  | "depto-cerro-de-las-rosas"
  | "casa-funes"
  | "duplex-parana"
  | "quinta-carlos-paz";

export const SMARTPROP_PHOTOS: Record<SmartpropPropertyKey, readonly DemoPhoto[]> = {
  "depto-nueva-cordoba": [
    {
      id: "1583847268964-b28dc8f51f92",
      author: "Minh Pham",
      page: unsplash("OtXADkUh3-I"),
      alt: "Living luminoso con sillón gris y ventanal",
    },
    {
      id: "1759691555285-74005fcf3ddf",
      author: "Raphael (Ajani Kamali Akio)",
      page: unsplash("harmkQ-37kk"),
      alt: "Living comedor con balcón y mucha luz natural",
    },
    {
      id: "1630699375019-c334927264df",
      author: "Point3D Commercial Imaging Ltd.",
      page: unsplash("0jmXOqUhpTQ"),
      alt: "Dormitorio con cama doble y ventana",
    },
    {
      id: "1484154218962-a197022b5858",
      author: "Naomi Hébert",
      page: unsplash("MP0bgaS_d1c"),
      alt: "Cocina equipada con heladera y mesada",
    },
    {
      id: "1584622650111-993a426fbf0a",
      author: "Lotus Design N Print",
      page: unsplash("g51F6-WYzyU"),
      alt: "Baño completo con ducha con mampara",
    },
  ],
  "casa-villa-allende": [
    {
      id: "1600596542815-ffad4c1539a9",
      author: "Frames For Your Heart",
      page: unsplash("mR1CIDduGLc"),
      alt: "Frente de la casa con pileta y terraza",
    },
    {
      id: "1602343168117-bb8ffe3e2e9f",
      author: "Alejandra Cifre González",
      page: unsplash("ylyn5r4vxcA"),
      alt: "Casa de dos plantas con galería sobre la pileta",
    },
    {
      id: "1758448511322-8bfc73daf606",
      author: "Aalo Lens",
      page: unsplash("yxO8YG082v8"),
      alt: "Living con sillón esquinero y gran ventanal",
    },
    {
      id: "1507089947368-19c1da9775ae",
      author: "Aaron Huber",
      page: unsplash("G7sE2S4Lab4"),
      alt: "Cocina blanca integrada al comedor",
    },
    {
      id: "1612320582827-a95ab2596dbc",
      author: "Huy Nguyen",
      page: unsplash("G-4ZEoftr-0"),
      alt: "Dormitorio principal con cama king",
    },
    {
      id: "1711114435495-76503f9f3181",
      author: "Zoshua Colah",
      page: unsplash("8iDCMnD8mMk"),
      alt: "Pileta con solárium junto a la casa",
    },
  ],
  "ph-santa-fe": [
    {
      id: "1523217582562-09d0def993a6",
      author: "Pixasquare",
      page: unsplash("4ojhpgKpS68"),
      alt: "Frente blanco del PH con jardín",
    },
    {
      id: "1719324923613-ff0884b031ed",
      author: "Tile Merchant Ireland",
      page: unsplash("hMnON34Y-yo"),
      alt: "Patio con deck, mesa y reposeras",
    },
    {
      id: "1612419299101-6c294dc2901d",
      author: "Huy Nguyen",
      page: unsplash("QGxBeUDkeWk"),
      alt: "Living con sillón y mesa ratona",
    },
    {
      id: "1600489000022-c2086d79f9d4",
      author: "Collov Home Design",
      page: unsplash("-aDGbdTsBZg"),
      alt: "Cocina con alacenas blancas y mesada",
    },
    {
      id: "1649068559107-e5d936141e44",
      author: "Andrew Kayani",
      page: unsplash("7wEy-0AHgeQ"),
      alt: "Dormitorio junto a la ventana",
    },
  ],
  "local-rosario": [
    {
      id: "1783987597078-84d5ac51d518",
      author: "ULISES RAMIREZ",
      page: unsplash("aGgmKntVLJQ"),
      alt: "Salón comercial vacío con piso alisado y techo a la vista",
    },
    {
      id: "1771033834141-023d630b3965",
      author: "Zooey Li",
      page: unsplash("lkDZJL5psKU"),
      alt: "Local con exhibidores y góndolas",
    },
    {
      id: "1759050486852-fdfe2fdc7bea",
      author: "Johan Mouchet",
      page: unsplash("UFKSVy6zpSE"),
      alt: "Local con vidriera y techo de madera",
    },
    {
      id: "1793172467302-bbe08880b883",
      author: "Amanda D'souza",
      page: unsplash("HqQ-uE4iHwo"),
      alt: "Local de indumentaria con maniquíes",
    },
    {
      id: "1777628530456-bb93d3a03faf",
      author: "Bayu Syaits",
      page: unsplash("y5vzB7nisbk"),
      alt: "Salón de ventas con percheros",
    },
  ],
  "lote-alta-gracia": [
    {
      id: "1777268209440-296c2bb6facf",
      author: "Fotografías inmobiliarias",
      page: unsplash("Qal7KiJ-ErQ"),
      alt: "Vista aérea del lote con arboleda y calle",
    },
    {
      id: "1723705510520-a28ea4e67636",
      author: "Bernd Dittrich",
      page: unsplash("7fQwXbLZXf0"),
      alt: "Terreno parejo con pasto y árboles",
    },
    {
      id: "1778892269868-c16a529bd7b4",
      author: "Lucas Raganhan",
      page: unsplash("zp1SPUdvpI0"),
      alt: "Lote despejado con vista a las sierras",
    },
    {
      id: "1747188600523-8a0637281b65",
      author: "Joel Heaps",
      page: unsplash("ntzeoB5MK6c"),
      alt: "Terreno llano y amplio",
    },
    {
      id: "1763377284012-2f3b7feb5b29",
      author: "Low Angle",
      page: unsplash("QKSdzldhnoQ"),
      alt: "Lote con cerco perimetral al atardecer",
    },
  ],
  "oficina-cordoba": [
    {
      id: "1542089363-bba089ffaa25",
      author: "S O C I A L . C U T",
      page: unsplash("EwQhB7yNGOU"),
      alt: "Oficina luminosa con mesa de reuniones",
    },
    {
      id: "1700809888987-cf2b29ecbd2c",
      author: "Declan Sun",
      page: unsplash("fftMS_6sRHo"),
      alt: "Oficina con boxes y planta",
    },
    {
      id: "1720139290958-d8676702c3ed",
      author: "nrd",
      page: unsplash("DeDWCcLUHSs"),
      alt: "Sala de trabajo con mesa larga",
    },
    {
      id: "1700809887584-0798672b1d48",
      author: "Declan Sun",
      page: unsplash("HYYHvBsZOfU"),
      alt: "Puestos de trabajo junto a la ventana",
    },
    {
      id: "1643267514395-b36b3f7e8281",
      author: "Don Kaveen",
      page: unsplash("p2u7eu00DCA"),
      alt: "Escritorio individual con vista exterior",
    },
  ],
  "depto-cerro-de-las-rosas": [
    {
      id: "1619994121345-b61cd610c5a6",
      author: "Hebert Marchesi",
      page: unsplash("kKh9J8-UND4"),
      alt: "Frente del edificio con balcones",
    },
    {
      id: "1665249934445-1de680641f50",
      author: "Danilo Rios",
      page: unsplash("AgK_XAqSbfk"),
      alt: "Living soleado con balcón",
    },
    {
      id: "1776363116182-51694a04a1d5",
      author: "Aalo Lens",
      page: unsplash("iqGUN6GIl78"),
      alt: "Balcón terraza con vista a la ciudad",
    },
    {
      id: "1588854337236-6889d631faa8",
      author: "Lotus Design N Print",
      page: unsplash("oCw5_evbWyI"),
      alt: "Cocina con mesada de mármol",
    },
    {
      id: "1612320743558-020669ff20e8",
      author: "Huy Nguyen",
      page: unsplash("mVLMZiILyxM"),
      alt: "Dormitorio principal con televisor",
    },
    {
      id: "1620626011761-996317b8d101",
      author: "Steven Ungermann",
      page: unsplash("Aac7IlKnYX8"),
      alt: "Baño con bañera y vanitory",
    },
  ],
  "casa-funes": [
    {
      id: "1605276374104-dee2a0ed3cd6",
      author: "Dillon Kydd",
      page: unsplash("XGvwt544g8k"),
      alt: "Frente de la casa con cochera doble",
    },
    {
      id: "1600493505873-cddd69453072",
      author: "Collov Home Design",
      page: unsplash("SrioT6tdWII"),
      alt: "Living con sillón y mesa ratona de madera",
    },
    {
      id: "1588854337221-4cf9fa96059c",
      author: "Lotus Design N Print",
      page: unsplash("UDDULE_eIBY"),
      alt: "Cocina con alacenas blancas y desayunador",
    },
    {
      id: "1630699293259-0b6c08606c62",
      author: "Point3D Commercial Imaging Ltd.",
      page: unsplash("8w2sdG9eAVY"),
      alt: "Dormitorio con vestidor y baño en suite",
    },
    {
      id: "1763485956310-55f3c0e822d5",
      author: "Peter Muniz",
      page: unsplash("9OKuf13OidA"),
      alt: "Baño con vanitory de madera",
    },
  ],
  "duplex-parana": [
    {
      id: "1628624747186-a941c476b7ef",
      author: "Zac Gudakov",
      page: unsplash("wwqZ8CM21gg"),
      alt: "Frente del dúplex sobre la vereda arbolada",
    },
    {
      id: "1613575831056-0acd5da8f085",
      author: "Med Badr Chemmaoui",
      page: unsplash("xtDpXi_a-YQ"),
      alt: "Living con zona de trabajo y ventanal",
    },
    {
      id: "1617228069096-4638a7ffc906",
      author: "Cat Han",
      page: unsplash("VgyN_CWXQVM"),
      alt: "Cocina con isla y gran ventana",
    },
    {
      id: "1560448075-57d0285fc59b",
      author: "Francesca Tosolini",
      page: unsplash("Sh22mtTd2GA"),
      alt: "Dormitorio con mesas de luz",
    },
    {
      id: "1733426107854-ee00a25d72a7",
      author: "Murad Kerimli",
      page: unsplash("N03PjHWOEFA"),
      alt: "Baño con bañera y ventana",
    },
  ],
  "quinta-carlos-paz": [
    {
      id: "1583608205776-bfd35f0d9f83",
      author: "Sieuwert Otterloo",
      page: unsplash("aren8nutd1Q"),
      alt: "Casa de la quinta con galería y parque",
    },
    {
      id: "1570129477492-45c003edd2be",
      author: "todd kent",
      page: unsplash("178j8tJrNlc"),
      alt: "Casa principal con parque parquizado",
    },
    {
      id: "1711114378532-bab7d55311f3",
      author: "Zoshua Colah",
      page: unsplash("U7riPss-YD0"),
      alt: "Pileta con reposeras",
    },
    {
      id: "1719324924230-63781a3f18b9",
      author: "Tile Merchant Ireland",
      page: unsplash("wd3L9AMXcUU"),
      alt: "Patio con mesa, sillones y parrilla",
    },
    {
      id: "1544984243-ec57ea16fe25",
      author: "Roberto Nickson",
      page: unsplash("so3wgJLwDxo"),
      alt: "Pileta con deck al atardecer",
    },
  ],
};

/** URL de descarga: 1600 px de ancho maximo y calidad 80 por defecto, JPEG (sin `auto=format`: el cache local es siempre JPEG). */
export const photoUrl = (photo: DemoPhoto, width = 1600, quality = 80): string =>
  `https://images.unsplash.com/photo-${photo.id}?w=${String(width)}&q=${String(quality)}&fm=jpg&fit=max`;

export const PHOTO_MAX_BYTES = 600 * 1024;
