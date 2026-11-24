import type { DemoPhoto } from "./smartprop-photos.js";

/**
 * D44 · Fotos de las 20 publicaciones de las dos inmobiliarias de demo nuevas («Costa Norte Propiedades» y «Altos del
 * Valle») y sus creditos. Mismo criterio que `smartprop-photos.ts` (D37): todas son de Unsplash, bajo la Unsplash License
 * (uso libre, incluso comercial, sin obligacion de atribuir; https://unsplash.com/license). Los creditos se dejan por
 * cortesia y para rastrear cada archivo. Ninguna se repite con las de SmartProp ni entre las dos inmobiliarias.
 *
 * Se descargan y suben igual que las de SmartProp (`cachePhoto`, subida firmada por la API al Cloudinary de la demo bajo
 * `smartprop/<tenantId>/`). Si una URL deja de responder se reemplaza aca por otra de Unsplash: no se inventan fotos.
 * Los textos alternativos describen lo que se ve y no afirman nada sobre el lugar.
 */
const unsplash = (shortId: string): string => `https://unsplash.com/photos/${shortId}`;

/** Foto con el id de la imagen (`photo-<id>`), el id corto de su pagina en Unsplash, el autor y el texto alternativo. */
const photo = (id: string, shortId: string, author: string, alt: string): DemoPhoto => ({
  id,
  author,
  page: unsplash(shortId),
  alt,
});

export type CostaNortePropertyKey =
  | "casa-gualeguaychu"
  | "depto-victoria"
  | "casa-concepcion"
  | "loft-rosario"
  | "local-colon"
  | "terreno-rincon"
  | "depto-rosario-torre"
  | "ph-santo-tome"
  | "quinta-roldan"
  | "oficina-parana";

export type AltosPropertyKey =
  | "casa-mendiolaza"
  | "cabana-villa-general-belgrano"
  | "depto-cosquin"
  | "lote-la-falda"
  | "casa-mina-clavero"
  | "local-alta-gracia"
  | "oficina-carlos-paz"
  | "depto-villa-allende"
  | "duplex-rio-ceballos"
  | "casa-tanti";

