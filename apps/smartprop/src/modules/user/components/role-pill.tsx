import type { UserRole } from "@smartprop/shared";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { ROLE_TEXT } from "../messages";

const TONE = {
  owner: "bg-brand-700 text-white",
  admin: "",
  agent: "",
  superadmin: "",
} as const;

/** Rol en píldora: el dueño en azul pleno, el administrador en azul pálido y el agente apagado. */
export function RolePill({ role }: { role: UserRole }) {
  return (
    <Badge tone={role === "agent" ? "muted" : "neutral"} className={cn(TONE[role])}>
      {ROLE_TEXT[role]}
    </Badge>
  );
}
