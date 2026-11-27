import type { Metadata } from "next";
import { getSessionView } from "@/lib/auth/session";
import { LeaseWizard } from "@/modules/management/leases/components/lease-wizard";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { CREATE_PERSON_PATH, LEASE_NEW_PATH } from "@/modules/management/leases/lib/paths";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Nuevo contrato",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** G4 · Alta guiada de un contrato nuevo. */
export default async function NewLeasePage() {
  const [session, panel] = await Promise.all([getSessionView(), loadPanelSession(LEASE_NEW_PATH)]);
  return (
    <LeaseWizard
      role={session?.profile.role ?? "agent"}
      lease={null}
      initialStep={1}
      documents={[]}
      timeZone={resolveTimezone(sessionTimezone(panel))}
      createPersonHref={CREATE_PERSON_PATH}
    />
  );
}
