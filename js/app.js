/* Lógica principal e interfaz. */
(function () {
  'use strict';

  const $ = (selector) => document.querySelector(selector);

  const STATUS_LABELS = {
    pendiente: 'Pendiente',
    en_cola: 'En cola',
    enviada: 'Enviada',
    fallida: 'Fallida'
  };

  let STATUS, db, geo, messaging, sync;
  let busy = false;          // evita alertas duplicadas por doble toque
  let activeId = null;       // alerta que se está preparando
  let lastId = null;         // alerta que ofrece el botón "Enviar ahora" del inicio
  let stopWatching = null;
  let installPrompt = null;

  /* ---------- Navegación y textos ---------- */

  function showView(name) {
    document.querySelectorAll('.view').forEach((view) => {
      view.hidden = view.id !== `view-${name}`;
    });
    document.querySelectorAll('.tabs button').forEach((button) => {
      if (button.dataset.view === name) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
  }

  const setStatus = (text) => { $('#sos-status').textContent = text; };
  const setGeoStatus = (text, canRetry = false) => {
    $('#geo-status').textContent = text;
    $('#btn-geo-retry').hidden = !canRetry;
  };

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text; // textContent evita inyección HTML
    if (className) node.className = className;
    return node;
  }

  /* ---------- Enlaces de envío ---------- */

  /**
   * Convierte un <a> en el botón de envío de una alerta. Al ser un enlace real
   * tocado por el usuario, el navegador no lo bloquea (clave en iOS).
   */
  function bindSendLink(anchor, alert, contact) {
    const link = messaging.linkForAlert(alert, contact);
    if (!link) {
      anchor.hidden = true;
      return;
    }
    anchor.href = link.url;
    if (link.channel === 'whatsapp') {
      anchor.target = '_blank';
      anchor.rel = 'noopener';
    } else {
      anchor.removeAttribute('target');
    }
    anchor.hidden = false;
    anchor.onclick = (event) => {
      if (!navigator.onLine) {
        event.preventDefault();
        sync.queue(alert.id).then(render);
        setStatus('Sigues sin conexión: la alerta continúa en cola.');
        return;
      }
      // No se hace await aquí para que el enlace se abra de inmediato
      sync.markSent(alert.id).then(() => {
        setStatus(`Se abrió ${messaging.CHANNELS[link.channel]}. Confirma el envío allí.`);
        return render();
      });
    };
  }

  /* ---------- Pintado de la interfaz ---------- */

  async function render() {
    const [contact, alerts] = await Promise.all([db.getContact(), db.getAlerts()]);

    $('#contact-summary').textContent = contact
      ? `Se avisará a ${contact.name} por ${messaging.CHANNELS[contact.channel]}.`
      : 'Configura tu contacto de emergencia en Ajustes.';

    // La alerta que aún se está preparando no se ofrece para enviar
    const ready = alerts.filter((alert) => !(busy && alert.id === activeId));
    renderBanner(ready.filter((alert) => alert.status !== STATUS.SENT), contact);
    renderSendNow(ready.find((alert) => alert.id === lastId), contact);
    renderHistory(alerts, contact);
  }

  function renderBanner(unsent, contact) {
    const banner = $('#banner');
    const button = $('#banner-send');
    banner.hidden = unsent.length === 0;
    if (banner.hidden) return;

    const count = unsent.length === 1
      ? '1 alerta pendiente'
      : `${unsent.length} alertas pendientes`;

    if (!navigator.onLine) {
      $('#banner-text').textContent = `Sin conexión: tienes ${count} por enviar.`;
      button.hidden = true;
      return;
    }
    $('#banner-text').textContent = `Tienes ${count} por enviar.`;
    button.textContent = unsent.length === 1 ? 'Enviar ahora' : 'Enviar la más reciente';
    bindSendLink(button, unsent[0], contact);
  }

  function renderSendNow(alert, contact) {
    const button = $('#send-now');
    if (!alert || alert.status === STATUS.SENT || !navigator.onLine) {
      button.hidden = true;
      return;
    }
    bindSendLink(button, alert, contact);
  }

  function renderHistory(alerts, contact) {
    $('#history-empty').hidden = alerts.length > 0;
    $('#history-list').replaceChildren(...alerts.map((alert) => historyItem(alert, contact)));
  }

  function historyItem(alert, contact) {
    const item = element('li');

    const head = element('div', undefined, 'item-head');
    head.append(
      element('strong', messaging.TYPES[alert.type]),
      element('span', STATUS_LABELS[alert.status], `badge badge-${alert.status}`)
    );
    item.append(head, element('p', messaging.formatDate(alert.createdAt), 'muted'));

    const place = element('p');
    if (alert.location) {
      const { lat, lng, approximate } = alert.location;
      const map = element('a', `${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      map.href = messaging.mapsLink(alert.location);
      map.target = '_blank';
      map.rel = 'noopener';
      place.append('📍 ', map, approximate ? ' (ubicación aproximada)' : '');
    } else {
      place.textContent = '📍 Sin ubicación';
    }
    item.append(place);

    if (alert.error) item.append(element('p', alert.error, 'muted'));

    const preparing = busy && alert.id === activeId;
    if (alert.status !== STATUS.SENT && !preparing) {
      const retry = element('a', 'Reintentar envío', 'btn btn-primary');
      bindSendLink(retry, alert, contact);
      item.append(retry);
    }
    return item;
  }

  /* ---------- Botón SOS ---------- */

  async function captureLocation() {
    try {
      const location = await geo.getCurrent();
      await db.saveLastLocation(location);
      return { location: { ...location, approximate: false }, locationError: null };
    } catch (error) {
      // Respaldo: última posición conocida, marcada como aproximada
      const last = await db.getLastLocation();
      return {
        location: last ? { ...last, approximate: true } : null,
        locationError: error.message
      };
    }
  }

  function resultMessage({ result, channel, reason }, location) {
    let note = '';
    if (!location) note = ' No se pudo incluir tu ubicación.';
    else if (location.approximate) note = ' Se usó tu ubicación aproximada.';

    const app = messaging.CHANNELS[channel];
    const messages = {
      sent: `Se abrió ${app}. Confirma el envío allí.`,
      queued: 'Sin conexión: la alerta quedó guardada en cola. Podrás enviarla al volver la red.',
      blocked: `Alerta guardada. Toca “Enviar ahora” para abrir ${app}.`,
      failed: `Alerta guardada, pero no se envió: ${reason}`
    };
    return messages[result] + note;
  }

  async function onSos() {
    if (busy) return;
    // La vibración va primero: debe ejecutarse dentro del toque del usuario
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);

    busy = true;
    $('#btn-sos').disabled = true;
    $('#send-now').hidden = true;
    setStatus('Guardando alerta y obteniendo ubicación…');

    try {
      const contact = await db.getContact();
      // Se guarda ANTES de pedir el GPS o enviar: aunque se cierre la app, no se pierde
      activeId = await db.createAlert({
        type: document.querySelector('input[name="alert-type"]:checked').value,
        status: STATUS.PENDING,
        createdAt: Date.now(),
        contact,
        location: null,
        error: null
      });
      lastId = activeId;

      const captured = await captureLocation();
      await db.updateAlert(activeId, captured);

      const outcome = await sync.dispatch(activeId);
      setStatus(resultMessage(outcome, captured.location));

      if (!contact) {
        showView('settings');
        $('#settings-message').textContent =
          'Tu alerta se guardó. Configura un contacto para poder enviarla.';
      }
    } catch (error) {
      console.error(error);
      setStatus('Ocurrió un error. Llama directamente a tu número de emergencias.');
    } finally {
      busy = false;
      $('#btn-sos').disabled = false;
      await render();
    }
  }

  /* ---------- Ubicación ---------- */

  function onLocation(location) {
    db.saveLastLocation(location);
    setGeoStatus(`Ubicación lista (precisión de ${location.accuracy} m).`);
  }

  function startWatching() {
    if (stopWatching) return;
    stopWatching = geo.watch(onLocation, (error) => setGeoStatus(error.message, true));
  }

  function pauseWatching() {
    stopWatching?.();
    stopWatching = null;
  }

  /** Pide el permiso al abrir la app, para no perder tiempo durante una emergencia. */
  async function initLocation() {
    setGeoStatus('Buscando tu ubicación…');
    try {
      onLocation(await geo.getCurrent({ timeout: 10000 }));
    } catch (error) {
      setGeoStatus(error.message, true);
    }
    pauseWatching();
    startWatching();
  }

  /* ---------- Ajustes ---------- */

  function fillSettings(contact) {
    if (!contact) return;
    const form = $('#settings-form');
    form.elements.name.value = contact.name;
    form.elements.phone.value = contact.phone;
    form.elements.channel.value = contact.channel;
    form.elements.defaultType.value = contact.defaultType;
    selectType(contact.defaultType);
  }

  function selectType(type) {
    const radio = document.querySelector(`input[name="alert-type"][value="${type}"]`);
    if (radio) radio.checked = true;
  }

  async function onSaveSettings(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    const contact = {
      name: data.name.trim(),
      phone: data.phone.trim(),
      channel: data.channel,
      defaultType: data.defaultType
    };
    const message = $('#settings-message');

    if (!contact.name) {
      message.textContent = 'Escribe el nombre del contacto.';
      return;
    }
    if (!messaging.isValidPhone(contact.phone)) {
      message.textContent = 'Escribe un teléfono válido con lada internacional, por ejemplo +52 55 1234 5678.';
      return;
    }
    await db.saveContact(contact);
    selectType(contact.defaultType);
    message.textContent = 'Contacto guardado.';
    await render();
  }

  function renderNotificationState() {
    const supported = 'Notification' in window;
    const permission = supported ? Notification.permission : 'unsupported';
    const texts = {
      default: 'Permite los avisos para saber cuándo una alerta en cola ya se puede enviar.',
      granted: 'Avisos activados.',
      denied: 'Avisos bloqueados. Puedes cambiarlo en los ajustes del navegador.',
      unsupported: 'Este navegador no admite avisos del sistema.'
    };
    $('#notif-status').textContent = texts[permission];
    $('#btn-notif').hidden = permission !== 'default';
  }

  /* ---------- PWA ---------- */

  function setupInstall() {
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      installPrompt = event;
      $('#btn-install').hidden = false;
    });
    $('#btn-install').addEventListener('click', async () => {
      if (!installPrompt) return;
      installPrompt.prompt();
      await installPrompt.userChoice;
      installPrompt = null; // el evento solo se puede usar una vez
      $('#btn-install').hidden = true;
    });
    window.addEventListener('appinstalled', () => { $('#btn-install').hidden = true; });

    const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
    $('#ios-hint').hidden = !(isIOS && !navigator.standalone);
  }

  function setupServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.addEventListener('message', async (event) => {
      if (event.data?.type === 'SYNC_QUEUE') await sync.retryQueuedAutomatically();
      await render();
    });
    navigator.serviceWorker.register('sw.js')
      .catch((error) => console.warn('No se pudo registrar el Service Worker:', error));
  }

  /* ---------- Conexión ---------- */

  function renderNetwork() {
    const badge = $('#net-status');
    badge.textContent = navigator.onLine ? 'En línea' : 'Sin conexión';
    badge.classList.toggle('offline', !navigator.onLine);
  }

  async function onConnectionChange() {
    renderNetwork();
    // Respaldo manual (Safari/iOS): al volver la red, render() muestra el banner
    if (navigator.onLine) {
      setStatus('Conexión recuperada.');
      const queued = await db.getAlertsByStatus(STATUS.QUEUED);
      if (queued.length) await sync.registerBackgroundSync();
    }
    await render();
  }

  /* ---------- Arranque ---------- */

  async function init() {
    if (!window.Dexie) {
      setStatus('No se pudo cargar la base de datos. Conéctate a internet y recarga la página.');
      $('#btn-sos').disabled = true;
      return;
    }
    ({ STATUS, db, geo, messaging, sync } = window.SOS);

    document.querySelectorAll('.tabs button').forEach((button) =>
      button.addEventListener('click', () => showView(button.dataset.view)));
    $('#btn-sos').addEventListener('click', onSos);
    $('#btn-geo-retry').addEventListener('click', initLocation);
    $('#settings-form').addEventListener('submit', onSaveSettings);
    $('#btn-notif').addEventListener('click', async () => {
      await Notification.requestPermission();
      renderNotificationState();
    });
    window.addEventListener('online', onConnectionChange);
    window.addEventListener('offline', onConnectionChange);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        startWatching();
        render();
      } else {
        pauseWatching();
      }
    });

    setupInstall();
    setupServiceWorker();
    renderNetwork();
    renderNotificationState();

    // Pide al navegador que no borre los datos locales si falta espacio
    navigator.storage?.persist?.();

    const contact = await db.getContact();
    fillSettings(contact);

    // Llegada desde una notificación: ./?alerta=<id>
    lastId = Number(new URLSearchParams(location.search).get('alerta')) || null;
    if (!contact) showView('settings');

    await render();
    if ((await db.getAlertsByStatus(STATUS.QUEUED)).length) sync.registerBackgroundSync();
    initLocation();
  }

  init().catch((error) => {
    console.error(error);
    setStatus('No se pudo iniciar la aplicación. Recarga la página.');
  });
})();
