"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ROUTES } from "@/config/routes";
import { logoutRequest } from "@/lib/api/server/auth-api";
import { authCallContext } from "@/lib/api/server/context";
import { COOKIE, writeCookies } from "@/lib/auth/cookies";

/** Cierra la sesion en la API (`POST /auth/logout`) y borra las cookies; siempre termina en el login. */
export async function logoutAction(): Promise<void> {
  const jar = await cookies();
  const cleared = await logoutRequest(jar.get(COOKIE.refresh)?.value, await authCallContext());
  writeCookies(jar, cleared);
  redirect(ROUTES.login);
}
