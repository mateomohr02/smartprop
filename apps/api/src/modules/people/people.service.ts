import {
  PERSON_NAME_MAX,
  touchesPersonFinancialFields,
  type ManagedPropertyDto,
  type OwnerShareInput,
  type Paginated,
  type PersonCreate,
  type PersonDto,
  type PersonFromContact,
  type PersonListQuery,
  type PersonRole,
  type PersonSummaryDto,
  type PersonUpdate,
  type PropertyOwnersDto,
  type UserRole,
} from "@smartprop/shared";
import type {
  NewPerson,
  PeopleRepository,
  PersonChanges,
  PersonRow,
} from "../../db/repositories/management/people.repository.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { CodedError, forbidden, notFound } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { normalizePhoneE164 } from "../leads/leads.phone.js";
import { MANAGEMENT_AUDIT_ACTIONS, writeManagementAudit } from "../management/management.audit.js";
import {
  invalidPersonTransition,
  PersonDuplicateError,
  personFieldInvalid,
} from "./people.errors.js";
import {
  toManagedPropertyDto,
  toPersonDto,
  toPersonSummaryDto,
  toPropertyOwnersDto,
} from "./people.mapper.js";
import type { ManagedPropertyListQuery } from "./people.schema.js";

/** Quien actua: sale de la sesion (nunca del body). El rol decide que campos sensibles ve y carga. */
export interface PeopleActor {
  userId: string;
  role: UserRole;
}

export interface PeopleService {
  list(
    ctx: TenancyContext,
    actor: PeopleActor,
    query: PersonListQuery,
  ): Promise<Paginated<PersonSummaryDto>>;
  get(ctx: TenancyContext, actor: PeopleActor, id: string): Promise<PersonDto>;
  create(ctx: TenancyContext, actor: PeopleActor, input: PersonCreate): Promise<PersonDto>;
  update(
    ctx: TenancyContext,
    actor: PeopleActor,
    id: string,
    input: PersonUpdate,
  ): Promise<PersonDto>;
  archive(ctx: TenancyContext, actor: PeopleActor, id: string): Promise<PersonDto>;
  unarchive(ctx: TenancyContext, actor: PeopleActor, id: string): Promise<PersonDto>;
  fromContact(
    ctx: TenancyContext,
    actor: PeopleActor,
    contactId: string,
    input: PersonFromContact,
  ): Promise<PersonDto>;
  listManagedProperties(
    ctx: TenancyContext,
    query: ManagedPropertyListQuery,
  ): Promise<Paginated<ManagedPropertyDto>>;
  getPropertyOwners(ctx: TenancyContext, propertyId: string): Promise<PropertyOwnersDto>;
  replacePropertyOwners(
    ctx: TenancyContext,
    actor: PeopleActor,
    propertyId: string,
    owners: readonly OwnerShareInput[],
  ): Promise<PropertyOwnersDto>;
}

export interface PeopleServiceDeps {
  repository: PeopleRepository;
  clock: Clock;
}

const paginate = <T>(items: T[], total: number, page: number, pageSize: number): Paginated<T> => ({
  items,
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});

/** Campos de la API que cambiaron entre dos estados de la persona: SOLO nombres de campo (nunca valores: son datos personales). */
function changedFields(before: PersonRow, after: PersonRow): string[] {
  const pairs: [string, unknown, unknown][] = [
    ["kind", before.kind, after.kind],
    ["name", before.name, after.name],
    ["roles", before.roles.join(","), after.roles.join(",")],
    ["documentType", before.documentType, after.documentType],
    ["documentNumber", before.documentNumber, after.documentNumber],
    ["email", before.emailNorm, after.emailNorm],
    ["phone", before.phoneE164, after.phoneE164],
    ["address", before.address, after.address],
    ["cbu", before.cbu, after.cbu],
    ["cbuAlias", before.cbuAlias, after.cbuAlias],
  ];
  return pairs.filter(([, a, b]) => a !== b).map(([field]) => field);
}

/** Campos que un `agent` no puede cambiar en `PUT /people/:id` (O-25): el documento, para que no pruebe valores. */
const AGENT_LOCKED_UPDATE_FIELDS = ["documentType", "documentNumber"] as const;

function touchesAgentLockedUpdateFields(input: Record<string, unknown>): boolean {
  return AGENT_LOCKED_UPDATE_FIELDS.some((field) => input[field] !== undefined);
}

/** Telefono E.164 de lo que escribio la persona; 422 por campo si no puede ser un telefono. */
function phoneToE164(raw: string | null | undefined): string | null | undefined {
  if (raw === undefined || raw === null) return raw;
  const phone = normalizePhoneE164(raw);
  if (phone === null) throw personFieldInvalid("phone", "Ingresá un teléfono válido");
  return phone;
}

