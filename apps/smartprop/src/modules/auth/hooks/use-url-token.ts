"use client";

import { useEffect, useState } from "react";

interface UrlToken {
  /** Token leido de `?token=`; vive solo en memoria. `null` si no vino. */
  token: string | null;
  /** `false` hasta que se leyo la URL (el primer render del servidor no la conoce). */
  ready: boolean;
}

/**
 * Lee `?token=` de la URL y lo quita de la barra de direcciones y del historial (`replaceState`) para que
 * no quede en el historial, en capturas ni en un `Referer`. Las rutas con token ademas mandan
 * `Referrer-Policy: no-referrer`. El token nunca se renderiza ni se guarda en storage.
 * Tolera el doble efecto de React StrictMode: la segunda lectura ya no encuentra el token y conserva el primero.
 */
export function useUrlToken(): UrlToken {
  const [state, setState] = useState<UrlToken>({ token: null, ready: false });

  useEffect(() => {
    const url = new URL(window.location.href);
    const found = url.searchParams.get("token");
    if (found !== null) {
      url.searchParams.delete("token");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
    }
    // Leer la URL solo es posible en el navegador, despues de montar.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState((previous) => ({ token: found ?? previous.token, ready: true }));
  }, []);

  return state;
}
