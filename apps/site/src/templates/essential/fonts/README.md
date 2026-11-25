# Fuentes de la variante `essential` (D44)

Autoalojadas (sin pedidos a terceros), licencia SIL Open Font License 1.1 (texto en `OFL-*.txt`).

- `schibsted-grotesk-latin1.woff2`: Schibsted Grotesk (Schibsted Media Group / Bakken & Baeck). Titulos y texto. Subconjunto
  latin-1 (ASCII, Latin-1 y la puntuacion tipografica de es, pt y en: comillas, rayas, vineta, puntos suspensivos, euro y
  menos) y eje `wght` 400-700 (se usan 400, 500, 600 y 700; un 800 pedido por un componente compartido se resuelve a 700).
  De 46,7 KB a 34,4 KB.
- `geist-mono-latin1.woff2`: Geist Mono (Vercel). Solo cifras (precios, superficies, fechas, conteos, matricula). Mismo
  subconjunto y `wght` 400-700. De 23,1 KB a 13,6 KB.

Los dos suman 48 KB (antes 70 KB). Se cargan con `font-display: swap` y sin precarga (ver `../fonts.ts` y el README de la
variante, «Verificacion»). Un caracter fuera del subconjunto (por ejemplo en el nombre de una marca) cae a la fuente de
respaldo con metricas ajustadas, sin romper el layout.

Origen: Google Fonts (descarga unica al repositorio); recortadas con fontTools (`instancer` para el rango de pesos y
`subset` con `--layout-features=kern,liga,ccmp,locl,mark,mkmk,tnum,pnum`). Ninguna declara nombre reservado.
