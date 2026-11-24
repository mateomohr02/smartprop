# Fuentes de la variante `editorial` (D44)

Autoalojadas (sin pedidos a terceros), licencia SIL Open Font License 1.1 (texto en `OFL-*.txt`).

- `newsreader-display-latin.woff2`: Newsreader (Production Type). Subconjunto latin-1 (ASCII, Latin-1 y la puntuacion
  tipografica de es, pt y en), instanciada con `opsz=40` y `wght` 300-400 (fontTools `instancer`): de 132 KB (variable
  completa) a 35 KB. Titulares y cifras.
- `hanken-grotesk-latin.woff2`: Hanken Grotesk (Hanken Design Co.). Subconjunto latin-1 y eje `wght` 400-600: de 35 KB
  a 18 KB. Texto de lectura, navegacion y botones (un peso 700 pedido por un componente compartido se resuelve a 600).

Los dos archivos suman 54 KB (antes 90 KB): en Lighthouse mobile con red 4G simulada cada 10 KB de fuente retrasa el
primer pintado unos 50 ms. Se cargan con `font-display: optional` y sin precarga (ver `../fonts.ts`): no compiten con la
foto de portada, que es el elemento LCP. Un caracter fuera del subconjunto (por ejemplo en el nombre de una marca) cae a la fuente de
respaldo con metricas ajustadas, sin romper el layout.

Origen: Google Fonts (fonts.gstatic.com, descarga unica al repositorio); recortadas con fontTools. Ninguno declara
nombre reservado.
