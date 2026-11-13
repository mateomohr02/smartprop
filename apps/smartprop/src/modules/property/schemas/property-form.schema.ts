import { CreatePropertySchema, type PropertyDto } from "@smartprop/shared";
import { z } from "zod";

/**
 * Valores del formulario del paso 1 (inmueble). Todo es texto o booleano porque asi trabajan los inputs; el
 * esquema los convierte al cuerpo de la API y lo valida con `CreatePropertySchema` de `packages/shared`
 * (la misma validacion que repite la API). Los nombres de campo coinciden con los del cuerpo para que los
 * errores de la API caigan en el campo correcto.
 */
export const PropertyFormSchema = z.object({
  propertyTypeId: z.string(),
  localityId: z.string(),
  neighborhoodId: z.string(),
  address: z.string(),
  geo: z.object({ lat: z.string(), lng: z.string() }),
  showExactLocation: z.boolean(),
  coveredM2: z.string(),
  totalM2: z.string(),
  rooms: z.string(),
  bedrooms: z.string(),
  bathrooms: z.string(),
  ageYears: z.string(),
  condition: z.string(),
  amenityIds: z.array(z.string()),
  roomDetails: z.array(z.object({ roomTypeId: z.string(), quantity: z.string() })),
});
export type PropertyFormValues = z.infer<typeof PropertyFormSchema>;

const NUMBER_TEXT = /^\d+$/;

function whole(
  text: string,
  path: (string | number)[],
  ctx: z.RefinementCtx,
  label: string,
): number | null {
  const value = text.trim();
  if (value === "") return null;
  if (!NUMBER_TEXT.test(value)) {
    ctx.addIssue({ code: "custom", path, message: `${label} debe ser un número entero` });
    return null;
  }
  return Number(value);
}

function coordinate(text: string): number | null {
  const value = text.trim().replace(",", ".");
  if (value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/** Formulario -> cuerpo de `POST/PUT /properties` (sin validar contra el schema compartido). */
export function toPropertyPayload(values: PropertyFormValues, ctx: z.RefinementCtx): unknown {
  const lat = coordinate(values.geo.lat);
  const lng = coordinate(values.geo.lng);
  let geo: { lat: number; lng: number } | null = null;
  if (lat === null && lng === null) {
    geo = null;
  } else if (lat === null || lng === null || Number.isNaN(lat) || Number.isNaN(lng)) {
    const path = Number.isNaN(lat) || lat === null ? ["geo", "lat"] : ["geo", "lng"];
    ctx.addIssue({
      code: "custom",
      path,
      message:
        "Cargá la latitud y la longitud como números (por ejemplo -32,03), o dejá las dos vacías",
    });
  } else {
    geo = { lat, lng };
  }

  if (values.propertyTypeId === "") {
    ctx.addIssue({
      code: "custom",
      path: ["propertyTypeId"],
      message: "Elegí el tipo de inmueble",
    });
  }

  return {
    propertyTypeId: values.propertyTypeId,
    localityId: values.localityId === "" ? null : values.localityId,
    neighborhoodId: values.neighborhoodId === "" ? null : values.neighborhoodId,
    address: values.address,
    geo,
    showExactLocation: values.showExactLocation,
    coveredM2: whole(values.coveredM2, ["coveredM2"], ctx, "La superficie cubierta"),
    totalM2: whole(values.totalM2, ["totalM2"], ctx, "La superficie total"),
    rooms: whole(values.rooms, ["rooms"], ctx, "La cantidad de ambientes"),
    bedrooms: whole(values.bedrooms, ["bedrooms"], ctx, "La cantidad de dormitorios"),
    bathrooms: whole(values.bathrooms, ["bathrooms"], ctx, "La cantidad de baños"),
    ageYears: whole(values.ageYears, ["ageYears"], ctx, "La antigüedad"),
    condition: values.condition === "" ? null : values.condition,
    amenityIds: values.amenityIds,
    roomDetails: values.roomDetails.map((room, index) => ({
      roomTypeId: room.roomTypeId,
      quantity: whole(room.quantity, ["roomDetails", index, "quantity"], ctx, "La cantidad") ?? 0,
    })),
  };
}

/**
 * Esquema que usa React Hook Form: valida el texto, arma el cuerpo y lo valida con `CreatePropertySchema`
 * (que es igual a `UpdatePropertySchema`: el PUT reemplaza el inmueble completo). Los errores de las dos
 * etapas salen juntos, para que la persona vea todo lo que falta de una vez.
 */
export const PropertyFormResolverSchema = PropertyFormSchema.transform((values, ctx) => {
  const before = ctx.issues.length;
  const payload = toPropertyPayload(values, ctx);
  const parsed = CreatePropertySchema.safeParse(payload);
  if (parsed.success) return ctx.issues.length === before ? parsed.data : z.NEVER;
  for (const issue of parsed.error.issues) {
    const known = ctx.issues.some((added) => samePath(added.path, issue.path));
    if (!known) ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
  }
  return z.NEVER;
});

function samePath(a: readonly PropertyKey[] | undefined, b: readonly PropertyKey[]): boolean {
  return a !== undefined && a.length === b.length && a.every((part, index) => part === b[index]);
}

export function emptyPropertyForm(): PropertyFormValues {
  return {
    propertyTypeId: "",
    localityId: "",
    neighborhoodId: "",
    address: "",
    geo: { lat: "", lng: "" },
    showExactLocation: false,
    coveredM2: "",
    totalM2: "",
    rooms: "",
    bedrooms: "",
    bathrooms: "",
    ageYears: "",
    condition: "",
    amenityIds: [],
    roomDetails: [],
  };
}

const text = (value: number | null): string => (value === null ? "" : String(value));

/** `PropertyDto` -> valores del formulario. */
export function propertyToForm(property: PropertyDto | null): PropertyFormValues {
  if (property === null) return emptyPropertyForm();
  return {
    propertyTypeId: property.propertyType.id,
    localityId: property.locality?.id ?? "",
    neighborhoodId: property.neighborhood?.id ?? "",
    address: property.address,
    geo: {
      lat: property.geo === null ? "" : String(property.geo.lat),
      lng: property.geo === null ? "" : String(property.geo.lng),
    },
    showExactLocation: property.showExactLocation,
    coveredM2: text(property.coveredM2),
    totalM2: text(property.totalM2),
    rooms: text(property.rooms),
    bedrooms: text(property.bedrooms),
    bathrooms: text(property.bathrooms),
    ageYears: text(property.ageYears),
    condition: property.condition ?? "",
    amenityIds: property.amenities.map((amenity) => amenity.id),
    roomDetails: property.roomDetails.map((room) => ({
      roomTypeId: room.roomType.id,
      quantity: String(room.quantity),
    })),
  };
}
