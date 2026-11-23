"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ASSIGNABLE_ROLES, AssignableRoleSchema, type UserDto } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { ColumnHeader, type ColumnSpec } from "@/components/ui/table-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { changeUserRoleAction, deactivateUserAction } from "../actions/user.actions";
import { failureText, MESSAGES, ROLE_HINTS, ROLE_TEXT } from "../messages";
import { USERS_PREFIX, usersColumns } from "../lib/table";
import { RolePill } from "./role-pill";

const RoleFormSchema = z.object({ role: AssignableRoleSchema });
type RoleFormValues = z.infer<typeof RoleFormSchema>;

type Feedback = { tone: "success" | "error"; text: string } | null;

export interface UsersTableProps {
  users: readonly UserDto[];
  /** Usuario de la sesion (`GET /session`): no se puede cambiar el rol ni desactivar a uno mismo. */
  currentUserId: string | null;
  /** D40: columnas con orden y filtro (por defecto las de la pantalla). */
  columns?: readonly ColumnSpec[];
}

/**
 * Lista del equipo con sus acciones. Cambiar el rol abre un dialogo con el selector; desactivar pide una confirmacion
 * aparte y esta separado de las demas acciones. Ocultar un boton no es control de acceso: la API decide cada cambio
 * (el dueño no se edita, nadie se desactiva a si mismo, el agente no llega aca).
 */
export function UsersTable({ users, currentUserId, columns = usersColumns() }: UsersTableProps) {
  const t = MESSAGES.users;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [roleTarget, setRoleTarget] = useState<UserDto | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<UserDto | null>(null);

  const roleForm = useForm<RoleFormValues>({
    resolver: zodResolver(RoleFormSchema),
    defaultValues: { role: "agent" },
  });

  const pickedRole = useWatch({ control: roleForm.control, name: "role" });

  function openRole(user: UserDto) {
    roleForm.reset({ role: user.role === "admin" ? "admin" : "agent" });
    setFeedback(null);
    setRoleTarget(user);
  }

  function closeRole() {
    setRoleTarget(null);
  }

  function fail(kind: Parameters<typeof failureText>[0], message: string, retryAfter?: number) {
    setFeedback({ tone: "error", text: failureText(kind, message, retryAfter) });
    if (kind === "conflict" || kind === "not_found") router.refresh();
  }

  const onChangeRole = roleForm.handleSubmit(({ role }) => {
    const target = roleTarget;
    if (!target) return;
    if (role === target.role) {
      closeRole();
      return;
    }
    startTransition(async () => {
      const result = await changeUserRoleAction(target.id, { role });
      closeRole();
      if (result.ok) {
        setFeedback({
          tone: "success",
          text: MESSAGES.roleDialog.done(target.name, ROLE_TEXT[result.data.role]),
        });
        router.refresh();
        return;
      }
      fail(result.kind, result.message, result.retryAfterSeconds);
    });
  });

  function onDeactivate() {
    const target = deactivateTarget;
    if (!target) return;
    startTransition(async () => {
      const result = await deactivateUserAction(target.id);
      setDeactivateTarget(null);
      if (result.ok) {
        setFeedback({ tone: "success", text: MESSAGES.deactivateDialog.done(target.name) });
        router.refresh();
        return;
      }
      fail(result.kind, result.message, result.retryAfterSeconds);
    });
  }

  return (
    <div className="space-y-3">
      <div role="status" aria-live="polite" className={feedback ? undefined : "sr-only"}>
        {feedback ? <Alert variant={feedback.tone}>{feedback.text}</Alert> : null}
      </div>

      <div className="stack-wrap card overflow-x-auto">
        <table className="stack-table w-full min-w-[46rem] border-collapse text-left text-sm">
          <caption className="sr-only">{t.caption}</caption>
          <thead className="text-xs font-medium text-muted-foreground">
            <tr>
              {columns.map((spec) => (
                <ColumnHeader
                  key={spec.name}
                  table="users"
                  prefix={USERS_PREFIX}
                  pageParam={null}
                  spec={spec}
                />
              ))}
              <th scope="col" className="px-4 py-3 font-medium">
                <span className="sr-only">{t.columns.actions}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => {
              const isSelf = user.id === currentUserId;
              const canAct = user.isActive && user.role !== "owner" && !isSelf;
              return (
                <tr
                  key={user.id}
                  className={cn(
                    "border-t border-border align-middle",
                    !user.isActive && "bg-muted/40",
                  )}
                >
                  <th scope="row" className="px-4 py-3 font-normal">
                    <span
                      className={cn("font-semibold", !user.isActive && "text-muted-foreground")}
                    >
                      {user.name}
                    </span>
                    {isSelf ? (
                      <Badge tone="muted" className="ml-2">
                        {MESSAGES.you}
                      </Badge>
                    ) : null}
                  </th>
                  <td className="px-3 py-3 break-all" data-label={t.columns.email}>
                    {user.email}
                  </td>
                  <td className="px-3 py-3" data-label={t.columns.role}>
                    <RolePill role={user.role} />
                  </td>
                  <td className="px-3 py-3" data-label={t.columns.status}>
                    <Badge tone={user.isActive ? "ok" : "muted"}>
                      {user.isActive ? t.active : t.inactive}
                    </Badge>
                  </td>
                  <td className="px-4 py-3">
                    {canAct ? (
                      <div className="flex w-full items-center gap-2 min-[1180px]:justify-end">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={t.changeRoleFor(user.name)}
                          disabled={isPending}
                          onClick={() => openRole(user)}
                        >
                          {t.changeRole}
                        </Button>
                        <span
                          aria-hidden="true"
                          className="mx-1 hidden h-6 w-px bg-border min-[1180px]:block"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={t.deactivateFor(user.name)}
                          disabled={isPending}
                          onClick={() => {
                            setFeedback(null);
                            setDeactivateTarget(user);
                          }}
                          className="ml-auto text-err hover:bg-err-soft hover:text-err min-[1180px]:ml-0"
                        >
                          {t.deactivate}
                        </Button>
                      </div>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Modal
        open={roleTarget !== null}
        title={roleTarget ? MESSAGES.roleDialog.title(roleTarget.name) : ""}
        onClose={closeRole}
        busy={isPending}
      >
        <form onSubmit={onChangeRole} noValidate className="space-y-3" aria-busy={isPending}>
          <FormField
            id="role-select"
            label={MESSAGES.roleDialog.role}
            error={roleForm.formState.errors.role?.message}
            hint={ROLE_HINTS[pickedRole]}
          >
            {(control) => (
              <Select {...control} {...roleForm.register("role")}>
                {ASSIGNABLE_ROLES.map((value) => (
                  <option key={value} value={value}>
                    {ROLE_TEXT[value]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={closeRole} disabled={isPending}>
              {MESSAGES.roleDialog.cancel}
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? MESSAGES.roleDialog.saving : MESSAGES.roleDialog.submit}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deactivateTarget !== null}
        title={deactivateTarget ? MESSAGES.deactivateDialog.title(deactivateTarget.name) : ""}
        confirmLabel={MESSAGES.deactivateDialog.confirm}
        danger
        pending={isPending}
        onConfirm={onDeactivate}
        onCancel={() => setDeactivateTarget(null)}
      >
        {MESSAGES.deactivateDialog.text}
      </ConfirmDialog>
    </div>
  );
}
