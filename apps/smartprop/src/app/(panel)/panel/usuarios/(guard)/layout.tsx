import { notFound, redirect } from "next/navigation";
import { ROUTES } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";

/**
 * Guarda de la pantalla por rol (D10): solo dueño y admin. Vive en un layout, por encima del `loading.tsx` de la
 * pagina: asi el agente recibe un 404 de verdad (con el esqueleto ya enviado, el estado HTTP seria 200). Es orden
 * de pantalla, no el control de acceso: la API responde 403 a cada lectura y escritura de un agente.
 */
export default async function UsersGuardLayout({ children }: { children: React.ReactNode }) {
  const session = await getSessionView();
  if (session === null) redirect(ROUTES.login);
  const { role } = session.profile;
  if (role !== "owner" && role !== "admin") notFound();
  return children;
}
