import { z } from "zod";
import { EmailSchema } from "../../common/email.schema.js";
import { paginationShape, searchTextSchema, queryBoolean } from "../../common/pagination.schema.js";
import { RawPhoneSchema } from "../../common/phone.schema.js";
import { CONTROL_CHARS, blankToUndefined } from "../../common/text.schema.js";
import {
  PERSON_ROLES,
  PersonDocumentTypeSchema,
  PersonKindSchema,
  PersonRoleSchema,
  type PersonDocumentType,
} from "../../enums/management/person.enums.js";
import { CBU_ALIAS_PATTERN, normalizeCbu, normalizePersonDocument } from "./identifiers.js";

/**
 * Entradas de las personas (`Person`, modelo-datos §8.3.2). El CBU, el alias y el número de documento se
 * **normalizan** al validar (el valor que sale del schema es el que se guarda). Un `agent` no carga el CBU ni el
 * alias: el schema los admite y la API responde 403 si los recibe de un `agent` (`touchesPersonFinancialFields`).
 */

export const PERSON_NAME_MAX = 160;
export const PERSON_ADDRESS_MAX = 200;
export const PERSON_DOCUMENT_NUMBER_MAX = 40;

/** Nombre de la persona o razón social: 1 a 160 caracteres, sin caracteres de control. Dato personal. */
export const PersonRecordNameSchema = z
  .string("El nombre es obligatorio")
  .trim()
  .min(1, "El nombre es obligatorio")
  .max(PERSON_NAME_MAX, `El nombre no puede superar los ${PERSON_NAME_MAX} caracteres`)
  .refine((v) => !CONTROL_CHARS.test(v), "El nombre contiene caracteres no permitidos");

export const PersonAddressSchema = z
  .string("El domicilio debe ser un texto")
  .trim()
  .min(1, "El domicilio no puede estar vacío")
  .max(PERSON_ADDRESS_MAX, `El domicilio no puede superar los ${PERSON_ADDRESS_MAX} caracteres`)
  .refine((v) => !CONTROL_CHARS.test(v), "El domicilio contiene caracteres no permitidos");

/** CBU de 22 dígitos con sus dos dígitos verificadores; acepta espacios o guiones y devuelve solo dígitos. */
export const CbuSchema = z
  .string("El CBU es obligatorio")
  .trim()
  .refine(
    (v) => normalizeCbu(v) !== null,
    "El CBU no es válido: debe tener 22 dígitos con sus dígitos verificadores",
  )
  .transform((v) => normalizeCbu(v)!);

/** Alias de CBU: de 6 a 20 caracteres (letras, números, punto y guion). */
export const CbuAliasSchema = z
  .string("El alias es obligatorio")
  .trim()
  .refine(
    (v) => CBU_ALIAS_PATTERN.test(v),
    "El alias debe tener entre 6 y 20 caracteres (letras, números, punto o guion)",
  );

/** Roles de una persona: al menos uno, sin repetir. */
export const PersonRolesSchema = z
  .array(PersonRoleSchema, "Los roles deben ser una lista")
  .min(1, "Indicá al menos un rol")
  .max(PERSON_ROLES.length)
  .refine((roles) => new Set(roles).size === roles.length, "Los roles no pueden repetirse");

/** Un campo de texto opcional de un formulario: `""` cuenta como «no indicado». */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(blankToUndefined, schema.optional());

/** Un campo que se puede borrar: `null` o `""` lo vacían; ausente (`undefined`) lo deja como está. */
const clearable = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (v) => (v === undefined ? undefined : blankToUndefined(v) === undefined ? null : v),
    schema.nullable().optional(),
  );

interface DocumentFields {
  documentType?: PersonDocumentType | null | undefined;
  documentNumber?: string | null | undefined;
}

const DOCUMENT_PAIR_MESSAGE = "Indicá el tipo y el número de documento juntos";

/** Tipo y número van juntos (ambos o ninguno) y el número es válido para ese tipo (CUIT y CUIL con su dígito). */
function checkDocument(v: DocumentFields, ctx: z.RefinementCtx): void {
  const type = v.documentType;
  const number = v.documentNumber;
  if (type === undefined && number === undefined) return;
  if (type === null && number === null) return; // edición: borrar el documento
  if (typeof type !== "string" || typeof number !== "string") {
    ctx.addIssue({
      code: "custom",
      path: [typeof type !== "string" ? "documentType" : "documentNumber"],
      message: DOCUMENT_PAIR_MESSAGE,
    });
    return;
  }
  const check = normalizePersonDocument(type, number);
  if (!check.ok) ctx.addIssue({ code: "custom", path: ["documentNumber"], message: check.message });
}

