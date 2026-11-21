import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { ROUTES } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";
import { InvitationsTable } from "@/modules/user/components/invitations-table";
import { InviteUserDialog } from "@/modules/user/components/invite-user-dialog";
import { TransferOwnership } from "@/modules/user/components/transfer-ownership";
import { UsersTable } from "@/modules/user/components/users-table";
import { MESSAGES } from "@/modules/user/messages";
import { loadInvitations, loadUsers } from "@/modules/user/server/loaders";

export const metadata: Metadata = {
  title: "Usuarios",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * Usuarios de la inmobiliaria (D10): dueño y admin invitan, cambian el rol y desactivan; solo el dueño transfiere la
 * titularidad. El agente no ve esta pantalla: aca responde como una pagina inexistente, y la API tambien le responde 403
 * (ocultar el menu no es control de acceso). Las invitaciones pendientes van aparte de los usuarios (D21.4).
 */
export default async function UsersPage() {
  const t = MESSAGES;
  const session = await getSessionView();
  if (session === null) redirect(ROUTES.login);
  const role = session.profile.role;
  if (role !== "owner" && role !== "admin") notFound();

  const [panelSession, users, invitations] = await Promise.all([
    loadPanelSession(ROUTES.users),
    loadUsers(ROUTES.users),
    loadInvitations(ROUTES.users),
  ]);
  if (!users.ok && (users.statusCode === 403 || users.statusCode === 404)) notFound();
  const timeZone = resolveTimezone(sessionTimezone(panelSession));
  const currentUserId = panelSession?.userId ?? null;
  const candidates = users.ok
    ? users.data.filter((user) => user.isActive && user.role !== "owner")
    : [];

  return (
    <section className="space-y-6" aria-labelledby="titulo-usuarios">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="titulo-usuarios" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <InviteUserDialog />
      </div>

      {!users.ok ? (
        <StateCard
          role="alert"
          tone="error"
          icon={<NavIcon name="alert" className="size-7" />}
          title={t.errorTitle}
          action={
            <Link href={ROUTES.users} className={cn(buttonVariants())}>
              {t.retry}
            </Link>
          }
        >
          {t.errorText}
        </StateCard>
      ) : (
        <section aria-labelledby="titulo-equipo" className="space-y-3">
          <h2 id="titulo-equipo" className="font-display text-lg font-semibold">
            {t.users.heading}
          </h2>
          <UsersTable users={users.data} currentUserId={currentUserId} />
        </section>
      )}

      <section aria-labelledby="titulo-invitaciones" className="space-y-3">
        <h2 id="titulo-invitaciones" className="font-display text-lg font-semibold">
          {t.invitations.heading}
        </h2>
        {!invitations.ok ? (
          <StateCard
            role="alert"
            tone="error"
            icon={<NavIcon name="alert" className="size-7" />}
            title={t.invitations.errorTitle}
            action={
              <Link href={ROUTES.users} className={cn(buttonVariants({ variant: "outline" }))}>
                {t.retry}
              </Link>
            }
          >
            {t.invitations.errorText}
          </StateCard>
        ) : invitations.data.length === 0 ? (
          <StateCard
            icon={<NavIcon name="message" className="size-7" />}
            title={t.invitations.emptyTitle}
            action={<InviteUserDialog triggerVariant="outline" />}
          >
            {t.invitations.emptyText}
          </StateCard>
        ) : (
          <>
            <InvitationsTable invitations={invitations.data} timeZone={timeZone} />
            <p className="max-w-prose text-sm text-muted-foreground">{t.invitations.hint}</p>
          </>
        )}
      </section>

      {role === "owner" && users.ok ? <TransferOwnership candidates={candidates} /> : null}
    </section>
  );
}
