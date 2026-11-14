"use client";

/**
 * Ultimo recurso: se muestra cuando falla el propio layout (por ejemplo, la configuracion del sitio no se pudo
 * cargar). No conoce al tenant ni su idioma (justamente fallo la carga), asi que usa un texto neutro sin tema.
 */
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="es-AR">
      <body
        style={{
          fontFamily: "system-ui, sans-serif",
          margin: 0,
          padding: "4rem 1rem",
          textAlign: "center",
        }}
      >
        <meta name="robots" content="noindex" />
        <h1>No pudimos cargar esta página</h1>
        <p>Revisá tu conexión e intentá de nuevo.</p>
        <button
          type="button"
          onClick={reset}
          style={{ minHeight: "2.75rem", padding: "0 1rem", fontSize: "1rem" }}
        >
          Reintentar
        </button>
      </body>
    </html>
  );
}
