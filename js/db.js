/*
 * Persistencia local con Dexie (IndexedDB).
 * Este archivo lo cargan tanto la página como el Service Worker, por eso usa
 * `self` (existe en ambos contextos) y no toca el DOM.
 */
(function (root) {
  'use strict';

  const STATUS = Object.freeze({
    PENDING: 'pendiente', // guardada, todavía no se abrió el mensaje
    QUEUED: 'en_cola',    // creada o reintentada sin conexión
    SENT: 'enviada',      // se abrió WhatsApp/SMS con el mensaje
    FAILED: 'fallida'     // no se pudo preparar o abrir el mensaje
  });

  // Etiqueta de Background Sync compartida entre la página y el Service Worker
  const SYNC_TAG = 'reenviar-alertas';

  const db = new root.Dexie('sos-local');
  db.version(1).stores({
    settings: 'key',                    // contacto y última ubicación conocida
    alerts: '++id, createdAt, status'   // historial y cola de envío
  });

  async function readSetting(key) {
    const row = await db.settings.get(key);
    return row ? row.value : null;
  }

  function writeSetting(key, value) {
    return db.settings.put({ key, value });
  }

  /** Todas las alertas, de la más reciente a la más antigua. */
  function getAlerts() {
    return db.alerts.orderBy('createdAt').reverse().toArray();
  }

  /** Alertas con alguno de los estados indicados, la más reciente primero. */
  async function getAlertsByStatus(...statuses) {
    const rows = await db.alerts.where('status').anyOf(statuses).sortBy('createdAt');
    return rows.reverse();
  }

  root.SOS = root.SOS || {};
  root.SOS.STATUS = STATUS;
  root.SOS.SYNC_TAG = SYNC_TAG;
  root.SOS.db = {
    getContact: () => readSetting('contact'),
    saveContact: (contact) => writeSetting('contact', contact),
    getLastLocation: () => readSetting('lastLocation'),
    saveLastLocation: (location) => writeSetting('lastLocation', location),
    createAlert: (alert) => db.alerts.add(alert),
    getAlert: (id) => db.alerts.get(id),
    updateAlert: (id, changes) => db.alerts.update(id, changes),
    getAlerts,
    getAlertsByStatus
  };
})(self);
