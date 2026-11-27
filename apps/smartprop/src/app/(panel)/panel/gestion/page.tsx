import { redirect } from "next/navigation";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";

/** El resumen de gestion (G1) llega en un hito posterior: hasta entonces la entrada del grupo es Personas. */
export default function ManagementHome() {
  redirect(MANAGEMENT_ROUTES.people);
}
