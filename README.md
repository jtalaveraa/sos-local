# SOS Local — Botón de emergencia individual (PWA)

Aplicación web instalable que, al presionar un botón, vibra el teléfono, obtiene la ubicación,
guarda la alerta en el dispositivo y abre WhatsApp o SMS con un mensaje listo para **un solo
contacto de emergencia**. No usa backend, cuentas ni servidores propios.

## Cómo correrlo en tu computadora

No hay que instalar dependencias ni compilar. Basta con un servidor estático (abrir
`index.html` con doble clic **no** funciona, porque el Service Worker requiere `http://localhost`
o HTTPS). Desde la carpeta del proyecto:

```bash
python3 -m http.server 8080
```

Abre <http://localhost:8080>. La primera vez se necesita internet para descargar Dexie.js desde
el CDN; después queda en caché y la app funciona sin conexión.

## Cómo publicarlo (necesario para probar en un celular)

La geolocalización y los Service Workers exigen **HTTPS**. Cualquier hosting estático sirve:

| Servicio | Pasos |
| --- | --- |
| Netlify | Entra a <https://app.netlify.com/drop> y arrastra la carpeta del proyecto. |
| Vercel | Ejecuta `npx vercel` dentro de la carpeta (framework: *Other*, sin comando de build). |
| GitHub Pages | Sube la carpeta a un repositorio y activa *Settings → Pages → Deploy from a branch*. |

Todas las rutas son relativas, así que funciona también en una subcarpeta.

> **Al actualizar la app**, sube el número de `CACHE_NAME` en `sw.js` (por ejemplo, de
> `sos-local-v2` a `sos-local-v3`). Si no, los dispositivos seguirán usando la versión
> guardada. Los cambios se ven al recargar la página por segunda vez.

## Cómo actualizar la app publicada

La app está en <https://jtalaveraa.github.io/sos-local/>. **Todo lo que se sube a la rama
`main` se publica** al cabo de unos minutos.

### Preparar una computadora (solo la primera vez)

1. Tener Git instalado y una cuenta de GitHub.
2. La persona dueña del repositorio debe invitar a quien vaya a colaborar en
   *Settings → Collaborators → Add people*, y la invitación debe aceptarse.
