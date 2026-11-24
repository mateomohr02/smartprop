/**
 * `next/font/local` solo funciona dentro del build de Next (un transformador reemplaza la llamada por las clases y las
 * variables CSS). En pruebas (Vitest) su exportacion por defecto no es una funcion: se reemplaza por este modulo, que
 * devuelve la misma forma (`variable`, `className`, `style`) sin cargar ningun archivo.
 */
export default function localFont(options: { variable?: string }) {
  const variable = options.variable ?? "";
  return {
    className: `font-stub${variable}`,
    variable: `${variable.replace("--", "font_")}`,
    style: {},
  };
}
