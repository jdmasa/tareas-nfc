# 🏠 Tareas NFC — Household Tasks NFC

[Español](#español) · [English](#english)

> **En vivo / Live:** https://jdmasa.github.io/tareas-nfc/

## 📱 Capturas / Screenshots

<table>
  <tr>
    <td align="center"><img src="screenshots/01-inicio.png" width="250" alt="Inicio sin tarjeta, botón Leer tarjeta y engranaje de Avanzado / Home screen with no card loaded"><br><sub><b>Inicio / Home</b><br>Sin tarjeta / No card loaded</sub></td>
    <td align="center"><img src="screenshots/02-tarjeta-leida.png" width="250" alt="Tarjeta de un niño con saldo, siguiente logro, medallas e historial / Child card with balance, next achievement, badges and history"><br><sub><b>Tarjeta leída / Card read</b><br>Saldo, logros e historial / Balance &amp; history</sub></td>
    <td align="center"><img src="screenshots/03-avanzado.png" width="250" alt="Vista Avanzado con tareas y premios / Advanced view with chores and rewards"><br><sub><b>Avanzado / Advanced</b><br>Tareas y premios / Chores &amp; rewards</sub></td>
  </tr>
</table>

---

## Español

**Tareas NFC** es una web-app (PWA) para gamificar las tareas del hogar de tus hijos sin servidor, sin base de datos y sin cuentas. Cada niño tiene una tarjeta NFC física que actúa como su monedero: los puntos, los logros y el historial **viven en la tarjeta**, no en ningún servidor. El padre o la madre acerca la tarjeta a su móvil Android, elige la tarea hecha y los puntos se suman escribiéndolos de nuevo en la tarjeta. Los puntos se canjean por premios con aprobación parental (PIN).

### Cómo funciona

1. La tarjeta guarda dos registros NDEF: una **URI a esta web** (al pasarla con la app cerrada, Android abre la PWA directamente) y el **estado del niño firmado** (nombre, puntos, totales, últimos movimientos).
2. Al abrirse desde la tarjeta, la app intenta leerla automáticamente; Chrome puede exigir un segundo toque físico —es normal— o directamente tocar **Leer tarjeta** y acercarla otra vez.
3. La pantalla principal es solo para los niños: avatar, **saldo en grande**, siguiente logro, medallas individuales e historial. Sin rankings entre hermanos.
4. Todo lo demás vive tras el engranaje **⚙️ Avanzado**: tareas y premios, correcciones, crear/actualizar tarjetas, PIN, editar el catálogo y forzar la actualización de la PWA.

### Características

- **Tarjeta = monedero.** Sin servidor ni nube: si pierdes el móvil, sus tarjetas siguen teniendo los puntos. Las tarjetas antiguas en JSON plano siguen leyéndose y se migran al formato firmado al reescribirlas.
- **Firma anticambio (nivel casero).** El estado viaja como token tipo JWT (`v1.cabecera.payload.firma`) firmado con HMAC-SHA256 y clave derivada del PIN (PBKDF2). Si alguien edita los puntos con otra app NFC, la app lo detecta (`🚨 Firma no válida`) y bloquea escrituras. *Ojo:* no es cifrado y un PIN corto es fuerza-brutable offline — es una disuasión frente a cambios casuales, no seguridad bancaria.
- **Catálogo editable** en [`tareas.json`](tareas.json) (tareas y premios, con icono, nombre y puntos). Edítalo directamente en GitHub. Los ajustes guardados a mano en la app tienen precedencia sobre el archivo en ese dispositivo.
- **PWA instalable** en Android (icono en el inicio, pantalla completa y funcionamiento sin conexión gracias al service worker). Incluye botón «Forzar actualización» por si una novedad tarda en cargar.
- **Modo demo** automático donde no hay Web NFC (escritorio, iPhone): la tarjeta simulada vive en el navegador, ideal para probar el flujo.
- **Adhesivos imprimibles:** [`imprimir-tarjetas.html`](imprimir-tarjetas.html) genera dos adhesivos a tamaño real (85,6 × 53,98 mm) en blanco y negro para imprimir en A4 y recortar, con el nombre y el avatar en contorno de cada niño (para colorear), y el reverso con banda magnética junto al anverso en la misma hoja.

### Requisitos

- **Android con Chrome** (Web NFC solo existe ahí; requiere contexto seguro: HTTPS de GitHub Pages o `localhost`).
- Una tarjeta NFC por niño: **NTAG215** (recomendada, lista para NDEF) o **MIFARE Classic 1K formateada como NDEF** (funciona, verificado).

### Primeros pasos

1. Abre la [web](https://jdmasa.github.io/tareas-nfc/) en Chrome y, desde el menú ⋮, elige **Instalar aplicación** / **Añadir a la pantalla de inicio**.
2. Pulsa ⚙️ y desbloquea con el PIN inicial **`1234`** (cámbialo en *Ajustes*).
3. En *Avanzado → 💳 Tarjeta*, escribe el nombre del niño y crea su tarjeta acercando una tarjeta en blanco.
4. Desde entonces: pasar la tarjeta abre la app, se lee sola (o con *Leer tarjeta*), y en *Avanzado → ⭐ Puntos y premios* se suman tareas y se canjean premios.

### Desarrollo local

Sin build ni dependencias — HTML, CSS y JS planos:

```bash
python -m http.server 8765   # desde la raíz del repo
# abre http://localhost:8765/
```

Para publicar basta subir los archivos de la raíz a un repo de GitHub y activar **GitHub Pages** desde la rama `main`. La estructura: `index.html` (vistas), `app.js` (toda la lógica), `styles.css`, `tareas.json` (catálogo), `manifest.json` + `sw.js` + iconos (PWA).

### Limitaciones conocidas

- iPhone/Safari no soporta Web NFC (ahí solo funciona el modo demo).
- Perder una tarjeta es perder sus puntos: no hay copia en ningún servidor. Los ajustes del móvil sí se pueden exportar/importar (JSON) entre dispositivos.
- Los ajustes del catálogo guardados en la app viven solo en ese móvil; el `tareas.json` del repo es la fuente para dispositivos nuevos.

---

## English

**Tareas NFC** is a web app (PWA) to gamify your kids' household chores with no server, no database and no accounts. Each child has a physical NFC card as their wallet: points, achievements and history **live on the card**, not on any server. A parent taps the card with their Android phone, picks the completed chore and the points are written back to the card. Points can be exchanged for rewards with parental approval (PIN).

### How it works

1. The card stores two NDEF records: a **URI to this website** (tapping the card with the app closed opens the PWA directly) and the child's **signed state** (name, points, totals, recent history).
2. When opened from the card, the app tries to read it automatically; Chrome may require a second physical tap — that's normal — or just tap **Read card** and tap the card again.
3. The home screen is for the kids only: avatar, **big balance**, next achievement, individual badges and history. No leaderboards between siblings.
4. Everything else lives behind the gear **⚙️ Advanced**: chores and rewards, corrections, creating/updating cards, PIN, editing the catalogue and forcing PWA updates.

### Features

- **The card is the wallet.** No server or cloud: lose your phone and the cards still hold the points. Legacy plain-JSON cards still read fine and migrate to the signed format when rewritten.
- **Tamper-evident signing (home-grade).** State travels as a JWT-like token (`v1.header.payload.signature`) signed with HMAC-SHA256 using a PIN-derived key (PBKDF2). If someone edits points with another NFC app, the app detects it (`🚨 Invalid signature`) and blocks writes. *Note:* this is not encryption, and a short PIN is offline brute-forceable — it deters casual tampering, it is not bank-grade security.
- **Editable catalogue** in [`tareas.json`](tareas.json) (chores and rewards with icon, name and points). Edit it right on GitHub. In-app saved settings take precedence over the file on that device.
- **Installable PWA** on Android (home-screen icon, full screen, offline support via service worker), including a "Force update" button if a change is slow to appear.
- **Automatic demo mode** where Web NFC is unavailable (desktop, iPhone): a simulated card lives in the browser, handy for trying the flow.
- **Printable stickers:** [`imprimir-tarjetas.html`](imprimir-tarjetas.html) makes two true-size stickers (85.6 × 53.98 mm) in black & white to print on A4 and cut out, with each child's name and outline avatar (to colour in), plus magnetic-stripe backs next to the fronts on the same sheet.

### Requirements

- **Android with Chrome** (Web NFC only exists there; needs a secure context: GitHub Pages HTTPS or `localhost`).
- One NFC card per child: **NTAG215** (recommended, NDEF-ready) or **MIFARE Classic 1K formatted as NDEF** (works, verified).

### Getting started

1. Open the [website](https://jdmasa.github.io/tareas-nfc/) in Chrome and, from the ⋮ menu, choose **Install app** / **Add to Home screen**.
2. Tap ⚙️ and unlock with the initial PIN **`1234`** (change it under *Settings*).
3. Under *Advanced → 💳 Card*, enter the child's name and create their card by tapping a blank card.
4. From then on: tapping the card opens the app and reads itself (or via *Read card*), and *Advanced → ⭐ Points & rewards* adds chores and redeems prizes.

### Local development

No build step or dependencies — plain HTML, CSS and JS:

```bash
python -m http.server 8765   # from the repo root
# open http://localhost:8765/
```

To publish, push the root files to a GitHub repo and enable **GitHub Pages** from the `main` branch. Layout: `index.html` (views), `app.js` (all logic), `styles.css`, `tareas.json` (catalogue), `manifest.json` + `sw.js` + icons (PWA).

### Known limitations

- iPhone/Safari does not support Web NFC (demo mode only there).
- Losing a card means losing its points: there is no server backup. Phone settings can be exported/imported (JSON) between devices.
- Catalogue tweaks saved in the app live only on that phone; the repo's `tareas.json` is the source for new devices.
