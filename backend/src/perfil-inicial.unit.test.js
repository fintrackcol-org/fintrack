import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Reglas del perfil interno inicial (B02-6). El servidor las programa en B02-7: esta prueba trae
// un evaluador de referencia, escrito tal cual dice perfil_inicial.json, y comprueba los casos.

const leer = (nombre) =>
  JSON.parse(readFileSync(new URL(`./reglas/${nombre}`, import.meta.url), 'utf8'));
const reglas = leer('perfil_inicial.json');
const { casos } = leer('perfil_inicial_casos.json');

const PERFILES = ['estable', 'por_organizar', 'prioritario'];
// Orden aprobado por David (15-dic-2026), de más a menos variable. Escrito aquí para que un cambio
// en el JSON no pase sin que nadie lo vea.
const ORDEN_INGRESO = ['diario', 'proyectos', 'comisiones', 'mesada', 'sueldo'];
const OPERADORES = ['es', 'incluye', 'minimo'];

/**
 * La fuente de ingreso que cuenta: la más variable de las que tiene, o null sin fuentes.
 * @param {string[]} fuentes Tipo de cada fuente de ingreso.
 * @returns {string|null}
 */
function ingresoQueCuenta(fuentes) {
  return reglas.entradas.ingreso.ordenDeVariabilidad.find((tipo) => fuentes.includes(tipo)) ?? null;
}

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
 * Evalúa las reglas en orden: gana la primera que se cumple.
 * @param {{ usuallyEnough: string|null, debts: string[]|null, improveFirst: string|null, pagosAnotados: number, fuentes: string[] }} respuestas
 * @returns {{ ingreso: string|null, perfil: string, primerPaso: string, regla: string }}
 */
function evaluar(respuestas) {
  const entradas = { ...respuestas, ingreso: ingresoQueCuenta(respuestas.fuentes) };
  const regla = reglas.reglas.find((r) => r.condiciones.every((c) => cumple(c, entradas)));
  return {
    ingreso: entradas.ingreso,
    perfil: regla.perfil,
    primerPaso: regla.primerPaso,
    regla: regla.id,
  };
}

test('cada caso da el perfil, el primer paso, la regla y el ingreso esperados', () => {
  for (const caso of casos) {
    assert.deepEqual(evaluar(caso.entradas), caso.esperado, `${caso.id}: ${caso.descripcion}`);
  }
});

test('las reglas están bien armadas: perfiles, primeros pasos, campos y operadores conocidos', () => {
  assert.equal(reglas.version, leer('perfil_inicial_casos.json').version);
  const ids = reglas.reglas.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, 'ids repetidos');
  for (const regla of reglas.reglas) {
    assert.ok(PERFILES.includes(regla.perfil), regla.id);
    // Cada primer paso es de un solo perfil.
    assert.equal(reglas.primerosPasos[regla.primerPaso]?.perfil, regla.perfil, regla.id);
    for (const condicion of regla.condiciones) {
      assert.ok(condicion.campo in reglas.entradas, `${regla.id}: campo ${condicion.campo}`);
      const ops = Object.keys(condicion).filter((k) => k !== 'campo');
      assert.equal(ops.length, 1, `${regla.id}: una condición lleva un solo operador`);
      assert.ok(OPERADORES.includes(ops[0]), `${regla.id}: operador ${ops[0]}`);
    }
  }
  assert.deepEqual(reglas.entradas.ingreso.ordenDeVariabilidad, ORDEN_INGRESO);
  // La última regla no tiene condiciones: siempre hay respuesta.
  assert.deepEqual(reglas.reglas.at(-1).condiciones, []);
  // Los valores que piden las reglas existen en las entradas.
  for (const regla of reglas.reglas) {
    for (const c of regla.condiciones) {
      const permitidos = reglas.entradas[c.campo].valores;
      for (const v of c.es ?? (c.incluye ? [c.incluye] : []))
        assert.ok(permitidos.includes(v), `${regla.id}: ${v}`);
    }
  }
});

