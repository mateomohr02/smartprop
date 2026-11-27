import type { PersonDocumentType, PersonSummaryDto } from "@smartprop/shared";
import { ANONYMIZED_PERSON_NAME } from "@smartprop/shared";
import { DOCUMENT_TYPE_LABELS, ROLE_LABELS } from "../messages";

/** `DNI ••••5678`: el documento enmascarado de la lista con su tipo. */
export function maskedDocumentLabel(type: PersonDocumentType, masked: string): string {
  return `${DOCUMENT_TYPE_LABELS[type]} ${masked}`;
}

/** Roles de una persona en texto (`Propietario, Inquilino`). */
export function rolesText(roles: readonly (keyof typeof ROLE_LABELS)[]): string {
  return roles.map((role) => ROLE_LABELS[role]).join(", ");
}

/** Estado de una fila de la lista: una persona anonimizada se muestra aparte de una archivada. */
export function personState(person: Pick<PersonSummaryDto, "archivedAt" | "anonymizedAt">) {
  if (person.anonymizedAt !== null) return "anonymized" as const;
  if (person.archivedAt !== null) return "archived" as const;
  return "active" as const;
}

/** Nombre que se muestra: la API ya manda el nombre de una persona anonimizada, pero se cubre el vacio. */
export function displayName(name: string): string {
  return name.trim() === "" ? ANONYMIZED_PERSON_NAME : name;
}

/** El CBU se ve completo solo si la API lo mando (dueño y administrador: ausente para el agente). */
export function canSeeBank(person: { cbu?: string | null | undefined }): boolean {
  return person.cbu !== undefined;
}
