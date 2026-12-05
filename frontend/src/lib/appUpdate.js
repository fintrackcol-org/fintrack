/**
 * Carga la última versión publicada de la app, sin esperar a que la persona toque "Actualizar".
 *
 * Con la app instalada, recargar no basta: el service worker sigue sirviendo el código de antes
 * mientras la versión nueva espera a que se cierren todas las ventanas. Aquí se le pide al servidor
 * la versión nueva, se activa (el service worker de workbox atiende `SKIP_WAITING`) y se recarga
 * cuando toma el control.
 *
 * Para no recargar en bucle si el servidor aún no publica el código nuevo, solo se hace una vez
 * cada `RETRY_MS`: devuelve `false` si ya se intentó hace poco.
 */

const LAST_TRY_KEY = 'rinde:app-update-at';
export const RETRY_MS = 5 * 60 * 1000;

/** Si la versión nueva no toma el control (o no hay service worker), se recarga igual a los 3 s. */
const FALLBACK_RELOAD_MS = 3000;

/**
 * @param {{ storage?: Storage, now?: number }} [deps] Para las pruebas.
 * @returns {boolean} Si ya se intentó hace menos de `RETRY_MS`.
 */
export function triedRecently({ storage = sessionStorage, now = Date.now() } = {}) {
  const last = Number(storage.getItem(LAST_TRY_KEY));
  return Number.isFinite(last) && now - last < RETRY_MS;
}

/**
 * @returns {Promise<boolean>} `false` si no se recarga porque ya se intentó hace poco.
 */
export async function reloadToLatestVersion() {
  if (triedRecently()) return false;
  sessionStorage.setItem(LAST_TRY_KEY, String(Date.now()));

  const reload = () => window.location.reload();
  const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
  const registration = await sw?.getRegistration().catch(() => undefined);
  if (registration) {
    await registration.update().catch(() => {});
    const next = registration.waiting ?? registration.installing;
    if (next) {
      sw.addEventListener('controllerchange', reload, { once: true });
      next.postMessage({ type: 'SKIP_WAITING' });
      // Si aún se está instalando, se activa al terminar (antes de eso ignora el mensaje).
      next.addEventListener('statechange', () => {
        if (next.state === 'installed') next.postMessage({ type: 'SKIP_WAITING' });
      });
    }
  }
  setTimeout(reload, FALLBACK_RELOAD_MS);
  return true;
}
