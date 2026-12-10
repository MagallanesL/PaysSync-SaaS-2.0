# Verificación del recorrido simplificado

El recorrido diario es **Actividades → Alumnos → Cuotas y cobros**. El nombre es el único dato obligatorio del alumno; para generar cuotas necesita una actividad asignada. Las cuotas se sincronizan al abrir Cuotas y cobros. Registrar un pago deja constancia del dinero recibido y no ejecuta una transferencia.

La guía «Empezá por acá» aparece en Inicio mientras falten pasos. Se puede ocultar desde ahí o desde **Configuración → Ayuda y primeros pasos**, donde también se puede volver a habilitar. La preferencia se recuerda por usuario y centro en este navegador. La guía de consulta «Cómo se usa» queda plegada en Configuración para evitar duplicarla en Inicio.

- `npm test`: filtros y componentes con Firebase simulado. Cubre cuotas futuras y pagadas, filtro por alumno, registro de pagos, fallas de lectura y escritura, alta sin DNI, acceso de consulta y guía inicial.
- `npm run build`: TypeScript y compilación de producción.
- `npm run dev:usability`: prueba aislada en `http://127.0.0.1:5180/app/dashboard`. Usa datos ficticios en memoria y no escribe en Firebase. Recargar restaura los datos.

En la prueba aislada se pueden abrir `?empty=1`, `?role=viewer`, `?fail=read` o `?fail=write` para revisar un centro nuevo, acceso de consulta y errores. Cubre Inicio, Actividades, Alumnos y Cuotas y cobros.

Estas pruebas no verifican presentación visual, foco de teclado, autenticación real, reglas de Firestore, suscripciones ni Mercado Pago. Las integraciones requieren un entorno Firebase de pruebas y la presentación necesita una revisión en navegador, también en móvil.