test('cualquier combinación de respuestas da un perfil, sin errores, incluido omitir todo', () => {
  const alcanza = reglas.entradas.usuallyEnough.valores;
  const tipos = ['tarjeta', 'cuotas', 'prestamo_banco', 'prestamo_informal'];
  // Todas las combinaciones de deudas: null, ["ninguna"] y cada subconjunto no vacío de los 4 tipos.
  const deudas = [null, ['ninguna']];
  for (let m = 1; m < 1 << tipos.length; m++) deudas.push(tipos.filter((_, i) => m & (1 << i)));
  const mejorar = reglas.entradas.improveFirst.valores;
  const fuentes = [
    [],
    ...reglas.entradas.ingreso.ordenDeVariabilidad.map((t) => [t]),
    ['sueldo', 'diario'],
  ];
  let total = 0;
  for (const usuallyEnough of alcanza)
    for (const debts of deudas)
      for (const improveFirst of mejorar)
        for (const pagosAnotados of [0, 1, 7])
          for (const f of fuentes) {
            const r = evaluar({ usuallyEnough, debts, improveFirst, pagosAnotados, fuentes: f });
            assert.ok(PERFILES.includes(r.perfil));
            // «Qué quieres mejorar» y la forma de ingreso no cambian el perfil en esta versión.
            const base = evaluar({
              usuallyEnough,
              debts,
              improveFirst: null,
              pagosAnotados,
              fuentes: [],
            });
            assert.equal(r.perfil, base.perfil);
            // Casi nunca le alcanza: siempre prioritario.
            if (usuallyEnough === 'casi_nunca') assert.equal(r.perfil, 'prioritario');
            // Préstamo informal: siempre prioritario (aprobado por David, 15-dic-2026).
            if (debts?.includes('prestamo_informal')) assert.equal(r.perfil, 'prioritario');
            total += 1;
          }
  assert.equal(total, 4 * 17 * 5 * 3 * 7);
  // Omitir todo cae en la regla de respaldo aprobada por David (15-dic-2026).
  const nada = {
    usuallyEnough: null,
    debts: null,
    improveFirst: null,
    pagosAnotados: 0,
    fuentes: [],
  };
  assert.deepEqual(evaluar(nada), {
    ingreso: null,
    perfil: 'por_organizar',
    primerPaso: 'anotar',
    regla: 'R4',
  });
});

test('los casos cubren lo que pide la tarjeta: 15 o más, los 3 perfiles, todo omitido y las 5 formas de ingreso', () => {
  assert.ok(casos.length >= 15);
  for (const perfil of PERFILES)
    assert.ok(
      casos.some((c) => c.esperado.perfil === perfil),
      perfil,
    );
  assert.ok(
    casos.some(
      (c) =>
        c.entradas.usuallyEnough === null &&
        c.entradas.debts === null &&
        c.entradas.improveFirst === null &&
        c.entradas.pagosAnotados === 0 &&
        c.entradas.fuentes.length === 0,
    ),
    'falta el caso de todo omitido',
  );
  // Las 5 formas de IncomeKind de la app (income_sources.dart), cada una sola en algún caso.
  for (const forma of ['sueldo', 'comisiones', 'proyectos', 'diario', 'mesada']) {
    assert.ok(
      casos.some((c) => c.entradas.fuentes.length === 1 && c.entradas.fuentes[0] === forma),
      forma,
    );
  }
  // Las entradas de los casos usan solo valores permitidos y «ninguna» siempre va sola.
  for (const { id, entradas } of casos) {
    for (const campo of ['usuallyEnough', 'improveFirst']) {
      assert.ok(reglas.entradas[campo].valores.includes(entradas[campo]), `${id}: ${campo}`);
    }
    if (entradas.debts !== null) {
      assert.ok(entradas.debts.length > 0, id);
      assert.ok(
        entradas.debts.every((d) => reglas.entradas.debts.valores.includes(d)),
        id,
      );
      if (entradas.debts.includes('ninguna')) assert.equal(entradas.debts.length, 1, id);
    }
    assert.ok(Number.isInteger(entradas.pagosAnotados) && entradas.pagosAnotados >= 0, id);
    assert.ok(
      entradas.fuentes.every((f) => ORDEN_INGRESO.includes(f)),
      id,
    );
  }
  // Cada regla se usa en al menos un caso.
  for (const { id } of reglas.reglas)
    assert.ok(
      casos.some((c) => c.esperado.regla === id),
      id,
    );
});

test('el perfil no se cuela en lo que ve la persona: los primeros pasos no lo nombran', () => {
  const nombres = /estable|organizar|prioritario|perfil/i;
  for (const [paso, { perfil, ...resto }] of Object.entries(reglas.primerosPasos)) {
    assert.ok(perfil);
    assert.doesNotMatch(paso, nombres);
    // Todos los textos del paso, también los que se agreguen después.
    for (const [campo, texto] of Object.entries(resto))
      if (typeof texto === 'string') assert.doesNotMatch(texto, nombres, `${paso}.${campo}`);
  }
});
