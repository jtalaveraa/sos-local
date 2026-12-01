/*
 * Cola de envío y reintentos (lado de la página).
 *
 * Límite importante del navegador: ninguna web puede enviar un mensaje sola, y
 * abrir WhatsApp/SMS sin un toque del usuario suele estar bloqueado. Por eso:
 *   - Con Background Sync, el Service Worker despierta al volver la red, intenta
 *     abrir el mensaje y, si no se lo permiten, avisa con una notificación.
 *   - En todos los navegadores (incluido Safari/iOS, sin Background Sync) la
 *     página muestra un banner con las alertas pendientes y un botón de reenvío.
 */
(function (root) {
  'use strict';

  const { STATUS, SYNC_TAG, db, messaging } = root.SOS;

  const supportsBackgroundSync = () =>
    'serviceWorker' in navigator && 'SyncManager' in root;

  async function registerBackgroundSync() {
    if (!supportsBackgroundSync()) return false;
    try {
      // `ready` no se resuelve nunca si el SW falló al instalarse: ponemos límite
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((resolve) => setTimeout(resolve, 2000, null))
      ]);
      if (!registration) return false;
      await registration.sync.register(SYNC_TAG);
      return true;
    } catch (error) {
      console.warn('No se pudo registrar Background Sync:', error);
      return false;
    }
  }

  async function queue(id) {
    await db.updateAlert(id, { status: STATUS.QUEUED, error: null });
    await registerBackgroundSync();
  }

  async function markSent(id) {
    await db.updateAlert(id, { status: STATUS.SENT, sentAt: Date.now(), error: null });
    // Quita la notificación "toca para enviar" que ya no hace falta
    const registration = await navigator.serviceWorker?.getRegistration();
    const notifications = await registration?.getNotifications?.({ tag: `sos-alerta-${id}` });
    notifications?.forEach((notification) => notification.close());
  }

  async function fail(id, reason) {
    await db.updateAlert(id, { status: STATUS.FAILED, error: reason });
    return { result: 'failed', reason };
  }

  /** Primer intento de envío de una alerta recién guardada. */
  async function dispatch(id) {
    const alert = await db.getAlert(id);
    const link = messaging.linkForAlert(alert, await db.getContact());

    if (!link) return fail(id, 'No hay un contacto de emergencia configurado.');

    // Sin red no se intenta abrir nada: la alerta queda en cola
    if (!navigator.onLine) {
      await queue(id);
      return { result: 'queued' };
    }

    try {
      if (messaging.openAutomatically(link)) {
        await markSent(id);
        return { result: 'sent', channel: link.channel };
      }
    } catch (error) {
      console.error(error);
      return fail(id, 'No se pudo abrir la aplicación de mensajes.');
    }

    // Sigue "pendiente": el usuario la envía con un toque en "Enviar ahora"
    await db.updateAlert(id, { error: 'El navegador pidió un toque más para abrir el mensaje.' });
    return { result: 'blocked', channel: link.channel };
  }

  /**
   * Reintento pedido por el Service Worker tras recuperar la red. Solo procesa la
   * alerta más reciente (la de ubicación más actual); el resto queda en el banner.
   */
  async function retryQueuedAutomatically() {
    if (!navigator.onLine || document.visibilityState !== 'visible') return false;
    const [newest] = await db.getAlertsByStatus(STATUS.QUEUED);
    if (!newest) return false;
    const link = messaging.linkForAlert(newest, await db.getContact());
    if (!link || !messaging.openAutomatically(link, { background: true })) return false;
    await markSent(newest.id);
    return true;
  }

  root.SOS.sync = {
    supportsBackgroundSync,
    registerBackgroundSync,
    queue,
    markSent,
    dispatch,
    retryQueuedAutomatically
  };
})(self);
