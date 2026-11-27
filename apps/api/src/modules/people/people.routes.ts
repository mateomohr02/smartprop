import {
  ContactIdParamSchema,
  PersonCreateSchema,
  PersonFromContactSchema,
  PersonListQuerySchema,
  PersonUpdateSchema,
  PropertyOwnersReplaceSchema,
  type PersonCreate,
  type PersonFromContact,
  type PersonListQuery,
  type PersonUpdate,
  type PropertyOwnersReplace,
  type UserRole,
} from "@smartprop/shared";
import type { Request, RequestHandler } from "express";
import { CodedError, validationError } from "../../shared/http/errors.js";
import { requireSession } from "../../shared/http/locals.js";
import type { RateLimiter } from "../../shared/ratelimit/rate-limiter.js";
import { rateLimit } from "../../shared/ratelimit/rateLimit.middleware.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { PeopleActor, PeopleService } from "./people.service.js";
import type { ManagedPropertyListQuery } from "./people.schema.js";
import { ManagedPropertyListQuerySchema } from "./people.schema.js";

export interface PeopleRoutesDeps {
  people: PeopleService;
  /** Limitador de altas del `agent` (O-25). */
  limiter: RateLimiter;
}

/** Altas de personas que un `agent` puede hacer por hora (O-25, ampliacion de D48): frena la enumeracion de documentos por 409. */
export const PEOPLE_CREATES_PER_AGENT_PER_HOUR = 30;

const ALL_ROLES: readonly UserRole[] = ["owner", "admin", "agent"];
const MANAGER_ROLES: readonly UserRole[] = ["owner", "admin"];

const PERSON = { param: "id", model: "Person" } as const;
const PROPERTY = { param: "propertyId", model: "Property" } as const;

const param = (req: Request, name: string): string => String(req.params[name]);

function actorOf(res: Parameters<typeof requireSession>[0]): PeopleActor {
  const session = requireSession(res);
  return { userId: session.userId, role: session.role };
}

/**
 * Valida el reemplazo de titulares. Va como middleware propio (y no como `body` del registro) porque la regla de los porcentajes
 * debe responder `422 OWNER_SHARES_INVALID` y no el `VALIDATION_ERROR` generico: el schema de `packages/shared` marca ese problema
 * con `params.code`. Una forma invalida del cuerpo (no es una lista, falta `personId`...) sigue siendo `VALIDATION_ERROR`.
 */
const validateOwnersBody: RequestHandler = (req, _res, next) => {
  const result = PropertyOwnersReplaceSchema.safeParse(req.body);
  if (result.success) {
    req.body = result.data;
    next();
    return;
  }
  const rule = result.error.issues.find(
    (issue) => (issue as { params?: { code?: string } }).params?.code === "OWNER_SHARES_INVALID",
  );
  if (rule) {
    next(
      new CodedError(rule.message, 422, "OWNER_SHARES_INVALID", [
        { field: "owners", message: rule.message },
      ]),
    );
    return;
  }
  next(
    validationError(
      result.error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      })),
    ),
  );
};

/**
 * Personas y titulares del inmueble (arquitectura «Gestion», «Personas y propietarios»). Paths relativos a `/api/v1/management`;
 * el registro de gestion impone autenticacion, rol, suscripcion y `requireFeature('management')`.
 *
 *  - `GET /people`                        O A G   lista (CBU y documento enmascarados; sin CBU para el agente)
 *  - `POST /people`                       O A G   alta (403 si un agente envia `cbu` o `cbuAlias`)
 *  - `GET /people/:id`                    O A G
 *  - `PUT /people/:id`                    O A G
 *  - `POST /people/:id/archive|unarchive` O A
 *  - `POST /people/from-contact/:contactId` O A   «convertir contacto»
 *  - `GET /properties/managed`            O A G
 *  - `GET /properties/:propertyId/owners` O A G
 *  - `PUT /properties/:propertyId/owners` O A     reemplazo atomico, suma 10000
 */
export function registerPeopleRoutes(
  routes: ManagementRouteRegistry,
  deps: PeopleRoutesDeps,
): void {
  const { people, limiter } = deps;

  routes
    .defineRoute({
      method: "get",
      path: "/people",
      roles: ALL_ROLES,
      lists: "Person",
      middlewares: [validateQuery(PersonListQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        sendResponse(
          res,
          200,
          await people.list(requireContext(), actorOf(res), res.locals.query as PersonListQuery),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/people",
      roles: ALL_ROLES,
      body: PersonCreateSchema,
      middlewares: [
        // Solo el agente (O-25): owner y admin no tienen tope (sin valor, la clave no se limita).
        rateLimit({
          limiter,
          limit: PEOPLE_CREATES_PER_AGENT_PER_HOUR,
          windowMs: 3_600_000,
          keys: (req) => {
            const session = req.res?.locals.session;
            return [
              {
                scope: "management:person-create:agent",
                value: session?.role === "agent" ? session.userId : undefined,
              },
            ];
          },
        }),
      ],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          201,
          await people.create(requireContext(), actorOf(res), req.body as PersonCreate),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/people/from-contact/:contactId",
      roles: MANAGER_ROLES,
      resource: { param: "contactId", model: "Contact" },
      body: PersonFromContactSchema,
      handler: catchAsync(async (req, res) => {
        const { contactId } = ContactIdParamSchema.parse(req.params);
        sendResponse(
          res,
          201,
          await people.fromContact(
            requireContext(),
            actorOf(res),
            contactId,
            req.body as PersonFromContact,
          ),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/people/:id",
      roles: ALL_ROLES,
      resource: PERSON,
      handler: catchAsync(async (req, res) => {
        sendResponse(res, 200, await people.get(requireContext(), actorOf(res), param(req, "id")));
      }),
    })
    .defineRoute({
      method: "put",
      path: "/people/:id",
      roles: ALL_ROLES,
      resource: PERSON,
      body: PersonUpdateSchema,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await people.update(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as PersonUpdate,
          ),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/people/:id/archive",
      roles: MANAGER_ROLES,
      resource: PERSON,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await people.archive(requireContext(), actorOf(res), param(req, "id")),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/people/:id/unarchive",
      roles: MANAGER_ROLES,
      resource: PERSON,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await people.unarchive(requireContext(), actorOf(res), param(req, "id")),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/properties/managed",
      roles: ALL_ROLES,
      lists: "Property",
      middlewares: [validateQuery(ManagedPropertyListQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        sendResponse(
          res,
          200,
          await people.listManagedProperties(
            requireContext(),
            res.locals.query as ManagedPropertyListQuery,
          ),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/properties/:propertyId/owners",
      roles: ALL_ROLES,
      resource: PROPERTY,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await people.getPropertyOwners(requireContext(), param(req, "propertyId")),
        );
      }),
    })
    .defineRoute({
      method: "put",
      path: "/properties/:propertyId/owners",
      roles: MANAGER_ROLES,
      resource: PROPERTY,
      middlewares: [validateOwnersBody],
      handler: catchAsync(async (req, res) => {
        const { owners } = req.body as PropertyOwnersReplace;
        sendResponse(
          res,
          200,
          await people.replacePropertyOwners(
            requireContext(),
            actorOf(res),
            param(req, "propertyId"),
            owners,
          ),
        );
      }),
    });
}
