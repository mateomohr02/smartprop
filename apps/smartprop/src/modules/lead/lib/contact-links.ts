/**
 * Enlaces de contacto de un lead. El telefono sale de la API en E.164 (`+5493434123456`): solo se usan sus digitos
 * en `wa.me`. El email ya viene validado y normalizado; igual se vuelve a comprobar antes de armar `mailto:`.
 */
const E164 = /^\+[1-9]\d{7,14}$/;

/** `https://wa.me/<digitos>` o `null` si el telefono no es E.164 valido (no se arma un enlace a medias). */
export function whatsappHref(phone: string | null): string | null {
  if (phone === null || !E164.test(phone)) return null;
  return `https://wa.me/${phone.slice(1)}`;
}

export function telHref(phone: string | null): string | null {
  if (phone === null || !E164.test(phone)) return null;
  return `tel:${phone}`;
}

export function mailHref(email: string | null): string | null {
  if (email === null || !/^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/.test(email)) return null;
  return `mailto:${email}`;
}