3. Iniciar sesión en GitHub desde la computadora, por ejemplo con
   [GitHub CLI](https://cli.github.com) (`gh auth login`) o con
   [GitHub Desktop](https://desktop.github.com).
4. Descargar el proyecto:

   ```bash
   git clone https://github.com/jtalaveraa/sos-local.git
   cd sos-local
   ```

5. Configurar el nombre y correo con los que se firmarán los cambios. Como el repositorio es
   público, conviene usar el correo `noreply` que aparece en *GitHub → Settings → Emails*:

   ```bash
   git config user.name "tu-usuario"
   git config user.email "tu-correo-noreply@users.noreply.github.com"
   ```

### Cada vez que se hace un cambio

1. Traer los cambios de las demás personas antes de editar:

   ```bash
   git pull
   ```

2. Editar los archivos y probarlos en <http://localhost:8080>:

   ```bash
   python3 -m http.server 8080
   ```

3. Subir el número de `CACHE_NAME` en `sw.js`.
4. Revisar qué archivos cambiaron:

   ```bash
   git status
   ```

5. Guardar y publicar:

   ```bash
   git add -A
   git commit -m "Describe el cambio"
   git push
   ```

Si `git push` es rechazado porque alguien subió algo antes, ejecuta `git pull --rebase` y
vuelve a intentarlo. Quien no sea colaborador puede hacer un *fork* y enviar un *pull request*.

## Cómo usarlo

1. En **Ajustes**, guarda el nombre y teléfono del contacto (con lada internacional, p. ej.
   `+52 55 1234 5678`), el canal (WhatsApp o SMS) y el tipo de alerta por defecto.
2. Acepta el permiso de ubicación. Opcionalmente, activa los avisos del sistema.
3. En **Inicio**, elige el tipo de alerta y presiona **SOS**.
4. Confirma el envío dentro de WhatsApp o SMS.

Instalación: en Chrome/Android aparece el botón **Instalar app**; en iPhone se usa
*Compartir → Añadir a pantalla de inicio*.

## Estructura

```
index.html            Pantallas: inicio, historial y ajustes
manifest.json         Datos de instalación de la PWA
sw.js                 Caché sin conexión, Background Sync y notificaciones
css/styles.css        Estilos (modo claro y oscuro)
js/db.js              Base de datos IndexedDB con Dexie
js/geolocation.js     Ubicación: concedida, denegada o tiempo agotado
js/messaging.js       Mensaje y enlaces wa.me / sms:
js/sync.js            Cola sin conexión y reintentos
js/app.js             Interfaz y flujo del botón SOS
icons/                Iconos de 192 y 512 px
```

## Decisiones técnicas

### Nunca perder una alerta
La alerta se guarda con estado `pendiente` **antes** de pedir la ubicación y antes de intentar
cualquier envío. La ubicación se agrega después.

### Estados

| Estado | Significado |
| --- | --- |
| `pendiente` | Guardada; falta abrir el mensaje (por ejemplo, el navegador lo bloqueó). |
| `en_cola` | No había conexión. |
| `enviada` | Se abrió WhatsApp/SMS con el mensaje. La web no puede saber si pulsaste «Enviar». |
| `fallida` | No se pudo preparar o abrir el mensaje (por ejemplo, sin contacto configurado). |

Mientras exista una alerta que no esté `enviada`, aparece un banner con el botón de envío.

### Respaldo de ubicación
Si el GPS tarda más de 4 s, falla o el permiso está denegado, se usa la última posición conocida
(que se actualiza con `watchPosition` mientras la app está abierta) y se marca como
**aproximada**. Si nunca hubo una posición, el mensaje lo indica.

### Sin conexión y reintentos
- **Con Background Sync** (Chrome, Edge, Android): se registra la tarea `reenviar-alertas`. Al
  volver la red, el Service Worker intenta abrir el mensaje y, si el navegador no lo permite,
  muestra una notificación; al tocarla se abre WhatsApp.
- **Sin Background Sync** (Safari/iOS, Firefox): al dispararse el evento `online` aparece el
  banner «Tienes N alertas pendientes» con un botón de reenvío.

### Limitaciones del navegador
- Ninguna web puede enviar un WhatsApp o SMS por sí sola: siempre hay que confirmar.
- Un Service Worker no puede abrir ventanas sin que el usuario toque algo. Por eso el reintento
  «automático» normalmente termina en una notificación o en el banner.
- `navigator.vibrate` no existe en iPhone ni hace nada en computadoras.
- `navigator.onLine` solo indica que hay red, no que internet responda.
- Un SMS podría salir sin datos móviles, pero la app deja en cola toda alerta creada sin
  conexión, para ambos canales.
- Esta es una demostración escolar: **no sustituye a los servicios de emergencia**.

## Pruebas (lista de aceptación)

1. **Instalación:** abre la versión HTTPS en Chrome para Android y toca *Instalar app*.
2. **Sin conexión:** carga la app una vez, activa el modo avión, ciérrala y vuelve a abrirla.
3. **Cola:** sin conexión, presiona SOS. En *Historial* debe verse `En cola`.
4. **Reenvío:** desactiva el modo avión y toca la notificación o el banner. Debe pasar a `Enviada`.
5. **Vibración:** presiona SOS en un celular Android real.
6. **Enlace:** comprueba que se abre el chat correcto, con el texto y el link de Google Maps.

En computadora: Chrome → DevTools → *Network → Offline*. El evento de Background Sync se puede
lanzar en *Application → Service Workers → Sync* con la etiqueta `reenviar-alertas`.
