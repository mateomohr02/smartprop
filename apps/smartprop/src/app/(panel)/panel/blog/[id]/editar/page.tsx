import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { ROUTES, blogEditPath } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { BlogLocked } from "@/modules/blog/components/blog-locked";
import { PostEditor } from "@/modules/blog/components/post-editor";
import { MESSAGES } from "@/modules/blog/messages";
import { loadPost } from "@/modules/blog/server/loaders";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Editar nota",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

/**
 * Edicion de una nota. Un id que no es de esta inmobiliaria responde 404 desde la API (nunca 403) y aca se muestra
 * "no encontramos esta nota": no se distingue de una nota inexistente.
 */
export default async function EditPostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const returnTo = blogEditPath(id);

  const [post, session, panelSession] = await Promise.all([
    loadPost(id, returnTo),
    getSessionView(),
    loadPanelSession(returnTo),
  ]);
  if (!post.ok && post.statusCode === 404) notFound();
  if (!post.ok && post.locked) return <BlogLocked />;
  if (!post.ok) {
    return (
      <Alert variant="error" className="space-y-2">
        <p className="font-medium">{MESSAGES.list.errorTitle}</p>
        <p>{MESSAGES.list.errorText}</p>
        <Link href={returnTo} className="font-medium underline underline-offset-2">
          {MESSAGES.list.retry}
        </Link>
        <p>
          <Link href={ROUTES.blog} className="underline underline-offset-2">
            {MESSAGES.editor.notFoundCta}
          </Link>
        </p>
      </Alert>
    );
  }
  return (
    <PostEditor
      // Cambiar de nota monta un editor nuevo con sus propios datos.
      key={post.data.id}
      post={post.data}
      role={session?.profile.role ?? "agent"}
      timeZone={resolveTimezone(sessionTimezone(panelSession))}
    />
  );
}
