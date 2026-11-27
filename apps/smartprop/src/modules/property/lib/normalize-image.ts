import { MEDIA_MAX_BYTES, MEDIA_MIME_TYPES } from "@smartprop/shared";

/** Lado mayor maximo tras recomprimir. */
export const MAX_IMAGE_SIDE = 2560;
/** Calidades JPEG que se prueban, de mayor a menor, hasta entrar en el limite de tamano. */
const QUALITIES = [0.85, 0.7, 0.55] as const;

export type ImageKind = "image" | "floorplan";

export interface NormalizeOptions {
  kind: ImageKind;
  /** Foto sacada con la camara: tambien se convierte si el formato no es jpg/png/webp (p. ej. HEIC). */
  fromCamera?: boolean;
}

/**
 * Deja una imagen lista para subir. Si ya es valida (formato admitido y dentro del maximo) se devuelve la
 * misma instancia, sin tocarla. Si excede el maximo, o viene de la camara en un formato no admitido, se
 * decodifica respetando la orientacion EXIF y se recomprime a JPEG (lado mayor <= 2560 px, calidad ~0,85).
 * Devuelve `null` si el navegador no puede decodificarla o no se logra entrar en el limite: el llamador
 * muestra entonces el error de formato existente.
 */
export async function normalizeImage(file: File, options: NormalizeOptions): Promise<File | null> {
  const max = MEDIA_MAX_BYTES[options.kind];
  const allowed: readonly string[] = MEDIA_MIME_TYPES[options.kind];
  const typeOk = allowed.includes(file.type);
  const sizeOk = file.size <= max;
  if (typeOk && sizeOk) return file;
  // Formato no admitido pero de tamano valido, elegido en la galeria: no se convierte, sigue siendo error.
  if (sizeOk && !options.fromCamera) return file;
  if (typeof createImageBitmap !== "function") return null;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
  try {
    let scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
    // Si con la calidad minima no alcanza, se reduce de a poco la resolucion.
    for (let round = 0; round < 3; round++) {
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      for (const quality of QUALITIES) {
        const blob = await encodeJpeg(bitmap, width, height, quality);
        if (!blob) return null;
        if (blob.size <= max) {
          return new File([blob], jpegName(file.name), {
            type: "image/jpeg",
            lastModified: file.lastModified,
          });
        }
      }
      scale *= 0.75;
    }
    return null;
  } finally {
    bitmap.close?.();
  }
}

async function encodeJpeg(
  bitmap: ImageBitmap,
  width: number,
  height: number,
  quality: number,
): Promise<Blob | null> {
  try {
    if (typeof OffscreenCanvas === "function") {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.drawImage(bitmap, 0, 0, width, height);
      return await canvas.convertToBlob({ type: "image/jpeg", quality });
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, width, height);
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
  } catch {
    return null;
  }
}

function jpegName(name: string): string {
  const base = name.replace(/\.[^./\\]+$/, "");
  return `${base || "foto"}.jpg`;
}
