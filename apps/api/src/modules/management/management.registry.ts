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
  /** Roles que pueden usar la ruta (por defecto, los tres del panel). */
  roles?: readonly UserRole[];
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

export class ManagementRouteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManagementRouteError";
  }
}

export function createManagementRouteRegistry(registry: RouteRegistry): ManagementRouteRegistry {
  const routes: ManagementRouteRegistry = {
    defineRoute(spec) {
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
 * Devuelve la descripcion de cada violacion; la suite de aislamiento (GM1-05) exige que sea vacia.
 */
export function findUngatedManagementRoutes(registry: RouteRegistry): string[] {
  const problems: string[] = [];
  for (const route of registry.list()) {
    const where = `${route.method.toUpperCase()} ${route.path}`;
    if (isManagementPath(route.path)) {
      if (route.surface !== "panel") problems.push(`${where}: no es una ruta de panel`);
      if (route.feature !== MANAGEMENT_FEATURE) {
        problems.push(`${where}: no exige requireFeature('${MANAGEMENT_FEATURE}')`);
      }
      if (route.subscription !== "required") problems.push(`${where}: no exige suscripcion`);
    } else if (route.feature === MANAGEMENT_FEATURE) {
      problems.push(`${where}: usa la feature de gestion fuera de ${MANAGEMENT_BASE_PATH}`);
    }
  }
  return problems;
}
