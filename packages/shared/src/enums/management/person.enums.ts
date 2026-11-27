import { z } from "zod";

/** Clase de persona (`Person.kind`): física o jurídica (razón social). */
export const PERSON_KINDS = ["natural", "legal"] as const;
export const PersonKindSchema = z.enum(PERSON_KINDS, "La clase de persona no es válida");
export type PersonKind = z.infer<typeof PersonKindSchema>;

/**
 * Roles de una persona (`Person.roles`, modelo-datos §8.3.2): propietario, inquilino, garante y proveedor. Una
 * persona puede tener varios. El rol se agrega solo al usar a la persona; quitarlo exige que no tenga
 * relaciones vivas.
 */
export const PERSON_ROLES = ["owner", "lessee", "guarantor", "supplier"] as const;
export const PersonRoleSchema = z.enum(PERSON_ROLES, "El rol de la persona no es válido");
export type PersonRole = z.infer<typeof PersonRoleSchema>;

/** Tipo de documento de una persona (`Person.documentType`). */
export const PERSON_DOCUMENT_TYPES = ["dni", "cuit", "cuil", "passport", "other"] as const;
export const PersonDocumentTypeSchema = z.enum(
  PERSON_DOCUMENT_TYPES,
  "El tipo de documento no es válido",
);
export type PersonDocumentType = z.infer<typeof PersonDocumentTypeSchema>;
