# AGENTS.md

## Qué es esto

- Web estática sin build ni dependencias: `index.html` (estructura), `app.js` (toda la lógica), `styles.css`, PWA con `manifest.json` + `sw.js` (service worker que cachea el app shell; súbele la versión `CACHE` al cambiar assets — el botón «Forzar actualización» de Ajustes la usa para desregistrar el SW, borrar cachés `tareas-nfc*` y recargar con `?v=timestamp`) e iconos `icon-192.png`/`icon-512.png`/`icon-maskable-512.png`. Publicar = subir estos archivos a la raíz de un repo de GitHub Pages. No añadir frameworks, bundlers ni backend sin pedirlo antes: el requisito explícito del usuario es "lo más básico, sin nube".
- La UI está en español; mantener el español en textos nuevos.
- UX en dos vistas (decisión del usuario), solo dos niveles visuales: fondo claro con una fila de controles (toggle «Leer tarjeta» ↔ ✕ `#closeCardBtn` junto al engranaje `#advancedBtn`, sin cabecera, sin panel blanco ni título «Tarjeta») y la tarjeta oscura con el contenido. La principal (`#kidView`) es solo para los niños —saldo grande, siguiente logro, medallas e historial—; cerrar con ✕ solo descarga la vista, no borra la tarjeta. Toda la gestión (tareas, premios, correcciones, tarjeta, ajustes y el PIN) vive en `#advancedView`, con pestañas internas (`#tabPoints`, `#tabCard`, `#tabSettings`). No pongas acciones de gestión en la vista principal.

## Ejecución y verificación (no hay lint/test/build)

- Servir en local (desde esta carpeta): `python -m http.server 8765` y abrir `http://localhost:8765/`.
- Verificar: `curl.exe -s -o NUL -w "%{http_code}" http://localhost:8765/app.js` debe dar `200`, y cargar la página en Chrome headless y comprobar que se renderizan tareas/premios, p. ej.:
  `& 'C:\Program Files\Google\Chrome\Application\chrome.exe' --headless=new --disable-gpu --no-sandbox --virtual-time-budget=3000 --dump-dom http://localhost:8765/`
- En esta máquina `node` no está en el PATH (sí están `python` 3.13 y Chrome); no des por hecho `node --check`.
- Artefacto conocido: las capturas headless con `--window-size` < 500 se recortan por la derecha aunque la página esté bien; verificar layout con `--window-size=800,...`.

## Restricciones clave (no “arreglar” sin entenderlas)

- **Web NFC solo funciona en Chrome en Android con contexto seguro** (HTTPS de GitHub Pages, o `localhost`). En cualquier otro entorno `NFC_SUPPORTED` es falso y la app entra sola en **modo demo**: la tarjeta es un JSON en `localStorage` (`tareas-nfc.demo-card.v1`). El modo demo es intencional: permite probar todo el flujo en escritorio. No lo elimines al tocar NFC.
- **La fuente de verdad es la tarjeta, no el navegador.** Se escribe con dos registros NDEF: primero una URI a la propia app (`appCardUrl()`, con `?origen=tarjeta`) para que Android abra la web al pasar la tarjeta con la app cerrada, y después el estado del niño como token firmado tipo JWT `v1.<cabecera>.<payload>.<firma>` (payload = JSON con `app:"tareas-nfc"`, `v`, `name`, `avatar`, `points`, `total`, `tasks`, `rewards`, `seq`, `history` máx. 5, validado por `normalizeCard()`; firma HMAC-SHA256 con clave PBKDF2 derivada del PIN, 100k iteraciones — compromiso aceptado por el usuario: PIN corto = disuasión, no seguridad fuerte). La verificación solo ocurre con la sesión desbloqueada (clave solo en memoria); sin desbloquear se muestra «sin verificar» y una **firma inválida bloquea escrituras** (salvo reescritura confirmada en la pestaña Tarjeta, vía de migración tras cambiar el PIN). Las tarjetas antiguas con JSON plano se aceptan como `legacy`. `parseCardFromEvent` busca el JSON entre todos los registros, así que las tarjetas antiguas (solo texto) siguen leyéndose. Si cambias el esquema: sube `v`, normaliza con compatibilidad hacia atrás y vigila el tamaño (objetivo NTAG215, ~504 bytes; `writeCard` rechaza >640 contando también la URL). El botón «Actualizar esta tarjeta» reescribe el mismo estado en formato nuevo sin tocar puntos ni `seq`. Al abrirse con `?origen=tarjeta` la app intenta autoescanear (`startRead(true)`); si Chrome lo rechaza por falta de gesto, cae al botón «Leer tarjeta» destacado. En cualquier caso hace falta un segundo toque físico de la tarjeta: la página no estaba escuchando cuando la tarjeta abrió la app.
- **Doble toque obligatorio:** leer (`readCard`) y luego escribir (`writeCard`) son operaciones NFC separadas; `performAction()` calcula el nuevo estado con `applyAction()` (clonado, sin mutar el actual) y solo actualiza `currentCard` tras escribir con éxito. Si la escritura falla, la UI no debe cambiar. Respetar el flag `busy` para evitar reentradas.
- `localStorage` (`tareas-nfc.settings.v1`) guarda solo ajustes del dispositivo: tareas, premios y hash del PIN. El catálogo base (tareas/premios) se lee de `tareas.json` en la raíz del repo (`loadExternalCatalog()`, red primero vía SW; editable a mano en GitHub) y los valores del código (`DEFAULT_SETTINGS`) son el último respaldo sin conexión. Precedencia: si el móvil ya guardó ajustes a mano, mandan esos; «Restaurar valores por defecto» vuelve al catálogo del archivo. Exportar/importar JSON es el mecanismo de copia entre móviles; sin nube, perder el móvil solo pierde ajustes no exportados, nunca los puntos (están en la tarjeta).
- PIN inicial `1234` cuando `pinHash` es `null`. El hash es un djb2 local trivial: es un bloqueo de cortesía, no seguridad real (el repo de GitHub Pages es público; no metas secretos en el código).
- **Deshacer** (`undo`) saca la última entrada de `history` y revierte contadores según su tipo (`task`/`reward`/`manual`). Si cambias el formato de `history` o añades tipos, actualiza `applyAction` en los tres casos.
- Logros **individuales** por niño usando sus propios contadores (`ACHIEVEMENTS`): decisión explícita del usuario de no fomentar competición entre hermanos. No añadir rankings ni comparativas.

## Commits

- Termina todo mensaje de commit con el pie `Co-Authored with AI (<nombre y versión del modelo>)`, usando el nombre/versión del modelo de la sesión que escribe el código (en esta sesión: Muse Ember 1.1 Free). Inclúyelo también cuando el commit lo haga un subagente o una herramienta.

## Estado pendiente

- Confirmado por el usuario: Chrome en Android funciona con tarjetas NXP MIFARE Classic 1K formateadas como NDEF (además del modo demo en escritorio). Las NTAG215 (Type 2) siguen siendo la opción estándar sin formatear. Si una tarjeta concreta falla, el ajuste va en `readCard`/`writeCard`, no en el resto de la app.
