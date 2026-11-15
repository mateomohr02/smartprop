import type { Metadata } from "next";
import { getSessionView } from "@/lib/auth/session";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { ROUTES } from "@/config/routes";
import { BlogLocked } from "@/modules/blog/components/blog-locked";
import { PostEditor } from "@/modules/blog/components/post-editor";
import { loadPosts } from "@/modules/blog/server/loaders";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Nueva nota",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * Nota nueva. Antes de abrir el editor se hace una lectura minima del blog: si el plan no lo incluye (403
 * `FEATURE_NOT_AVAILABLE`) se muestra "disponible en otro plan" en lugar de un formulario que no se puede guardar.
 */
export default async function NewPostPage() {
  const [probe, session, panelSession] = await Promise.all([
    loadPosts("?pageSize=1", ROUTES.blogNew),
    getSessionView(),
    loadPanelSession(ROUTES.blogNew),
  ]);
  if (!probe.ok && probe.locked) return <BlogLocked />;
  return (
    <PostEditor
      post={null}
      role={session?.profile.role ?? "agent"}
      timeZone={resolveTimezone(sessionTimezone(panelSession))}
    />
  );
}
