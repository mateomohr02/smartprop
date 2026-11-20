---
version: 1
slug: "src-app-panel"
primary_target: "src/app/(panel)"
related_targets: ["src/app/(admin)"]
---

Scope: panel de la inmobiliaria (/smartprop/panel) y backoffice de superadmin (/smartprop/admin). Modo Operate. Es la misma interfaz para los dos; cambia quién entra (tenant o superadmin) y qué secciones ve.

Audience/job: dueño, admin o agente de una inmobiliaria chica, desde el celular entre visitas y a pleno día. Lo primero que necesita es el resumen de números de la semana. El superadmin opera desde escritorio con el mismo shell y una marca visible de Backoffice.

Constraints: no cambian rutas, contratos, permisos ni textos funcionales. Skeletons en cada pantalla. Mobile first, con 390 px como referencia. Las tablas pasan a tarjetas apiladas en el celular.

## Direction contract

THESIS: un panel de trabajo que lleva el azul metálico del logo de SmartProp como su chasis. La marca es la estructura (barra lateral, acción primaria, dato destacado), no un acento perdido sobre gris. Rechaza el panel gris con un solo acento.
OWN-WORLD: barra lateral (y en el celular, la barra superior) en metal vertical azul (#0B3FB2 → #0D5FDA, con un brillo leve). El ítem activo va en una píldora blanca con texto #0046CE. El lienzo es #F3F6FB, con tinte azul. Las tarjetas son blancas, con radio de 16 px, solo sombra y sin borde. La acción primaria es una píldora en metal diagonal con sombra azul. Los números van en Plus Jakarta Sans con cifras tabulares y el texto en Inter. Los gráficos son barras azules; la barra del período actual va en metal y el resto en #DBE8FF.
STORY: abre el panel y en 3 segundos sabe cuántas propiedades tiene activas, cuántas visitas tuvo y cuántas consultas le faltan responder. Un toque lo lleva a responder.
FIRST VIEWPORT: a 390 px va una barra superior metal con el logo, el nombre de la inmobiliaria y el avatar. Debajo, "Hola, {nombre}" y el selector de período. Luego una tarjeta ancha de visitas de 7 días con su número grande, la variación y la minibarra, y dos tarjetas lado a lado: Activas 25/29 y Consultas 12 con «3 sin responder». Después, Consultas recientes y abajo la navegación fija de 4 secciones. En escritorio, la barra lateral metal a la izquierda y la misma grilla en 3 columnas.
FORM: dirección fijada por el humano; seed: none (pinned): «Quiero que el color principal sea el azul de smarprop simil metálico quizás con un leve gradiente. Como los logos que te dejo. Esto para los paneles de administración. En ambos casos la interfaz sería casi la misma solo que cambia quién ingresa superadmin o tenantes.»
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
