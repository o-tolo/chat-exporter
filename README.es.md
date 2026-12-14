# Chat Exporter

[English](README.md) · **Español**

Guarda una conversación de ChatGPT, Claude o Gemini en un ZIP local con la transcripción y los archivos disponibles. Para continuar en otro servicio, abre un chat nuevo y adjunta lo que quieras compartir.

Chat Exporter está diseñado para Chrome 124 o posterior y navegadores compatibles basados en Chromium. Usa la sesión que ya tienes abierta. No hace falta compilar la extensión, obtener una clave de API ni contratar otra suscripción.

## Instalación

1. Descarga [chat-exporter-1.0.0.zip](dist/chat-exporter-1.0.0.zip) y descomprímelo en una carpeta que puedas conservar. Si ya tienes el repositorio, usa directamente la carpeta [`extension/`](extension/).
2. Abre `chrome://extensions` en Chrome y activa el **Modo de desarrollador**.
3. Haz clic en **Cargar descomprimida** y selecciona la carpeta que contiene directamente el archivo `manifest.json`. Puedes consultar la [guía de instalación de Chrome](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world?hl=es#load-unpacked).
4. En el menú de extensiones, fija Chat Exporter en la barra de herramientas para tenerlo a mano.

Mantén la carpeta en su ubicación. Las actualizaciones son manuales. Para desinstalar la extensión, pulsa **Quitar** en la página de extensiones. Antes de exportar chats confidenciales, consulta la [revisión de seguridad y el alcance de las pruebas](SECURITY.md) en inglés.

## Exportar una conversación

La interfaz está en inglés. Esta guía conserva los nombres de los botones y las opciones tal como aparecen en pantalla.

1. Inicia sesión en `chatgpt.com`, `claude.ai` o `gemini.google.com`. Abre una conversación guardada, espera a que termine la respuesta y pulsa el icono de Chat Exporter.
2. En la nueva pestaña, elige qué quieres incluir.
   - **Conversation and files** (conversación y archivos) solicita el historial y los archivos disponibles con tu sesión actual. Para Gemini, Chrome puede pedirte acceso a cuatro dominios de Google donde se alojan los archivos. Si deniegas el permiso, podrás exportar la transcripción.
   - **Visible text only** (solo texto visible) lee los mensajes que están cargados en la página. No realiza solicitudes de red ni incluye archivos adjuntos. Si necesitas mensajes anteriores, cárgalos primero.
3. Pulsa **Prepare export** (preparar exportación). Mantén abiertas las dos pestañas y no modifiques el chat. Revisa el número de mensajes, la lista de archivos (**File list**) y los avisos. Con **Add local files** puedes añadir los originales que falten u otros archivos de tu equipo. Los avisos originales se conservan en el informe.
4. Pulsa **Download ZIP** (descargar ZIP) y comprueba que la descarga haya terminado. Puedes copiar las instrucciones con **Copy prompt** antes de cerrar la pestaña o consultarlas más tarde en `START HERE.txt`.

## Continuar en otro chat

**El ZIP no está cifrado.** Puede contener mensajes privados, resultados de herramientas, código y documentos HTML con contenido activo. Revisa los archivos como texto sin formato antes de compartirlos.

1. Descomprime el ZIP. Comprueba el primer y el último mensaje en `conversation.md`. En `manifest.json` encontrarás los nombres, los tamaños y el estado de los archivos, además de los avisos.
2. Abre un chat nuevo y adjunta `conversation.md`, `manifest.json` y los archivos que quieras compartir. Si el servicio no admite Markdown, pega el texto. Las conversaciones largas pueden superar el límite de contexto del nuevo modelo.
3. Pega las instrucciones sugeridas e indica al nuevo asistente cómo quieres continuar.

El ZIP también incluye `conversation.json`, con los mensajes estructurados y las rutas relativas de los archivos. Según el contenido del chat, encontrarás las imágenes en `images/`, los adjuntos en `files/`, los documentos y otros contenidos reconstruidos en `artifacts/` y los archivos que hayas añadido en `supplemental/`.

## Cobertura y límites

| Servicio | Contenido que se incluye cuando está disponible | Posibles limitaciones |
| --- | --- | --- |
| ChatGPT | Chats normales y con GPT personalizados, archivos adjuntos, imágenes generadas, archivos del intérprete de código, documentos de Canvas e informes | Archivos caducados o alojados en servidores externos, paneles laterales sin guardar y formatos multimedia no compatibles |
| Claude | Mensajes, texto pegado, archivos originales, vistas previas, artefactos y archivos del espacio de trabajo | Archivos antiguos de los que solo queda el texto extraído, proyectos independientes y algunos artefactos alojados en línea |
| Gemini | Chats de distintas cuentas con sesión iniciada, imágenes, documentos descargables, Canvas e informes | Imágenes recodificadas, archivos de Google inaccesibles, tipos de adjunto desconocidos y aplicaciones integradas |

Chat Exporter exporta una conversación guardada cada vez. Por lo general, sigue la rama seleccionada o la última edición. El espacio de trabajo de Claude puede incluir archivos de otras ramas del mismo chat. Quedan fuera los enlaces compartidos, los chats sin guardar, la memoria de la cuenta y el estado interno del modelo.

La extensión usa interfaces web sin documentar. Un cambio en el sitio puede impedir la exportación o hacer que falte contenido sin previo aviso. El estado `saved` indica que el servicio devolvió datos del archivo. No garantiza una copia idéntica al original. Revisa los archivos marcados como `preview` (vista previa), `extracted text` (texto extraído), `size differs` (el tamaño no coincide) o `missing` (archivo ausente).

Si el historial no se carga, actualiza la página del chat y vuelve a abrir Chat Exporter desde la barra de herramientas. También puedes probar **Visible text only**. El ZIP debe ocupar menos de 4 GiB y puede contener hasta 65 534 entradas. Este límite incluye la transcripción y los metadatos. La memoria del navegador puede agotarse antes.

## Verificar el paquete y ejecutar las pruebas

Desde la raíz del repositorio, verifica el paquete existente **antes de volver a generarlo**. Estos comandos requieren `sha256sum` y `unzip`.

```sh
sha256sum --check dist/SHA256SUMS
unzip -t dist/chat-exporter-1.0.0.zip
```

Las sumas de comprobación permiten detectar cambios si dispones de una copia de confianza de `dist/SHA256SUMS`. No acreditan la identidad de quien publica el paquete.

Las pruebas sin conexión se han superado con Node.js 22.19.0, npm y Python 3. No necesitas instalar dependencias de npm.

```sh
npm test
```

Para volver a generar el paquete a partir de `extension/`, ejecuta `npm run package`. El [script de empaquetado](tools/package.js) sustituye tanto el ZIP de la versión como `dist/SHA256SUMS`.

[Licencia MIT](LICENSE) · [Créditos del código de terceros](extension/NOTICE.txt) · [Identificadores de los archivos originales en Git](review/upstream-blobs.txt)
