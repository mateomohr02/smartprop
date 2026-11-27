import {
  PersonCreateSchema,
  PersonFromContactSchema,
  PersonUpdateSchema,
  type PersonDto,
  type PersonRole,
} from "@smartprop/shared";
import { z } from "zod";

/**
 * Campos del formulario de personas tal como los escribe la persona: todo texto (un select vacio es `""`) y los roles
 * como lista. La validacion es la de `packages/shared` (la misma que hace la API): el formulario solo arma el cuerpo.
 */
const PersonFieldsSchema = z.object({
  kind: z.string(),
  name: z.string(),
  roles: z.array(z.string()),
  documentType: z.string(),
  documentNumber: z.string(),
  email: z.string(),
  phone: z.string(),
  address: z.string(),
  cbu: z.string(),
  cbuAlias: z.string(),
});
export type PersonFormValues = z.input<typeof PersonFieldsSchema>;

export const EMPTY_PERSON: PersonFormValues = {
  kind: "natural",
  name: "",
  roles: [],
  documentType: "",
  documentNumber: "",
  email: "",
  phone: "",
  address: "",
  cbu: "",
  cbuAlias: "",
};

/** Valores iniciales del formulario de edicion a partir de la ficha. */
export function personToFormValues(person: PersonDto): PersonFormValues {
  return {
    kind: person.kind,
    name: person.name,
    roles: [...person.roles],
    documentType: person.documentType ?? "",
    documentNumber: person.documentNumber ?? "",
    email: person.email ?? "",
    phone: person.phone ?? "",
    address: person.address ?? "",
    cbu: person.cbu ?? "",
    cbuAlias: person.cbuAlias ?? "",
  };
}

export interface BuildOptions {
  /** Solo dueño y administrador cargan el CBU y el alias: para el agente los campos ni siquiera viajan (SEC-38). */
  bank: boolean;
  /** «Convertir contacto»: el nombre, el email y el telefono los copia la API del contacto. */
  fromContact?: boolean;
}

/** Cuerpo de la accion a partir de los valores del formulario (un campo vacio se manda tal cual: el schema lo resuelve). */
export function buildPersonBody(
  values: PersonFormValues,
  { bank, fromContact = false }: BuildOptions,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    kind: values.kind,
    roles: values.roles,
    documentType: values.documentType,
    documentNumber: values.documentNumber,
    address: values.address,
  };
  if (!fromContact) {
    body.name = values.name;
    body.email = values.email;
    body.phone = values.phone;
  }
  if (bank) {
    body.cbu = values.cbu;
    body.cbuAlias = values.cbuAlias;
  }
  return body;
}

export type PersonResolverMode = "create" | "edit" | "contact";

const TARGET = {
  create: PersonCreateSchema,
  edit: PersonUpdateSchema,
  contact: PersonFromContactSchema,
} as const;

/** Resolver del formulario: arma el cuerpo y lo valida con el schema compartido del modo (alta, edicion o contacto). */
export function personResolverSchema(mode: PersonResolverMode, options: BuildOptions) {
  const fromContact = mode === "contact";
  return PersonFieldsSchema.transform((values) =>
    buildPersonBody(values, { ...options, fromContact }),
  ).pipe(TARGET[mode]);
}

export const PERSON_FIELDS = [
  "kind",
  "name",
  "roles",
  "documentType",
  "documentNumber",
  "email",
  "phone",
  "address",
  "cbu",
  "cbuAlias",
] as const;

export type { PersonRole };
