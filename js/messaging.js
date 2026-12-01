/*
 * Construcción del mensaje y de los deep links de WhatsApp / SMS.
 * También lo usa el Service Worker (al tocar una notificación).
 */
(function (root) {
  'use strict';

  const TYPES = {
    medica: 'Emergencia médica',
    seguridad: 'Emergencia de seguridad',
    asistencia: 'Asistencia rápida'
  };

  const CHANNELS = { whatsapp: 'WhatsApp', sms: 'SMS' };

  const digitsOnly = (phone) => String(phone).replace(/\D/g, '');

  function isValidPhone(phone) {
    const digits = digitsOnly(phone);
    // Solo dígitos y separadores habituales; entre 8 y 15 dígitos (norma E.164)
    return /^\+?[\d\s\-().]+$/.test(String(phone).trim()) && digits.length >= 8 && digits.length <= 15;
  }

  function mapsLink(location) {
    return `https://maps.google.com/?q=${location.lat.toFixed(6)},${location.lng.toFixed(6)}`;
  }

  const formatDate = (ms) =>
    new Date(ms).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });

  function buildMessage(alert, contact) {
    const lines = [
      `🆘 SOS: ${TYPES[alert.type] || TYPES.asistencia}`,
      `${contact.name}, necesito ayuda.`
    ];
    const location = alert.location;

    if (!location) {
      lines.push('No pude obtener mi ubicación.');
    } else if (location.approximate) {
      lines.push(`Ubicación APROXIMADA (última conocida, del ${formatDate(location.timestamp)}):`);
      lines.push(mapsLink(location));
    } else {
      lines.push(`Mi ubicación (precisión de ${location.accuracy} m):`);
      lines.push(mapsLink(location));
    }

    lines.push(`Alerta creada: ${formatDate(alert.createdAt)}`);
    return lines.join('\n');
  }

  function isIOS() {
    return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  }

  function buildLink(contact, text) {
    const digits = digitsOnly(contact.phone);
    const body = encodeURIComponent(text);

    if (contact.channel === 'sms') {
      const plus = String(contact.phone).trim().startsWith('+') ? '+' : '';
      // iOS necesita "?&body=" para respetar el texto; Android usa "?body="
      return `sms:${plus}${digits}${isIOS() ? '?&' : '?'}body=${body}`;
    }
    // wa.me (y no whatsapp://) funciona en móvil y escritorio, con respaldo a WhatsApp Web
    return `https://wa.me/${digits}?text=${body}`;
  }

  /** Link listo para una alerta. Usa el contacto guardado en ella o, si no tenía, el actual. */
  function linkForAlert(alert, currentContact) {
    const contact = alert.contact || currentContact;
    if (!contact) return null;
    return { url: buildLink(contact, buildMessage(alert, contact)), channel: contact.channel };
  }

  /**
   * Intenta abrir el link sin que el usuario toque un enlace.
   * Devuelve false si el navegador no lo permite; en ese caso la interfaz
   * ofrece un enlace "Enviar ahora", que nunca se bloquea.
   */
  function openAutomatically({ url, channel }, { background = false } = {}) {
    if (channel === 'sms') {
      // Con sms: no hay forma de saber si se abrió, así que solo lo intentamos
      // cuando el navegador confirma que venimos de un toque reciente.
      if (background) return false;
      if (navigator.userActivation && !navigator.userActivation.isActive) return false;
      root.location.href = url;
      return true;
    }
    const win = root.open(url, '_blank');
    if (!win) return false; // bloqueador de ventanas emergentes
    win.opener = null;
    return true;
  }

  root.SOS = root.SOS || {};
  root.SOS.messaging = {
    TYPES,
    CHANNELS,
    isValidPhone,
    mapsLink,
    formatDate,
    buildMessage,
    buildLink,
    linkForAlert,
    openAutomatically
  };
})(self);
