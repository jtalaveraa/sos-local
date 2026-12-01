/*
 * Envoltorio de la Geolocation API que distingue explícitamente los casos:
 * concedido, denegado, tiempo agotado (además de "no disponible").
 */
(function (root) {
  'use strict';

  // 4 s en lugar de 5: Chrome solo permite abrir otra app durante ~5 s después
  // del toque, así que dejamos margen para abrir WhatsApp tras obtener el GPS.
  const DEFAULTS = { enableHighAccuracy: true, timeout: 4000, maximumAge: 0 };

  const MESSAGES = {
    denied: 'Permiso de ubicación denegado. Actívalo en los ajustes del navegador.',
    timeout: 'La ubicación tardó demasiado en responder.',
    unavailable: 'No se pudo determinar la ubicación.',
    unsupported: 'Este navegador no permite obtener la ubicación.'
  };

  const REASONS = { 1: 'denied', 2: 'unavailable', 3: 'timeout' };

  function locationError(reason) {
    const error = new Error(MESSAGES[reason]);
    error.reason = reason;
    return error;
  }

  function toLocation(position) {
    return {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
      accuracy: Math.round(position.coords.accuracy),
      timestamp: position.timestamp || Date.now()
    };
  }

  function getCurrent(overrides = {}) {
    const options = { ...DEFAULTS, ...overrides };

    return new Promise((resolve, reject) => {
      if (!('geolocation' in navigator)) {
        reject(locationError('unsupported'));
        return;
      }
      // El `timeout` de la API no cuenta mientras el usuario no responde el
      // diálogo de permiso. Este temporizador evita que la alerta se quede esperando.
      const guard = setTimeout(() => reject(locationError('timeout')), options.timeout + 300);

      navigator.geolocation.getCurrentPosition(
        (position) => {
          clearTimeout(guard);
          resolve(toLocation(position));
        },
        (error) => {
          clearTimeout(guard);
          reject(locationError(REASONS[error.code] || 'unavailable'));
        },
        options
      );
    });
  }

  /** Sigue la posición mientras la app está visible. Devuelve una función para detenerse. */
  function watch(onLocation, onError) {
    if (!('geolocation' in navigator)) return () => {};
    const id = navigator.geolocation.watchPosition(
      (position) => onLocation(toLocation(position)),
      (error) => onError(locationError(REASONS[error.code] || 'unavailable')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }

  root.SOS = root.SOS || {};
  root.SOS.geo = { getCurrent, watch };
})(self);
