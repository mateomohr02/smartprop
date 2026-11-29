import type { UserRole } from "@smartprop/shared";
import type { RequestHandler } from "express";
import type { z } from "zod";
import type {
  HttpMethod,
  RouteMeta,
  RouteRegistry,
  RouteResource,
} from "../../shared/http/route-registry.js";

/** Clave de feature que exige TODA ruta de gestion (D47.2). */
export const MANAGEMENT_FEATURE = "management";

/** Prefijo del router raiz de gestion. Ninguna ruta de gestion se monta fuera de el. */
export const MANAGEMENT_BASE_PATH = "/api/v1/management";

/**
 * Declaracion de una ruta de gestion. Sin `surface`, `feature` ni `subscription`: los fija el registro de gestion, para que
 * ningun modulo pueda dejar una ruta fuera de `requireFeature('management')` ni exenta de `validateSubscription`.
 * `path` es relativo al prefijo (`/settings`, `/leases/:id`).
 */
export interface ManagementRouteSpec {
  method: HttpMethod;
  /** Relativo a `/api/v1/management`; empieza con `/`. */
  path: string;
  /**
   * Roles que pueden usar la ruta. OBLIGATORIO y explicito: no hay un valor por defecto (el del registro general abriria toda
   * ruta nueva de gestion al `agent`). Un `agent` solo entra si la ruta figura en `MANAGEMENT_AGENT_ROUTES`.
   */
  roles: readonly UserRole[];
  resource?: RouteResource | readonly RouteResource[];
  lists?: string;
  body?: z.ZodType;
  middlewares?: readonly RequestHandler[];
  handler: RequestHandler;
}

/**
 * Router raiz de la gestion (`/api/v1/management`). Cada ruta que se declara por aca queda con la cadena de L01:
 * `authenticate -> restrictTo(roles de la ruta) -> validateSubscription -> requireFeature('management') -> validateBody ->
 * handler`, y figura en el registro de rutas que enumera la suite de aislamiento (SEC-01, SEC-19, SEC-20, SEC-35).
 *
 * Como se suma un modulo de gestion: exportar `registerXxxRoutes(routes: ManagementRouteRegistry, deps)` que llame a
 * `routes.defineRoute({...})` y agregar UNA linea en `registerManagementRoutes` (`management.routes.ts`).
 */
export interface ManagementRouteRegistry {
  defineRoute(spec: ManagementRouteSpec): ManagementRouteRegistry;
}

/**
 * Rutas de gestion (`"METHOD /api/v1/management/..."`, metodo en mayusculas) en las que el rol `agent` esta permitido. Hoy
 * ninguna: la gestion es de `owner` y `admin` (D47; el cobro del `agent` depende de `agentsCanCollect` y lo decide GM3 con una
 * decision nueva). Sumar una ruta aca es una decision de diseño: SEC-35 marca cualquier otra que incluya a `agent`. Un bloque por modulo.
 */
export const MANAGEMENT_AGENT_ROUTES: ReadonlySet<string> = new Set<string>([
  // people (GM2-04): el agente ve y carga personas (sin CBU) y ve inmuebles administrados y sus titulares.
  `GET ${MANAGEMENT_BASE_PATH}/people`,
  `POST ${MANAGEMENT_BASE_PATH}/people`,
  `GET ${MANAGEMENT_BASE_PATH}/people/:id`,
  `PUT ${MANAGEMENT_BASE_PATH}/people/:id`,
  `GET ${MANAGEMENT_BASE_PATH}/properties/managed`,
  `GET ${MANAGEMENT_BASE_PATH}/properties/:propertyId/owners`,
  // leases (GM2-05): el agente ve contratos y arma borradores (sobre uno que ya no es borrador la API devuelve 403; los propietarios de un contrato no borrador son inmutables para TODOS los roles: 409 INVALID_TRANSITION, regla de estado, no de rol).
  `GET ${MANAGEMENT_BASE_PATH}/contracts`,
  `POST ${MANAGEMENT_BASE_PATH}/contracts`,
  `GET ${MANAGEMENT_BASE_PATH}/contracts/:id`,
  `PUT ${MANAGEMENT_BASE_PATH}/contracts/:id`,
  `PUT ${MANAGEMENT_BASE_PATH}/contracts/:id/owners`,
  `PUT ${MANAGEMENT_BASE_PATH}/contracts/:id/guarantors`,
  `PUT ${MANAGEMENT_BASE_PATH}/contracts/:id/line-templates`,
  // documents (GM2-06): el agente ve y sube documentos de un CONTRATO, sin los de identidad (el servicio devuelve 403 si no).
  `GET ${MANAGEMENT_BASE_PATH}/documents`,
  `POST ${MANAGEMENT_BASE_PATH}/documents`,
  `GET ${MANAGEMENT_BASE_PATH}/documents/:id/link`,
  // --- GM3-04 installments: el agente ve las cuotas y completa los borradores; emitir y descartar son de owner y admin. ---
  `GET ${MANAGEMENT_BASE_PATH}/installments`,
  `GET ${MANAGEMENT_BASE_PATH}/installments/:id`,
  `PUT ${MANAGEMENT_BASE_PATH}/installments/:id/lines`,
  // --- fin GM3-04 ---
  // --- GM4-05 receipts: el agente ve el recibo y pide su PDF solo si el dueño activo `agentsCanCollect` (el servicio responde 403 si no). ---
  `GET ${MANAGEMENT_BASE_PATH}/payments/:id/receipt`,
  `GET ${MANAGEMENT_BASE_PATH}/receipts/:id/pdf`,
  // --- fin GM4-05 ---
  // --- GM4-04 collections: el agente cobra y ve cobros SOLO si el dueño activo `agentsCanCollect` (el servicio responde 403 si no) y nunca ve los honorarios (O-46). Revertir es de owner y admin. ---
  `POST ${MANAGEMENT_BASE_PATH}/payments`,
  `GET ${MANAGEMENT_BASE_PATH}/payments`,
  `GET ${MANAGEMENT_BASE_PATH}/payments/:id`,
  // --- fin GM4-04 ---
  // --- GM4-03b cash: el agente lee las cajas ACTIVAS solo si el dueño activo `agentsCanCollect` (D48 O-47; el servicio responde 403 si no). El resto de las rutas de cajas es de owner y admin. ---
  `GET ${MANAGEMENT_BASE_PATH}/cash-accounts`,
  // --- fin GM4-03b ---
  // --- GM4-06 installments: el agente lee la deuda del contrato (pantalla de cobro G6) SOLO si el dueño activo `agentsCanCollect` (el servicio responde 403 si no). Anular una cuota es de owner y admin. ---
  `GET ${MANAGEMENT_BASE_PATH}/contracts/:id/debt`,
  // --- fin GM4-06 ---
]);

