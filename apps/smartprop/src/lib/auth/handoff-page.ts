/** Escapa texto para usarlo en contenido o en un atributo HTML entre comillas dobles. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Pagina intermedia del ingreso con Google (D28): se muestra mientras el navegador carga el panel (el arranque en frio de la
 * funcion tarda). Sin scripts: navega con `<meta http-equiv="refresh">` y deja un enlace de respaldo. `destination` es una URL
 * absoluta armada por el servidor (nunca un dato del pedido); igual se escapa. Colores literales de la marca del panel.
 */
export function buildHandoffPage(destination: string): string {
  const url = escapeHtml(destination);
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<meta http-equiv="refresh" content="0;url=${url}">
<title>Ingresando a tu panel…</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f3f6fb;color:#0c1630;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{text-align:center;padding:24px}
.spinner{width:40px;height:40px;margin:0 auto 20px;border:4px solid #e8f0fe;border-top-color:#0046ce;border-radius:50%;animation:spin .8s linear infinite}
p{margin:0 0 12px;font-size:1.125rem;font-weight:600}
a{color:#0046ce;font-size:.9375rem}
a:focus-visible{outline:2px solid #0046ce;outline-offset:2px}
@keyframes spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.spinner{animation-duration:2.4s}}
</style>
</head>
<body>
<main role="status" aria-live="polite" aria-busy="true">
<div class="spinner" aria-hidden="true"></div>
<p>Ingresando a tu panel…</p>
<a href="${url}">Continuar</a>
</main>
</body>
</html>
`;
}
