# Plantilla de reporte de tarea (lo devuelve el subagente)

```markdown
## Reporte · Tarea <ID>

**Estado:** <terminada | bloqueada | parcial>   **Rama:** <rama>   **Último commit:** <hash>

### Qué cambió
- <archivo o módulo> — <qué y por qué, una línea>

### Pruebas
| Tipo | Archivos | Resultado (comando y salida resumida) |
|---|---|---|
| Unitarias | | |
| Integración | | |
| Contrato | | |
| Aislamiento | | |
| E2E | | |

### Criterios de aceptación
| # | Criterio | Cómo se verificó |
|---|---|---|

### Ramas de diagrama cubiertas
<L## · rama → prueba>

### Desvíos del diseño o del brief
<Ninguno | descripción y motivo>

### Supuestos tomados
<…>

### Dudas para el orquestador
<…>

### Lo que NO se hizo
<…>
```

**Reglas del reporte:** no afirmar que algo funciona sin la salida de la prueba que lo demuestra; si una prueba falla, decirlo con su salida; no ocultar desvíos.
