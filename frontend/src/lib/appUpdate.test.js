import { describe, expect, it } from 'vitest';
import { RETRY_MS, triedRecently } from './appUpdate';

const storageWith = (value) => ({ getItem: () => value });

describe('triedRecently', () => {
  it('permite actualizar si nunca se intentó', () => {
    expect(triedRecently({ storage: storageWith(null), now: 1_000_000 })).toBe(false);
  });

  it('no vuelve a recargar si se intentó hace poco (evita el bucle si el servidor sigue viejo)', () => {
    expect(triedRecently({ storage: storageWith('1000000'), now: 1_000_000 + RETRY_MS - 1 })).toBe(true);
  });

  it('vuelve a intentarlo pasado el plazo', () => {
    expect(triedRecently({ storage: storageWith('1000000'), now: 1_000_000 + RETRY_MS })).toBe(false);
  });
});
