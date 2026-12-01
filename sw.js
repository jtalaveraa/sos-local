/*
 * Service Worker propio (sin Workbox):
 *   1. Cachea el "app shell" y lo sirve cache-first para abrir sin conexión.
 *   2. Con Background Sync, reacciona cuando vuelve la red y hay alertas en cola.
 *   3. Gestiona el toque sobre las notificaciones.
 */
'use strict';

// Sube este número cada vez que cambies un archivo, o se seguirá usando la copia vieja
const CACHE_NAME = 'sos-local-v1';
// Debe coincidir con la URL usada en index.html
const DEXIE_URL = 'https://cdn.jsdelivr.net/npm/dexie@4.0.11/dist/dexie.min.js';

importScripts(DEXIE_URL, 'js/db.js', 'js/messaging.js');

const { STATUS, SYNC_TAG, db, messaging } = self.SOS;

const APP_SHELL = [
  './',
  'manifest.json',
  'css/styles.css',
  'js/db.js',
  'js/geolocation.js',
  'js/messaging.js',
  'js/sync.js',
  'js/app.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
  DEXIE_URL
];

/* ---------- Caché del app shell ---------- */

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // cache: 'reload' evita copiar versiones antiguas de la caché HTTP
    await cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith('sos-local-') && name !== CACHE_NAME)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Cualquier navegación (incluida ./?alerta=3) se resuelve con la página principal
    const key = request.mode === 'navigate' ? './' : request;
    const cached = await cache.match(key, { ignoreVary: true });
    return cached || fetch(request);
  })());
});

/* ---------- Background Sync ---------- */

self.addEventListener('sync', (event) => {
  if (event.tag === SYNC_TAG) event.waitUntil(processQueue());
});

const alertTag = (id) => `sos-alerta-${id}`;

async function notify(title, body, options = {}) {
  if (self.Notification?.permission !== 'granted') return;
  await self.registration.showNotification(title, {
    body,
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    ...options
  });
}

const getPages = () =>
  self.clients.matchAll({ type: 'window', includeUncontrolled: true });

async function markSent(id) {
  await db.updateAlert(id, { status: STATUS.SENT, sentAt: Date.now(), error: null });
  (await getPages()).forEach((page) => page.postMessage({ type: 'QUEUE_CHANGED' }));
}

async function processQueue() {
  const queued = await db.getAlertsByStatus(STATUS.QUEUED);
  if (!queued.length) return;

  const [newest] = queued;
  const link = messaging.linkForAlert(newest, await db.getContact());

  // Intento directo. Los navegadores normalmente exigen un toque del usuario
  // para abrir ventanas, así que es esperable que openWindow() sea rechazado.
  if (link?.channel === 'whatsapp') {
    try {
      await self.clients.openWindow(link.url);
      await markSent(newest.id);
      await notify('Alerta reenviada', 'Se abrió WhatsApp. Confirma el envío del mensaje.');
      return;
    } catch (error) {
      console.info('No se puede abrir WhatsApp sin un toque del usuario:', error.name);
    }
  }

  // Plan B: la página visible lo intenta, y la notificación permite enviar con un toque
  const pages = await getPages();
  const visible = pages.find((page) => page.visibilityState === 'visible');
  pages.forEach((page) =>
    page.postMessage({ type: page === visible ? 'SYNC_QUEUE' : 'QUEUE_CHANGED' }));

  const count = queued.length === 1 ? '1 alerta pendiente' : `${queued.length} alertas pendientes`;
  await notify(`Conexión recuperada: ${count}`, 'Toca para enviar la más reciente.', {
    tag: alertTag(newest.id),
    data: { id: newest.id },
    requireInteraction: true,
    vibrate: [200, 100, 200]
  });
}

/* ---------- Notificaciones ---------- */

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(onNotificationClick(event.notification.data?.id));
});

async function onNotificationClick(id) {
  const alert = id ? await db.getAlert(id) : null;
  const unsent = alert && alert.status !== STATUS.SENT;

  if (unsent && self.navigator.onLine) {
    const link = messaging.linkForAlert(alert, await db.getContact());
    // El toque en la notificación sí autoriza a abrir una ventana (solo http/https)
    if (link?.channel === 'whatsapp') {
      await self.clients.openWindow(link.url);
      await markSent(id);
      return;
    }
  }

  // SMS, sin red o ya enviada: se muestra la app
  const [page] = await getPages();
  if (page) await page.focus();
  else await self.clients.openWindow(unsent ? `./?alerta=${id}` : './');
}
