import { PostMediaSignRequestSchema } from "@smartprop/shared";
import { UploadError, uploadToCloudinary } from "@/lib/api/cloudinary-upload";
import { signPostMediaAction } from "../actions/post.actions";
import { MESSAGES, failureText } from "../messages";

export type BlogUploadResult =
  { ok: true; publicId: string; cloudName: string } | { ok: false; message: string };

/**
 * Sube una imagen del blog (portada o imagen del cuerpo) directo a Cloudinary con la firma de la API
 * (`POST /posts/media/sign`). La carpeta (`smartprop/<tenant>/blog`) la fija la API desde la sesion: el panel solo
 * reenvia los parametros firmados, nunca elige donde se sube. Solo imagenes.
 */
export async function uploadBlogImage(
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<BlogUploadResult> {
  const request = PostMediaSignRequestSchema.safeParse({
    type: "image",
    contentType: file.type,
    sizeBytes: file.size,
  });
  if (!request.success) {
    return { ok: false, message: request.error.issues[0]?.message ?? MESSAGES.upload.onlyImages };
  }
  const signed = await signPostMediaAction(request.data);
  if (!signed.ok) {
    return { ok: false, message: failureText(signed.kind, signed.code, signed.message) };
  }
  try {
    const { publicId } = await uploadToCloudinary(file, signed.data, {
      ...(onProgress ? { onProgress } : {}),
    });
    return { ok: true, publicId, cloudName: signed.data.cloudName };
  } catch (error) {
    const rejected = error instanceof UploadError && error.kind === "rejected";
    return { ok: false, message: rejected ? MESSAGES.upload.rejected : MESSAGES.upload.network };
  }
}