export const COSTA_NORTE_PHOTOS: Record<CostaNortePropertyKey, readonly DemoPhoto[]> = {
  "casa-gualeguaychu": [
    photo(
      "1613977257365-aaae5a9817ff",
      "y3_AHHrxUBY",
      "John Fornander",
      "Casa blanca de líneas rectas con pileta y deck",
    ),
    photo(
      "1564013799919-ab600027ffc6",
      "g39p1kDjvSY",
      "Wes Fischer",
      "Casa de dos plantas con galería, palmeras y pileta en el jardín",
    ),
    photo(
      "1760067537640-6ffab10b27d2",
      "xtFFdRfyK4I",
      "Alef Morais",
      "Pileta con reposeras y sombrilla frente a la casa",
    ),
    photo(
      "1774199496664-a9690967be5a",
      "IE0m2PUI4Fg",
      "Clay Banks",
      "Living con hogar y grandes ventanales con marcos de madera",
    ),
  ],
  "depto-victoria": [
    photo(
      "1693098243367-93320637839e",
      "FqiuKoIAJkc",
      "Zane Winter",
      "Balcón con mesa y sillas y vista al agua",
    ),
    photo(
      "1785962019598-2c71b10357b9",
      "0WLoaBT7-3Q",
      "Sebastian Schuster",
      "Living de doble altura con grandes ventanas y balcón",
    ),
    photo(
      "1770414173168-f6c666501225",
      "d6jN8t0GUF4",
      "amelia elite",
      "Dormitorio luminoso con cama doble y postigos",
    ),
    photo(
      "1689717887631-088197cdc2ca",
      "ZGMeWNJJlAs",
      "imren tutuncu",
      "Balcón con baranda blanca y vista abierta",
    ),
  ],
  "casa-concepcion": [
    photo(
      "1783066232742-6c040bd189a7",
      "gapSKs81hT0",
      "T",
      "Casa de ladrillo a la vista con jardín en terrazas junto al río",
    ),
    photo(
      "1573607445159-e9a7f2a0f1e4",
      "TEroGAGMJzM",
      "Milly Vueti",
      "Costa tranquila con casas reflejadas en el agua",
    ),
    photo(
      "1609634927333-e33c70f0b7ec",
      "E5bHWH6o4rw",
      "Hao Dong",
      "Hilera de casas blancas y de ladrillo frente al río",
    ),
  ],
  "loft-rosario": [
    photo(
      "1505873242700-f289a29e1e0f",
      "s95oB2n9jng",
      "Aaron Huber",
      "Loft amplio con entrepiso, comedor y cocina integrada",
    ),
    photo(
      "1783990349147-906f62b882c1",
      "tqCfLSHgaIo",
      "ULISES RAMIREZ",
      "Planta abierta con escalera metálica, comedor y ventanales",
    ),
    photo(
      "1783990350684-71c38af04a8a",
      "zwlrY92gAfw",
      "ULISES RAMIREZ",
      "Dormitorio con sombras de celosía y escalera",
    ),
  ],
  "local-colon": [
    photo(
      "1786609900261-2779385423ac",
      "rCjyKfEfqaM",
      "ryan mayes",
      "Mesas y sillas de café al aire libre junto a un edificio con jardín",
    ),
    photo(
      "1777305218720-5535cf41c0e5",
      "m6nMnwppvh4",
      "Alvaro Riestra",
      "Terraza con mesa, sillas y sombrilla rodeada de vegetación",
    ),
    photo(
      "1769184617504-be7e08f3a8b3",
      "BjwlWJB7yLg",
      "Skyler Smith",
      "Patio cubierto con luces colgantes y plantas",
    ),
    photo(
      "1777136977034-71cbc026c9b1",
      "hljsm19I4Ps",
      "Tim Ziegelbaum",
      "Interior del local con exhibidores y ropa",
    ),
  ],
  "terreno-rincon": [
    photo(
      "1715345312087-9460c9f5ea0d",
      "w3b5mXzEM8w",
      "Alexey Golubev",
      "Terreno llano cubierto de pasto bajo un cielo azul",
    ),
    photo(
      "1599809563132-4b678fb6f611",
      "LILMme-32xk",
      "Valentin Salja",
      "Campo abierto con cielo con nubes",
    ),
    photo(
      "1794664582619-65da91903e92",
      "OrTaZF98cKs",
      "Andrew Swarga",
      "Camino asfaltado junto a un lote verde al atardecer",
    ),
  ],
  "depto-rosario-torre": [
    photo(
      "1624204386084-dd8c05e32226",
      "4453DIQWtsQ",
      "Tobias Wilden",
      "Torre de departamentos con balcones de vidrio al atardecer",
    ),
    photo(
      "1775733924031-521cd86c69cc",
      "otrBpvmVmNk",
      "Aalo Lens",
      "Edificio con balcones y vegetación visto desde abajo",
    ),
    photo(
      "1616594039964-ae9021a400a0",
      "RUvW1KGD9a4",
      "Spacejoy",
      "Dormitorio con cama tapizada, araña dorada y ventanales",
    ),
    photo(
      "1772016127953-19bb88908950",
      "Sfz7eEMpR7s",
      "Smart Renovations",
      "Cocina moderna con isla y banquetas",
    ),
  ],
  "ph-santo-tome": [
    photo(
      "1782061817947-f1bf3c0a7e0e",
      "UL0Ipw4whr0",
      "Konrad Nowacki",
      "Frente de ladrillo con escalera y puerta oscura",
    ),
    photo(
      "1711098256574-7b497260cdc9",
      "ebrpvrJQu-0",
      "Elise Brown",
      "Patio embaldosado con mesa y sillas frente a la casa",
    ),
    photo(
      "1778487413263-f16954bacef1",
      "TvY1bdPKgHU",
      "Margo Evardson",
      "Cocina con muebles de madera y gran ventana",
    ),
    photo(
      "1615874959474-d609969a20ed",
      "nEtpvJjnPVo",
      "Spacejoy",
      "Dormitorio con ropa de cama blanca y gris",
    ),
  ],
  "quinta-roldan": [
    photo(
      "1782589326308-d38162051bdf",
      "g2D2Jia8bN0",
      "Chloe",
      "Galería de jardín con la casa entre la vegetación",
    ),
    photo(
      "1566675598707-386d307f2218",
      "ORxOBylmnzk",
      "Renato Trentin",
      "Patio con plantas y macetas frente a la casa",
    ),
    photo(
      "1789835015204-4cc234299c91",
      "WcrD7Wyzzs4",
      "Thamy N.",
      "Casa de madera con galería y cortinas blancas",
    ),
    photo(
      "1758279745629-631607131fb2",
      "El-r78XpmrA",
      "Annie Spratt",
      "Patio de piedra y jardín con la casa al fondo, vistos desde una ventana",
    ),
  ],
  "oficina-parana": [
    photo(
      "1768836180167-6d4a25c421b2",
      "6fA3wftnmGc",
      "insung yoon",
      "Oficina con luz cálida y sillas de madera",
    ),
    photo(
      "1765371514743-45bd8e6c0a28",
      "B74lBYC3PXI",
      "Caroline Badran",
      "Oficina con paredes de vidrio y plantas",
    ),
    photo(
      "1774953037913-af0cf688491a",
      "QVVHV24DA_o",
      "Aalo Lens",
      "Sala de espera con sillones contemporáneos",
    ),
  ],
};

