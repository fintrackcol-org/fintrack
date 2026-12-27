/**
 * «Apartar primero» (contrato B17-1 V1.1, reglas R4 a R8 y R17). Funciones puras en centavos enteros: no
 * leen la base ni calculan su propio «hoy». Es la única implementación: la usan el número libre y el perfil.
 */
import { WIRE, toCents, units } from './free-number.logic.js';
import { addDays } from './insights.service.js';

const WINDOW_DAYS = 31; // hoy y los 30 días anteriores (R5)

/**
 * Primer día que puede contar: la ventana entera, sin mirar todavía desde cuándo está activo.
 * @param {string} today AAAA-MM-DD
 * @returns {string}
 */
export const windowStart = (today) => addDays(today, 1 - WINDOW_DAYS);

/**
 * Lo que toca apartar de un ingreso (R6): siempre se corta hacia abajo y nunca pasa del ingreso.
 * @param {bigint} income Centavos.
 * @param {'percent'|'fixed'} mode
 * @param {string} value Entero de 1 a 100, o el monto fijo.
 * @returns {bigint} Centavos.
 */
function targetOf(income, mode, value) {
  const v = toCents(value); // el porcentaje también queda × 100
  if (mode === 'percent') return (income * v) / 10_000n;
  return v < income ? v : income;
}

/**
 * Progreso de la ventana en centavos (R4 a R8, R17).
 * @param {{ active: boolean, mode: 'percent'|'fixed', value: string, since: string,
 *   goal: string|null, total: string|null,
 *   incomes: { amount: string, date: string }[], contributions: { amount: string, date: string }[] }|null} saved
 *   Lo que devuelve `readSaveFirst`. `goal` en `null`: la meta no está disponible.
 * @param {string} today AAAA-MM-DD en la zona de la persona.
 * @returns {{ paused: boolean, progress: { windowFrom: string, windowTo: string, due: bigint,
 *   contributed: bigint, pending: bigint }|null }} `progress` es `null` si está apagado o en pausa.
 */
export function saveFirstProgress(saved, today) {
  if (!saved?.active) return { paused: false, progress: null };
  if (saved.goal === null) return { paused: true, progress: null };
  const start = windowStart(today);
  const windowFrom = saved.since > start ? saved.since : start;
  const inWindow = ({ date }) => date >= windowFrom && date <= today;
  let target = 0n;
  for (const i of saved.incomes)
    if (inWindow(i)) target += targetOf(toCents(i.amount), saved.mode, saved.value);
  let contributed = 0n;
  for (const c of saved.contributions) if (inWindow(c)) contributed += toCents(c.amount);
  // Lo que le faltaba a la meta al empezar la ventana. Con `due` así, `due − contributed` es el pendiente de R8.
  const missing = toCents(saved.goal) - (toCents(saved.total, WIRE) - contributed);
  const cap = missing > 0n ? missing : 0n;
  const due = target < cap ? target : cap;
  const pending = due > contributed ? due - contributed : 0n;
  return { paused: false, progress: { windowFrom, windowTo: today, due, contributed, pending } };
}

/**
 * `saveFirst` como sale en `GET /money-profile` (contrato §6.1).
 * @param {Parameters<typeof saveFirstProgress>[0]} saved
 * @param {string} today
 * @returns {object|null} `null` si la persona nunca lo configuró.
 */
export function saveFirstView(saved, today) {
  if (!saved) return null;
  const { active, mode, value, metaId, since } = saved;
  const { progress: p } = saveFirstProgress(saved, today);
  return {
    active,
    mode,
    value: Number(value),
    metaId,
    since,
    progress: p && {
      ...p,
      due: units(p.due),
      contributed: units(p.contributed),
      pending: units(p.pending),
    },
  };
}
