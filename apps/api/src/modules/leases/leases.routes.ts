import {
  ContractActivateSchema,
  ContractGuarantorsReplaceSchema,
  ContractLineTemplatesReplaceSchema,
  ContractOwnersReplaceSchema,
  ContractTerminateSchema,
  DepositReceiveSchema,
  DepositReturnSchema,
  IdempotencyKeyHeaderSchema,
  LeaseContractCreateSchema,
  LeaseContractListQuerySchema,
  LeaseContractUpdateSchema,
  type ContractActivate,
  type ContractGuarantorsReplace,
  type ContractLineTemplatesReplace,
  type ContractOwnersReplace,
  type ContractTerminate,
  type DepositReceive,
  type DepositReturn,
  type LeaseContractCreate,
  type LeaseContractListQuery,
  type LeaseContractUpdate,
  type UserRole,
} from "@smartprop/shared";
import type { Request, RequestHandler } from "express";
import type { z } from "zod";
import { validationError } from "../../shared/http/errors.js";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import { leaseRegimeMismatch, ownerSharesInvalid } from "./leases.errors.js";
import type { LeaseActor, LeasesService } from "./leases.service.js";

export interface LeasesRoutesDeps {
  leases: LeasesService;
}

const ALL_ROLES: readonly UserRole[] = ["owner", "admin", "agent"];
const MANAGER_ROLES: readonly UserRole[] = ["owner", "admin"];

const LEASE = { param: "id", model: "LeaseContract" } as const;

const param = (req: Request, name: string): string => String(req.params[name]);

function actorOf(res: Parameters<typeof requireSession>[0]): LeaseActor {
  const session = requireSession(res);
  return { userId: session.userId, role: session.role };
}

/**
 * Valida el cuerpo con un schema de `packages/shared`. Va como middleware propio (y no como `body` del registro) porque dos
 * reglas del contrato marcan su problema con `params.code` y deben responder con ESE codigo y no con el `VALIDATION_ERROR`
 * generico: `LEASE_REGIME_MISMATCH` (regimen incompatible con el indice o la periodicidad) y `OWNER_SHARES_INVALID`
 * (porcentajes que no suman 100 %). Un cuerpo ausente se trata como `{}` (activar sin opciones).
 */
function validateLeaseBody(schema: z.ZodType): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (result.success) {
      req.body = result.data;
      next();
      return;
    }
    const coded = (code: string) =>
      result.error.issues.find(
        (issue) => (issue as { params?: { code?: string } }).params?.code === code,
      );
    const regime = coded("LEASE_REGIME_MISMATCH");
    if (regime) {
      next(leaseRegimeMismatch(regime.path.join(".") || "regime", regime.message));
      return;
    }
    const owners = coded("OWNER_SHARES_INVALID");
    if (owners) {
      next(ownerSharesInvalid(owners.message));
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
}

/**
 * Los endpoints que mueven dinero exigen `Idempotency-Key` (8 a 100 caracteres visibles): sin ella, 422 `VALIDATION_ERROR`. Se
 * verifica en el handler, DESPUES de resolver el contrato (`leases.get`, 404): uno de otro tenant responde 404 aunque falte la cabecera. El
 * asiento del deposito deriva su clave del contrato (`deposit:<id>:received|returned`), de modo que repetir la operacion, con la
 * misma cabecera o con otra, devuelve el asiento original.
 */
function assertIdempotencyKey(req: Request): void {
  const result = IdempotencyKeyHeaderSchema.safeParse(req.headers["idempotency-key"]);
  if (result.success) return;
  throw validationError([
    {
      field: "Idempotency-Key",
      message: result.error.issues[0]?.message ?? "La cabecera Idempotency-Key no es válida",
    },
  ]);
}

/**
 * Contratos de locacion (arquitectura «Gestion», «Contratos»). Paths relativos a `/api/v1/management`; el registro de gestion
 * impone autenticacion, rol, suscripcion y `requireFeature('management')`. El agente ve y arma borradores; todo lo demas lo
 * decide el servicio segun el estado (un `agent` sobre un contrato que ya no es borrador recibe 403).
 *
 *  - `GET /contracts`                      O A G   lista
 *  - `POST /contracts`                     O A G   alta en borrador (copia los titulares del inmueble)
 *  - `GET /contracts/:id`                  O A G
 *  - `PUT /contracts/:id`                  O A G   borrador (O A: activo, solo el aviso al inquilino)
 *  - `DELETE /contracts/:id`               O A     solo borrador
 *  - `PUT /contracts/:id/owners`           O A G   propietarios al firmar (solo borrador)
 *  - `PUT /contracts/:id/guarantors`       O A G   borrador (O A: activo)
 *  - `PUT /contracts/:id/line-templates`   O A G   borrador (O A: activo)
 *  - `POST /contracts/:id/activate`        O A
 *  - `POST /contracts/:id/terminate`       O A
 *  - `POST /contracts/:id/deposit/receive` O A     `Idempotency-Key`
 *  - `POST /contracts/:id/deposit/return`  O A     `Idempotency-Key`
 */
