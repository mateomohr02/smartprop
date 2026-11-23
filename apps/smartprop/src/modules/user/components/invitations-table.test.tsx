// @vitest-environment jsdom
import type { InvitationDto } from "@smartprop/shared";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import type { ActionResult } from "../types/action-result";

const { refresh, resend } = vi.hoisted(() => ({ refresh: vi.fn(), resend: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  usePathname: () => "/panel/x",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../actions/user.actions", () => ({ resendInvitationAction: resend }));

import { InvitationsTable } from "./invitations-table";

const INVITATION: InvitationDto = {
  id: "7d1c5f0e-2a3b-4c4d-8e9f-0a1b2c3d4e5f",
  email: "rita@example.com",
  name: "Rita Reenvio",
  role: "agent",
  status: "pending",
  expiresAt: "2026-12-01T12:00:00.000Z",
};

const fail = (over: Partial<Extract<ActionResult<unknown>, { ok: false }>>) => ({
  ok: false as const,
  kind: "unknown" as const,
  statusCode: 500,
  message: "",
  fieldErrors: [],
  ...over,
});

afterEach(() => vi.clearAllMocks());

function setup() {
  render(<InvitationsTable invitations={[INVITATION]} timeZone="America/Argentina/Buenos_Aires" />);
  return userEvent.setup();
}

const button = () => screen.getByRole("button", { name: "Reenviar invitación a Rita Reenvio" });

describe("InvitationsTable · reenviar invitacion", () => {
  it("envia el id, muestra el estado de carga y confirma en una region aria-live", async () => {
    let finish: (value: ActionResult<InvitationDto>) => void = () => undefined;
    resend.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const user = setup();
    await user.click(button());
    expect(resend).toHaveBeenCalledWith(INVITATION.id);
    await waitFor(() => expect((button() as HTMLButtonElement).disabled).toBe(true));
    expect(button().textContent).toBe("Reenviando…");
    finish({ ok: true, data: INVITATION });
    const live = await screen.findByText(
      "Enviamos un enlace nuevo a Rita Reenvio; vence en 30 minutos.",
    );
    expect(live.closest("[aria-live='polite']")).not.toBeNull();
    expect(button().textContent).toBe("Reenviar invitación");
  });

  it("409 ya aceptada: lo dice y actualiza la lista", async () => {
    resend.mockResolvedValue(
      fail({ kind: "conflict", statusCode: 409, code: "INVITATION_ALREADY_ACCEPTED" }),
    );
    const user = setup();
    await user.click(button());
    expect(await screen.findByText(/Rita Reenvio ya aceptó la invitación/)).toBeTruthy();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("409 vencida: sugiere invitar de nuevo", async () => {
    resend.mockResolvedValue(
      fail({ kind: "conflict", statusCode: 409, code: "INVITATION_EXPIRED" }),
    );
    const user = setup();
    await user.click(button());
    expect(
      await screen.findByText(/venció y no se puede reenviar.*Invitala de nuevo/),
    ).toBeTruthy();
  });

  it("404: avisa y actualiza la lista; 429: pide esperar", async () => {
    resend.mockResolvedValueOnce(fail({ kind: "not_found", statusCode: 404 }));
    const user = setup();
    await user.click(button());
    expect(
      await screen.findByText("No encontramos esta invitación. Actualizamos la lista."),
    ).toBeTruthy();
    expect(refresh).toHaveBeenCalledTimes(1);

    resend.mockResolvedValueOnce(fail({ kind: "rate_limited", statusCode: 429 }));
    await user.click(button());
    expect(await screen.findByText(/Hiciste muchos intentos seguidos/)).toBeTruthy();

    resend.mockResolvedValueOnce(
      fail({ kind: "rate_limited", statusCode: 429, retryAfterSeconds: 90 }),
    );
    await user.click(button());
    expect(await screen.findByText(/Esperá 2 minutos y probá de nuevo/)).toBeTruthy();
  });

  it("axe sin violaciones graves", async () => {
    setup();
    expect(await seriousViolations(document.body)).toEqual([]);
  });
});