export function createPeopleService(deps: PeopleServiceDeps): PeopleService {
  const { repository, clock } = deps;

  async function requirePerson(ctx: TenancyContext, id: string): Promise<PersonRow> {
    const row = await repository.findPerson(ctx, id);
    if (!row) throw notFound();
    return row;
  }

  /** Un `agent` no ve ni carga CBU ni alias (SEC-38): enviar el campo, aunque sea `null`, es 403. */
  function assertCanWriteFinancial(actor: PeopleActor, input: object): void {
    if (actor.role === "agent" && touchesPersonFinancialFields(input as Record<string, unknown>)) {
      throw forbidden();
    }
  }

  /** O-25 (ampliacion de D48): un `agent` ve el documento enmascarado y no lo puede cambiar: sino probaria valores (409). */
  function assertCanChangeDocument(actor: PeopleActor, input: object): void {
    if (
      actor.role === "agent" &&
      touchesAgentLockedUpdateFields(input as Record<string, unknown>)
    ) {
      throw forbidden();
    }
  }

  /** O-25: el `409 PERSON_DUPLICATE` lleva `existingId` solo para owner y admin; el agente no se entera de a quien pertenece. */
  function duplicateError(actor: PeopleActor, existingId: string): Error {
    return actor.role === "agent"
      ? new CodedError("Ya existe una persona con ese documento", 409, "PERSON_DUPLICATE")
      : new PersonDuplicateError(existingId);
  }

  return {
    async list(ctx, actor, query) {
      const { rows, total } = await repository.listPeople(ctx, {
        q: query.q,
        role: query.role,
        archived: query.archived ?? false,
        order: query.order,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return paginate(
        rows.map((row) => toPersonSummaryDto(row, actor.role)),
        total,
        query.page,
        query.pageSize,
      );
    },

    async get(ctx, actor, id) {
      return toPersonDto(await requirePerson(ctx, id), actor.role);
    },

    async create(ctx, actor, input) {
      assertCanWriteFinancial(actor, input);
      const person: NewPerson = {
        kind: input.kind,
        name: input.name,
        roles: input.roles,
        documentType: input.documentType ?? null,
        documentNumber: input.documentNumber ?? null,
        emailNorm: input.email ?? null,
        phoneE164: phoneToE164(input.phone) ?? null,
        address: input.address ?? null,
        cbu: input.cbu ?? null,
        cbuAlias: input.cbuAlias ?? null,
        contactId: null,
      };
      const result = await repository.insertPerson(ctx, person);
      if ("duplicateOf" in result) throw duplicateError(actor, result.duplicateOf);
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.personCreated,
        userId: actor.userId,
        entity: "Person",
        entityId: result.id,
        // Solo clase y roles (no personales) y los NOMBRES de los campos cargados.
        after: {
          kind: input.kind,
          roles: [...input.roles],
          fields: Object.entries(input)
            .filter(([key, value]) => value !== undefined && key !== "kind" && key !== "roles")
            .map(([key]) => key),
        },
      });
      return toPersonDto(await requirePerson(ctx, result.id), actor.role);
    },

    async update(ctx, actor, id, input) {
      assertCanWriteFinancial(actor, input);
      assertCanChangeDocument(actor, input);
      const before = await requirePerson(ctx, id);
      if (before.anonymizedAt !== null) throw invalidPersonTransition("anonymized");

      if (input.roles !== undefined) {
        const removed = before.roles.filter((role) => !input.roles!.includes(role));
        if (removed.length > 0) {
          const live = await repository.liveRoles(ctx, id);
          if (removed.some((role: PersonRole) => live.has(role))) {
            throw invalidPersonTransition("live_relations");
          }
        }
      }

      const changes: PersonChanges = {};
      if (input.kind !== undefined) changes.kind = input.kind;
      if (input.name !== undefined) changes.name = input.name;
      if (input.roles !== undefined) changes.roles = input.roles;
      if (input.documentType !== undefined) changes.documentType = input.documentType;
      if (input.documentNumber !== undefined) changes.documentNumber = input.documentNumber;
      if (input.email !== undefined) changes.emailNorm = input.email;
      if (input.phone !== undefined) changes.phoneE164 = phoneToE164(input.phone) ?? null;
      if (input.address !== undefined) changes.address = input.address;
      if (input.cbu !== undefined) changes.cbu = input.cbu;
      if (input.cbuAlias !== undefined) changes.cbuAlias = input.cbuAlias;

      const result = await repository.updatePerson(ctx, id, changes);
      if ("duplicateOf" in result) throw duplicateError(actor, result.duplicateOf);
      const fields = changedFields(before, result.row);
      if (fields.length > 0) {
        await writeManagementAudit({
          action: MANAGEMENT_AUDIT_ACTIONS.personUpdated,
          userId: actor.userId,
          entity: "Person",
          entityId: id,
          // Solo los NOMBRES de los campos que cambiaron (SEC-30): jamas el valor anterior ni el nuevo.
          after: { fields },
        });
      }
      return toPersonDto(result.row, actor.role);
    },

    async archive(ctx, actor, id) {
      const person = await requirePerson(ctx, id);
      if (person.anonymizedAt !== null) throw invalidPersonTransition("anonymized");
      if (person.archivedAt !== null) throw invalidPersonTransition("already_archived");
      if ((await repository.liveRoles(ctx, id)).size > 0) {
        throw invalidPersonTransition("live_relations");
      }
      const row = await repository.setArchived(ctx, id, true);
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.personArchived,
        userId: actor.userId,
        entity: "Person",
        entityId: id,
      });
      return toPersonDto(row, actor.role);
    },

    async unarchive(ctx, actor, id) {
      const person = await requirePerson(ctx, id);
      if (person.anonymizedAt !== null) throw invalidPersonTransition("anonymized");
      if (person.archivedAt === null) throw invalidPersonTransition("not_archived");
      const row = await repository.setArchived(ctx, id, false);
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.personUnarchived,
        userId: actor.userId,
        entity: "Person",
        entityId: id,
      });
      return toPersonDto(row, actor.role);
    },

    async fromContact(ctx, actor, contactId, input) {
      assertCanWriteFinancial(actor, input);
      // El contacto se lee del tenant del contexto; uno de otro tenant (o inexistente) es 404. `Contact` no se modifica.
      const contact = await repository.findContact(ctx, contactId);
      if (!contact) throw notFound();
      if (contact.anonymizedAt !== null) throw invalidPersonTransition("contact_anonymized");
      const result = await repository.insertPerson(ctx, {
        kind: input.kind,
        name: contact.name.trim().slice(0, PERSON_NAME_MAX),
        roles: input.roles,
        documentType: input.documentType ?? null,
        documentNumber: input.documentNumber ?? null,
        emailNorm: contact.emailNorm,
        phoneE164: contact.phoneE164,
        address: input.address ?? null,
        cbu: input.cbu ?? null,
        cbuAlias: input.cbuAlias ?? null,
        contactId: contact.id,
      });
      if ("duplicateOf" in result) throw new PersonDuplicateError(result.duplicateOf);
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.personFromContact,
        userId: actor.userId,
        entity: "Person",
        entityId: result.id,
        after: { contactId: contact.id, kind: input.kind, roles: [...input.roles] },
      });
      return toPersonDto(await requirePerson(ctx, result.id), actor.role);
    },

    async listManagedProperties(ctx, query) {
      const timezone = await repository.findTimezone(ctx);
      if (!timezone) throw notFound();
      const today = localDay(clock.now(), timezone);
      const { rows, total } = await repository.listManagedProperties(ctx, {
        q: query.q,
        today,
        order: query.order,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      const ids = rows.map((row) => row.propertyId);
      const [owners, contracts] = await Promise.all([
        repository.listOwnersOf(ctx, ids),
        repository.listActiveContracts(ctx, ids, today),
      ]);
      const items = rows.map((row) =>
        toManagedPropertyDto(
          row,
          owners.filter((owner) => owner.propertyId === row.propertyId),
          contracts.find((contract) => contract.propertyId === row.propertyId),
        ),
      );
      return paginate(items, total, query.page, query.pageSize);
    },

    async getPropertyOwners(ctx, propertyId) {
      if (!(await repository.propertyExists(ctx, propertyId))) throw notFound();
      return toPropertyOwnersDto(propertyId, await repository.listOwners(ctx, propertyId));
    },

    async replacePropertyOwners(ctx, actor, propertyId, owners) {
      // Inmueble o persona de otro tenant (o inexistente): 404 (L14-18), nunca 403.
      if (!(await repository.propertyExists(ctx, propertyId))) throw notFound();
      const ids = [...new Set(owners.map((owner) => owner.personId))];
      const people = await repository.findPeopleByIds(ctx, ids);
      if (people.length !== ids.length) throw notFound();
      if (people.some((person) => person.archivedAt !== null || person.anonymizedAt !== null)) {
        throw personFieldInvalid(
          "owners",
          "No se puede asignar una persona archivada o anonimizada",
        );
      }
      const before = await repository.listOwners(ctx, propertyId);
      await repository.replaceOwners(ctx, propertyId, owners);
      const after = await repository.listOwners(ctx, propertyId);
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.propertyOwnersReplaced,
        userId: actor.userId,
        entity: "Property",
        entityId: propertyId,
        // Solo ids y porcentajes: nada de nombres.
        before: { owners: before.map((o) => ({ personId: o.personId, shareBp: o.shareBp })) },
        after: { owners: after.map((o) => ({ personId: o.personId, shareBp: o.shareBp })) },
      });
      return toPropertyOwnersDto(propertyId, after);
    },
  };
}
