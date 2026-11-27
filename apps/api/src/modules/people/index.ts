// Modulo `people` (D47, GM2-04): personas, roles, «convertir contacto», titulares del inmueble e inmuebles administrados.
export { createPeopleService, type PeopleActor, type PeopleService } from "./people.service.js";
export { registerPeopleRoutes, type PeopleRoutesDeps } from "./people.routes.js";
export { PersonDuplicateError, invalidPersonTransition } from "./people.errors.js";
export {
  createPeopleRepository,
  type PeopleRepository,
} from "../../db/repositories/management/people.repository.js";