export function registerLeasesRoutes(
  routes: ManagementRouteRegistry,
  deps: LeasesRoutesDeps,
): void {
  const { leases } = deps;

  routes
    .defineRoute({
      method: "get",
      path: "/contracts",
      roles: ALL_ROLES,
      lists: "LeaseContract",
      middlewares: [validateQuery(LeaseContractListQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        sendResponse(
          res,
          200,
          await leases.list(requireContext(), res.locals.query as LeaseContractListQuery),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/contracts",
      roles: ALL_ROLES,
      middlewares: [validateLeaseBody(LeaseContractCreateSchema)],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          201,
          await leases.create(requireContext(), actorOf(res), req.body as LeaseContractCreate),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/contracts/:id",
      roles: ALL_ROLES,
      resource: LEASE,
      handler: catchAsync(async (req, res) => {
        sendResponse(res, 200, await leases.get(requireContext(), param(req, "id")));
      }),
    })
    .defineRoute({
      method: "put",
      path: "/contracts/:id",
      roles: ALL_ROLES,
      resource: LEASE,
      middlewares: [validateLeaseBody(LeaseContractUpdateSchema)],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await leases.update(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as LeaseContractUpdate,
          ),
        );
      }),
    })
    .defineRoute({
      method: "delete",
      path: "/contracts/:id",
      roles: MANAGER_ROLES,
      resource: LEASE,
      handler: catchAsync(async (req, res) => {
        await leases.remove(requireContext(), actorOf(res), param(req, "id"));
        res.status(204).end();
      }),
    })
    .defineRoute({
      method: "put",
      path: "/contracts/:id/owners",
      roles: ALL_ROLES,
      resource: LEASE,
      middlewares: [validateLeaseBody(ContractOwnersReplaceSchema)],
      handler: catchAsync(async (req, res) => {
        const { owners } = req.body as ContractOwnersReplace;
        sendResponse(
          res,
          200,
          await leases.replaceOwners(requireContext(), actorOf(res), param(req, "id"), owners),
        );
      }),
    })
    .defineRoute({
      method: "put",
      path: "/contracts/:id/guarantors",
      roles: ALL_ROLES,
      resource: LEASE,
      middlewares: [validateLeaseBody(ContractGuarantorsReplaceSchema)],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await leases.replaceGuarantors(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as ContractGuarantorsReplace,
          ),
        );
      }),
    })
    .defineRoute({
      method: "put",
      path: "/contracts/:id/line-templates",
      roles: ALL_ROLES,
      resource: LEASE,
      middlewares: [validateLeaseBody(ContractLineTemplatesReplaceSchema)],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await leases.replaceLineTemplates(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as ContractLineTemplatesReplace,
          ),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/contracts/:id/activate",
      roles: MANAGER_ROLES,
      resource: LEASE,
      middlewares: [validateLeaseBody(ContractActivateSchema)],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await leases.activate(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as ContractActivate,
          ),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/contracts/:id/terminate",
      roles: MANAGER_ROLES,
      resource: LEASE,
      middlewares: [validateLeaseBody(ContractTerminateSchema)],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await leases.terminate(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as ContractTerminate,
          ),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/contracts/:id/deposit/receive",
      roles: MANAGER_ROLES,
      resource: LEASE,
      middlewares: [validateLeaseBody(DepositReceiveSchema)],
      handler: catchAsync(async (req, res) => {
        await leases.get(requireContext(), param(req, "id")); // 404 antes que la cabecera: nada del recurso ajeno se distingue
        assertIdempotencyKey(req);
        sendResponse(
          res,
          200,
          await leases.receiveDeposit(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as DepositReceive,
          ),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/contracts/:id/deposit/return",
      roles: MANAGER_ROLES,
      resource: LEASE,
      middlewares: [validateLeaseBody(DepositReturnSchema)],
      handler: catchAsync(async (req, res) => {
        await leases.get(requireContext(), param(req, "id")); // 404 antes que la cabecera: nada del recurso ajeno se distingue
        assertIdempotencyKey(req);
        sendResponse(
          res,
          200,
          await leases.returnDeposit(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as DepositReturn,
          ),
        );
      }),
    });
}
