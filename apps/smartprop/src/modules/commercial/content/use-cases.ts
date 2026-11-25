import type { IconName } from "../components/icons";

/**
 * Casos de uso: situaciones de todos los dias en una inmobiliaria y lo que SmartProp muestra para resolverlas.
 * Se muestran en la home y en «Cómo funciona». Salen solo de funciones que ya incluye el plan Base (`plans.ts`,
 * `home.ts`): sin cifras ni claims.
 */
export const USE_CASES = {
  title: "Para qué te sirve en el día a día",
  lead: "Situaciones de todos los días en una inmobiliaria, y lo que SmartProp te muestra para resolverlas.",
  items: [
    {
      icon: "chart",
      situation: "Una propiedad tiene muchas visitas y casi ninguna consulta",
      answer:
        "Ves visitas y consultas de cada propiedad lado a lado. Sabés cuál revisar: el precio, las fotos o la descripción.",
    },
    {
      icon: "route",
      situation: "Pagaste una campaña en redes y no sabés si sirvió",
      answer:
        "Armás un link con UTM para cada campaña y ves cuántas visitas y consultas trajo cada una.",
    },
    {
      icon: "building",
      situation: "Te piden algo que no tenés en cartera",
      answer:
        "Las búsquedas sin resultados te muestran qué zonas y tipos de propiedad busca la gente en tu sitio. Sabés qué salir a captar.",
    },
    {
      icon: "chat",
      situation: "Un propietario te pregunta cómo va su propiedad",
      answer:
        "Le mostrás cuántas visitas y consultas tuvo su publicación, en lugar de un «se está moviendo».",
    },
    {
      icon: "users",
      situation: "Varias personas atienden las consultas",
      answer:
        "Cada consulta queda en el CRM con su estado y sus visitas agendadas. El equipo las sigue desde el mismo panel y ninguna se pierde.",
    },
    {
      icon: "globe",
      situation: "No querés depender solo de los portales",
      answer:
        "Compartís el link de tu propio sitio, con tu marca, y las consultas te llegan directo a vos.",
    },
  ],
} as const satisfies {
  title: string;
  lead: string;
  items: readonly { icon: IconName; situation: string; answer: string }[];
};