/** Reemplaza el número por su forma normalizada (solo si el par es válido: la validación ya corrió). */
function withNormalizedDocument<T extends DocumentFields>(v: T): T {
  if (typeof v.documentType === "string" && typeof v.documentNumber === "string") {
    const check = normalizePersonDocument(v.documentType, v.documentNumber);
    if (check.ok) return { ...v, documentNumber: check.value };
  }
  return v;
}

const documentNumberField = z
  .string("El número de documento debe ser un texto")
  .trim()
  .max(PERSON_DOCUMENT_NUMBER_MAX, "El número de documento es demasiado largo");

/** Campos de la persona que no son de identificación: usados por el alta, «convertir contacto» y la edición. */
const identityShape = {
  documentType: optional(PersonDocumentTypeSchema),
  documentNumber: optional(documentNumberField),
  address: optional(PersonAddressSchema),
  cbu: optional(CbuSchema),
  cbuAlias: optional(CbuAliasSchema),
};

/**
 * `POST /people`. Un `agent` no puede enviar `cbu` ni `cbuAlias` (403 en la API). `roles`: al menos uno; el rol
 * también se agrega solo al usar a la persona (propietario de un inmueble, inquilino de un contrato).
 */
export const PersonCreateSchema = z
  .object({
    kind: PersonKindSchema,
    name: PersonRecordNameSchema,
    email: optional(EmailSchema),
    phone: optional(RawPhoneSchema),
    roles: PersonRolesSchema,
    ...identityShape,
  })
  .superRefine(checkDocument)
  .transform(withNormalizedDocument);
export type PersonCreate = z.infer<typeof PersonCreateSchema>;

/**
 * `PUT /people/:id`: edición parcial (al menos un campo). Los campos que se pueden vaciar admiten `null`; el tipo y
 * el número de documento se envían juntos (o ambos `null` para borrarlo). `contactId` y las marcas de archivo y
 * anonimización no se editan por acá.
 */
export const PersonUpdateSchema = z
  .object({
    kind: PersonKindSchema.optional(),
    name: PersonRecordNameSchema.optional(),
    roles: PersonRolesSchema.optional(),
    documentType: clearable(PersonDocumentTypeSchema),
    documentNumber: clearable(documentNumberField),
    email: clearable(EmailSchema),
    phone: clearable(RawPhoneSchema),
    address: clearable(PersonAddressSchema),
    cbu: clearable(CbuSchema),
    cbuAlias: clearable(CbuAliasSchema),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    error: "Indicá al menos un dato para modificar",
  })
  .superRefine(checkDocument)
  .transform(withNormalizedDocument);
export type PersonUpdate = z.infer<typeof PersonUpdateSchema>;

/**
 * `POST /people/from-contact/:contactId`: copia nombre, email y teléfono del contacto (la API los lee del
 * contacto, nunca del cliente) y completa el resto con estos datos. Si ya existe una persona con ese documento,
 * 409 `PERSON_DUPLICATE`.
 */
export const PersonFromContactSchema = z
  .object({
    kind: PersonKindSchema.default("natural"),
    roles: PersonRolesSchema,
    ...identityShape,
  })
  .superRefine(checkDocument)
  .transform(withNormalizedDocument);
export type PersonFromContact = z.infer<typeof PersonFromContactSchema>;

export const PersonIdParamSchema = z.object({ id: z.uuid("La persona no es válida") });
export const ContactIdParamSchema = z.object({ contactId: z.uuid("El contacto no es válido") });

/** Campos financieros que un `agent` no ve ni carga (SEC-38). */
export const PERSON_FINANCIAL_FIELDS = ["cbu", "cbuAlias"] as const;

/**
 * `true` si el cuerpo trae algún campo financiero (aunque sea `null`, que lo borraría). La API responde 403 si lo
 * envía un `agent`.
 */
export function touchesPersonFinancialFields(input: Record<string, unknown>): boolean {
  return PERSON_FINANCIAL_FIELDS.some((field) => input[field] !== undefined);
}

/** `GET /people?q&role&archived&page`. */
export const PersonListQuerySchema = z.object({
  q: searchTextSchema,
  role: PersonRoleSchema.optional(),
  archived: queryBoolean("El filtro de archivadas"),
  ...paginationShape,
});
export type PersonListQuery = z.infer<typeof PersonListQuerySchema>;
