import { readFileSync } from 'node:fs';

// Reglas del perfil interno (B02-6b). Viven solo en el JSON: aquí no se repite ninguna.
const reglas = JSON.parse(readFileSync(new URL('../reglas/perfil_inicial.json', import.meta.url), 'utf8'));

/** Versión de las reglas; se guarda junto al perfil y no sale por la API (B04-1 §5.4). */
export const VERSION_REGLAS = reglas.version;

/**
 * ¿Se cumple una condición? Solo los tres operadores de `comoSeLeeUnaCondicion`.
 * @param {{ campo: string, es?: unknown[], incluye?: string, minimo?: number }} condicion
 * @param {Record<string, unknown>} entradas
 * @returns {boolean}
 */
function cumple(condicion, entradas) {
  const valor = entradas[condicion.campo];
  if ('es' in condicion) return condicion.es.includes(valor);
  if ('incluye' in condicion) return Array.isArray(valor) && valor.includes(condicion.incluye);
  if ('minimo' in condicion) return typeof valor === 'number' && valor >= condicion.minimo;
  throw new Error(`Operador desconocido en ${JSON.stringify(condicion)}`);
}

/**
 * Evalúa las reglas en orden: gana la primera que se cumple. Sin IA y sin base de datos. Las entradas
 * ya vienen validadas; una pregunta omitida es `null`.
 * @param {{ usuallyEnough: string|null, debts: string[]|null, improveFirst: string|null, pagosAnotados: number, fuentes: string[], faltante: number|null }} respuestas
 * @returns {{ ingreso: string|null, perfil: string, primerPaso: string, regla: string }} A la persona solo le llega `primerPaso`.
 */
export function evaluarPerfil(respuestas) {
  // Con varias fuentes cuenta la más variable.
  const ingreso = reglas.entradas.ingreso.ordenDeVariabilidad.find((tipo) => respuestas.fuentes.includes(tipo)) ?? null;
  const entradas = { ...respuestas, ingreso };
  const { perfil, primerPaso, id } = reglas.reglas.find((r) => r.condiciones.every((c) => cumple(c, entradas)));
  return { ingreso, perfil, primerPaso, regla: id };
}

/**
 * El primer paso de un perfil ya guardado. Cada perfil tiene uno solo (lo cuida la prueba).
 * @param {string} perfil
 * @returns {string}
 */
export function primerPasoDe(perfil) {
  return Object.keys(reglas.primerosPasos).find((paso) => reglas.primerosPasos[paso].perfil === perfil);
}
