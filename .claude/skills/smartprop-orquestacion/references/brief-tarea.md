# Plantilla de brief de tarea

Completar todos los campos. Un brief vago produce trabajo que hay que rehacer.

```markdown
## Tarea <ID> · <título corto>

**Rol:** <platform-engineer | contracts-engineer | backend-engineer | site-engineer | panel-engineer | qa-engineer | security-reviewer>
**Hito:** <M#>   **Rama:** feat/<m#>-<id>-<slug>   **Depende de:** <IDs ya integrados>

### Objetivo
<Qué debe quedar funcionando, en una o dos frases, en términos del usuario o del sistema.>

### Contexto obligatorio (leer antes de empezar)
- Decisiones: <D# con el motivo por el que aplican>
- Diagramas: <L## / E## / A## y qué ramas de cada uno>
- Pantallas: <S# / P# / B# del prototipo y estados a respetar>
- Casos de prueba de origen: <SEC-## / FUN-## / MET-## / NF-##>
- Skills: <backend-standards | frontend-standards | smartprop-aislamiento | smartprop-pruebas>

### Alcance
- **Archivos y directorios que podés modificar:** <lista exacta>
- **No modificar:** <lista; por defecto, todo lo demás>
- **Contrato a usar (no cambiar):** <schemas de packages/shared>

### Criterios de aceptación
1. <Comportamiento verificable 1>
2. <…>
3. Pruebas: <unitarias, integración, contrato, aislamiento, E2E> que deben existir y pasar.

### Fuera de alcance
<Lo que parece relacionado pero no se hace en esta tarea.>

### Si encontrás un problema de diseño
Detenete y reportalo en el reporte, en "Dudas para el orquestador". No decidas por tu cuenta.
```