export const ALTOS_PHOTOS: Record<AltosPropertyKey, readonly DemoPhoto[]> = {
  "casa-mendiolaza": [
    photo(
      "1758448756207-54505680d130",
      "eWOgoFHlE8g",
      "Aalo Lens",
      "Casa moderna de grandes ventanales con jardín",
    ),
    photo(
      "1756706718604-ef4af3970e33",
      "F-slnkFvcag",
      "POOJAN THANEKAR",
      "Casa de hormigón y madera rodeada de árboles",
    ),
    photo(
      "1787088988806-7ec503692b85",
      "sh2gc8APbEk",
      "João Emanuel",
      "Casa de planta abierta con pared de piedra frente a un parque verde",
    ),
    photo(
      "1758565811176-ccd94357a844",
      "12WFO8yWrsw",
      "Caroline Badran",
      "Living con ventanales y vista a la naturaleza",
    ),
  ],
  "cabana-villa-general-belgrano": [
    photo(
      "1583878594798-c31409c8ab4a",
      "hUUIPXXMTeM",
      "Matthew Sichkaruk",
      "Cabaña de madera junto a un lago, con árboles y montañas",
    ),
    photo(
      "1570793005386-840846445fed",
      "ajqDp29Pz7M",
      "Zachary Kyra-Derksen",
      "Cabaña de troncos entre árboles",
    ),
    photo(
      "1551648746-d158bcd704e7",
      "83zPlx177kk",
      "David Dvořáček",
      "Cabaña de madera al pie de la montaña",
    ),
    photo(
      "1475087542963-13ab5e611954",
      "18joWFjUhKw",
      "Mike Petrucci",
      "Cabaña de madera en un valle verde con montañas",
    ),
  ],
  "depto-cosquin": [
    photo(
      "1585128792020-803d29415281",
      "aX1TTOuq83M",
      "Julia",
      "Living minimalista con aparador de madera y sillón",
    ),
    photo(
      "1773579223066-4b54a17ec8cc",
      "7y0DGa1vlXQ",
      "Clay Banks",
      "Cocina blanca con isla y electrodomésticos de acero",
    ),
    photo(
      "1595526114035-0d45ed16cfbf",
      "8qNuR1lIv_k",
      "Lotus Design N Print",
      "Dormitorio blanco con ropa de cama clara",
    ),
    photo(
      "1763485956292-7b9bed7b3c10",
      "asgkXxIQrPU",
      "Peter Muniz",
      "Baño con mesada de madera y revestimiento de piedra",
    ),
  ],
  "lote-la-falda": [
    photo(
      "1651769005074-2ef5c6f74276",
      "ImYFLuZljdE",
      "Thuy",
      "Terreno amplio y llano bajo un cielo nublado",
    ),
    photo(
      "1745757392529-c04da3b8a116",
      "btymU4qcgug",
      "Danil Zakhvatkin",
      "Lote de tierra labrada bajo un cielo azul",
    ),
    photo(
      "1586803555480-d98e84e39cf2",
      "hnA2FdyqrXk",
      "Ali Köse",
      "Lote de pasto con edificios a lo lejos",
    ),
  ],
  "casa-mina-clavero": [
    photo(
      "1580587771525-78b9dba3b914",
      "_TPTXZd9mOo",
      "Ярослав Алексеенко",
      "Casa moderna de dos plantas con pileta",
    ),
    photo(
      "1628012209120-d9db7abf7eab",
      "P21wf6KAykw",
      "Felix",
      "Casa de volúmenes blancos bajo un cielo azul",
    ),
    photo(
      "1706808849777-96e0d7be3bb7",
      "URD4NdWyd60",
      "Salman Saqib",
      "Casa de madera y hormigón con gran jardín al frente",
    ),
  ],
  "local-alta-gracia": [
    photo(
      "1785741393025-d6b6ba1d1eee",
      "Hafhe2KkG-E",
      "Declan Sun",
      "Local amplio con columnas y claraboya circular",
    ),
    photo(
      "1777895610711-0a51df074e41",
      "VAqZ_VNr7ww",
      "Declan Sun",
      "Interior de un local con exhibición de ropa",
    ),
    photo(
      "1764795850238-7a024db5e3ee",
      "CUxuy9UmFIo",
      "Cova Software",
      "Local con vitrinas e iluminación colgante",
    ),
  ],
  "oficina-carlos-paz": [
    photo(
      "1497366811353-6870744d04b2",
      "eHD8Y1Znfpk",
      "Nastuh Abootalebi",
      "Sala de reuniones con mesa y sillas y ventanales",
    ),
    photo(
      "1497215728101-856f4ea42174",
      "VWcPlbHglYc",
      "Alesia Kazantceva",
      "Escritorio de madera con notebook junto a la ventana",
    ),
    photo(
      "1604328698692-f76ea9498e76",
      "p_kICQCOM4s",
      "Copernico",
      "Espacio de trabajo luminoso con plantas y sillones",
    ),
  ],
  "depto-villa-allende": [
    photo(
      "1631679706909-1844bbd07221",
      "c0JoR_-2x3E",
      "Spacejoy",
      "Living con sillón claro, espejo y decoración",
    ),
    photo(
      "1590474504715-91ae491e4938",
      "Nlc_YJsNiog",
      "Callum Hill",
      "Cocina de muebles blancos junto a la ventana",
    ),
    photo(
      "1616486029423-aaa4789e8c9a",
      "XM-miHibz64",
      "Spacejoy",
      "Dormitorio con banco de cuero y obras de arte",
    ),
    photo(
      "1598232973707-41b8faa2592c",
      "01W8tMP1SoM",
      "Joan Tran",
      "Frente del edificio blanco bajo el cielo",
    ),
  ],
  "duplex-rio-ceballos": [
    photo(
      "1781264896316-f47aef24272d",
      "IWws4G_uqWo",
      "ARRHEN FEJOKWU",
      "Casa de varios niveles con garaje y jardín",
    ),
    photo(
      "1610276173132-c47d148ab626",
      "gijwI4X-7ig",
      "Simona Sergi",
      "Cocina blanca con mesada y bajo mesada",
    ),
    photo(
      "1768487422639-7ba3900d0f02",
      "SpDKzy83DmY",
      "Clay Banks",
      "Dormitorio amplio con hogar y cama grande",
    ),
  ],
  "casa-tanti": [
    photo(
      "1706808849780-7a04fbac83ef",
      "WaC-JFfF21M",
      "Salman Saqib",
      "Casa moderna con pileta y reposeras",
    ),
    photo(
      "1536745511564-a5fa6e596e7b",
      "kOYh8C_xLUQ",
      "Adheesha Paranagama",
      "Pileta con dos reposeras entre árboles",
    ),
    photo(
      "1769502963760-ea942f2d1fe7",
      "A_wtr2aBmDo",
      "sozina hope",
      "Mesa con sillas y sombrilla junto a la pileta",
    ),
  ],
};
