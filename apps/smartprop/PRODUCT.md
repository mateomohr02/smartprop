# Producto: SmartProp (apps/smartprop)

## Qué es

SmartProp (Smart Business, `smartbusiness.ar/smartprop`) es un SaaS multi-tenant para inmobiliarias chicas y regionales de Argentina. Cada inmobiliaria recibe un sitio web propio y un panel para cargar propiedades, atender consultas (CRM de leads), ver métricas y publicar un blog. Un backoffice de superadmin (Smart Business) da de alta y supervisa inmobiliarias.

Esta app (`apps/smartprop`) contiene: el sitio comercial, el login, el **panel de la inmobiliaria** (`/smartprop/panel`, pantallas P0 a P8) y el **backoffice** (`/smartprop/admin`).

## Usuarios

- **Dueño / administrador / agente de una inmobiliaria chica.** Poco tiempo, poca costumbre técnica, a menudo desde el celular entre visitas. Quiere saber en segundos: qué consultas entraron, qué propiedades tiene activas, qué le trae gente.
- **Superadmin (Smart Business, una persona).** Opera desde escritorio; revisa inmobiliarias, errores y salud del sistema. Nunca ve datos personales de los leads de un tenant.

## Modo de diseño

Panel y backoffice: **Operate** (el usuario completa una tarea). Escaneable, consistente, familiar. La marca vive en detalles precisos, no en decoración.

## Personalidad de marca

Profesional, clara, tranquila, de inmobiliaria seria: sobria y fácil de entender. Nada cargado ni "tech". Español rioplatense neutro en la interfaz.

## Anti-referencias

- El diseño visual anterior (azul marino plano con bordes grises, todo igual de importante).
- Degradés decorativos, brillos azules, violeta, sombras pesadas, emojis como iconos.
- Paneles saturados de tarjetas del mismo tamaño sin jerarquía.

## Principios

1. **Mobile first**: se diseña a 390 px y se extiende a 768 y 1440. Las tablas pasan a tarjetas apiladas, nunca a scroll horizontal de página.
2. **Un acento**: el azul de marca para la acción primaria y los datos destacados.
3. **Estados completos**: cargando (esqueletos con la forma final), vacío con acción, error legible, bloqueado por plan, pago vencido.
4. **Accesible**: contraste AA, foco visible, objetivos táctiles de 44 px, `prefers-reduced-motion` respetado.
5. **La API decide los permisos**: ocultar un botón no es control de acceso.

## Fuera de alcance de este documento

Plantilla del sitio de cada inmobiliaria (`apps/site`): sus colores salen del tema del tenant.
