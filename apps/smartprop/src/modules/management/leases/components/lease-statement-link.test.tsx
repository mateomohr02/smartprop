// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { uuid } from "@/test/management-leases";
import { LeaseStatementLink } from "./lease-statement-link";

const id = uuid(1);

describe("LeaseStatementLink (D48 O-53)", () => {
  it.each(["owner", "admin"] as const)("%s ve el acceso a la cuenta corriente", (role) => {
    render(<LeaseStatementLink leaseId={id} status="active" role={role} />);
    const link = screen.getByRole("link", { name: "Ver cuenta corriente" });
    expect(link.getAttribute("href")).toContain(id);
  });

  it("el agente no ve el acceso", () => {
    render(<LeaseStatementLink leaseId={id} status="active" role="agent" />);
    expect(screen.queryByRole("link", { name: "Ver cuenta corriente" })).toBeNull();
  });

  it("un borrador no lo muestra a nadie", () => {
    render(<LeaseStatementLink leaseId={id} status="draft" role="owner" />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
