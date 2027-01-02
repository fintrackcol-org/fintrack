/**
 * Versión vigente de los términos de uso y la política de privacidad (FT-0017), la fecha en que se
 * publicaron (AAAA-MM-DD). Debe ser la misma que `LEGAL_VERSION` del frontend
 * (frontend/src/pages/legal/legalContent.js). Al cambiar el texto de fondo se sube aquí y allá. Quien
 * aceptó la anterior la vuelve a aceptar al entrar cuando esa sale de `ACCEPTED_LEGAL_VERSIONS`.
 */
export const LEGAL_VERSION = '2027-01-25';

/** Versiones que todavía valen: la app instalada trae fija la anterior, que se quita en PUB-14b. */
export const ACCEPTED_LEGAL_VERSIONS = [LEGAL_VERSION, '2026-12-01'];