export class ManagementRouteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManagementRouteError";
  }
}

export function createManagementRouteRegistry(registry: RouteRegistry): ManagementRouteRegistry {
  const routes: ManagementRouteRegistry = {
    defineRoute(spec) {
      // En tiempo de registro (ademas del tipo): un `any` o un JS no puede dejar la ruta sin roles y heredar el valor por defecto.
      if (!Array.isArray(spec.roles) || spec.roles.length === 0) {
        throw new ManagementRouteError(
          `${spec.method.toUpperCase()} ${spec.path}: toda ruta de gestion declara sus roles de forma explicita`,
        );
      }
      // El path es relativo: uno absoluto (`/api/v1/...`) duplicaria el prefijo sin querer. El registro valida el resto
      // (solo literales y `:parametros`).
      if (!spec.path.startsWith("/") || spec.path.startsWith(`${MANAGEMENT_BASE_PATH}/`)) {
        throw new ManagementRouteError(
          `${spec.method.toUpperCase()} ${spec.path}: el path debe ser relativo a ${MANAGEMENT_BASE_PATH} y empezar con /`,
        );
      }
      registry.defineRoute({
        ...spec,
        path: `${MANAGEMENT_BASE_PATH}${spec.path}`,
        surface: "panel",
        subscription: "required",
        feature: MANAGEMENT_FEATURE,
      });
      return routes;
    },
  };
  return routes;
}

function isManagementPath(path: string): boolean {
  return path === MANAGEMENT_BASE_PATH || path.startsWith(`${MANAGEMENT_BASE_PATH}/`);
}

/** Rutas del registro que cuelgan del router de gestion. */
export function listManagementRoutes(registry: RouteRegistry): RouteMeta[] {
  return registry.list().filter((route) => isManagementPath(route.path));
}

/**
 * SEC-35 (esqueleto): rutas que rompen la regla de que TODO lo de gestion pasa por `requireFeature('management')`:
 *  - una ruta bajo `/api/v1/management` que no es de panel, no exige suscripcion o no declara la feature `management`;
 *  - una ruta fuera de ese prefijo que declara la feature `management` (gestion montada fuera del router raiz).
 *  - una ruta de gestion que incluye al rol `agent` sin figurar en `agentRoutes` (por defecto `MANAGEMENT_AGENT_ROUTES`, vacia).
 * Devuelve la descripcion de cada violacion; la suite de aislamiento (GM1-05) exige que sea vacia.
 */
export function findUngatedManagementRoutes(
  registry: RouteRegistry,
  agentRoutes: ReadonlySet<string> = MANAGEMENT_AGENT_ROUTES,
): string[] {
  const problems: string[] = [];
  for (const route of registry.list()) {
    const where = `${route.method.toUpperCase()} ${route.path}`;
    if (isManagementPath(route.path)) {
      if (route.surface !== "panel") problems.push(`${where}: no es una ruta de panel`);
      if (route.feature !== MANAGEMENT_FEATURE) {
        problems.push(`${where}: no exige requireFeature('${MANAGEMENT_FEATURE}')`);
      }
      if (route.subscription !== "required") problems.push(`${where}: no exige suscripcion`);
      if (route.roles.includes("agent") && !agentRoutes.has(where)) {
        problems.push(`${where}: incluye al rol agent sin estar en la lista de excepciones`);
      }
    } else if (route.feature === MANAGEMENT_FEATURE) {
      problems.push(`${where}: usa la feature de gestion fuera de ${MANAGEMENT_BASE_PATH}`);
    }
  }
  return problems;
}
