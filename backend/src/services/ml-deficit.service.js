import * as repo from '../repositories/ml-signals.repository.js';
import { getFree } from './free-number.service.js';

/**
 * Escribe S14 (déficit) de cada persona en `ml.senales`, antes de la noche de ML (B15-2a). Usa el mismo
 * número libre de la app para no tener dos fórmulas. Si a alguien le faltan datos o su cálculo falla,
 * su señal queda en `null` y sigue con los demás; si falla la base, lanza el error.
 * shortcut: una persona tras otra; con miles de cuentas, ir por lotes.
 * @param {object} [deps] Dependencias reemplazables en las pruebas.
 * @param {(userId: string) => Promise<{ free: number|null }>} [deps.free]
 * @param {() => Promise<string[]>} [deps.listUserIds]
 * @returns {Promise<{ total: number, failed: number }>} Solo conteos: el registro es público.
 */
export async function writeDeficits({ free = getFree, listUserIds = repo.listUserIds } = {}) {
  const ids = await listUserIds();
  let failed = 0;
  for (const id of ids) {
    let deficit = null;
    try {
      const { free: amount } = await free(id);
      deficit = amount === null ? null : amount < 0;
    } catch {
      failed += 1;
    }
    await repo.saveDeficit(id, deficit);
  }
  return { total: ids.length, failed };
}
