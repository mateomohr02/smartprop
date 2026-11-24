/** Reloj del servidor para la pantalla de suscripcion (una funcion aparte: el render no llama a `Date.now`). */
export function currentTimeMs(): number {
  return Date.now();
}
