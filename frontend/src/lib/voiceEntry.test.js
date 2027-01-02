import { describe, expect, it } from 'vitest';
import { parseSpokenTransaction } from '@/lib/voiceEntry';

describe('parseSpokenTransaction', () => {
  it('entiende el monto con "mil", "k" o separadores de miles', () => {
    expect(parseSpokenTransaction('almuerzo 15 mil')).toMatchObject({ amount: 15000, description: 'Almuerzo' });
    expect(parseSpokenTransaction('taxi 12k')).toMatchObject({ amount: 12000, description: 'Taxi' });
    expect(parseSpokenTransaction('netflix 26.900')).toMatchObject({ amount: 26900, description: 'Netflix' });
    expect(parseSpokenTransaction('$45.900 en Éxito')).toMatchObject({ amount: 45900, description: 'Éxito' });
  });

  it('"hice" + monto es lo que ganó; "hice mercado" sigue siendo gasto (FT-0038)', () => {
    expect(parseSpokenTransaction('hice 38 mil')).toMatchObject({ type: 'ingreso', amount: 38000, description: 'Pago recibido' });
    expect(parseSpokenTransaction('hoy me hice 40.000 en domicilios')).toMatchObject({
      type: 'ingreso',
      amount: 40000,
      description: 'Domicilios',
    });
    expect(parseSpokenTransaction('hice mercado 80 mil')).toMatchObject({ type: 'gasto', description: 'Hice mercado' });
  });

  it('acepta millones con coma o punto decimal', () => {
    expect(parseSpokenTransaction('me pagaron 1,2 millones').amount).toBe(1_200_000);
    expect(parseSpokenTransaction('me pagaron 1.2 millones').amount).toBe(1_200_000);
  });

  it('entiende las formas colombianas de decir plata', () => {
    expect(parseSpokenTransaction('medio palo de arriendo')).toMatchObject({ amount: 500_000, description: 'Arriendo' });
    expect(parseSpokenTransaction('15 lucas el corrientazo')).toMatchObject({ amount: 15000, description: 'Corrientazo' });
    expect(parseSpokenTransaction('una luca de chicle').amount).toBe(1000);
  });

  it('marca como ingreso lo que entró y como gasto lo demás', () => {
    expect(parseSpokenTransaction('me pagaron 1,2 millones').type).toBe('ingreso');
    expect(parseSpokenTransaction('almuerzo 15 mil').type).toBe('gasto');
  });

  it('entiende otras formas de decir que entró plata', () => {
    expect(parseSpokenTransaction('me entraron 15palos de un trabajo')).toMatchObject({
      type: 'ingreso',
      amount: 15_000_000,
      description: 'Un trabajo',
    });
    for (const text of [
      'me entró 200 mil',
      'gané 500 mil',
      'cobré 80 mil',
      'me transfirieron 50 mil',
      'me depositaron 50 mil',
      'me giraron 50 mil',
      'me abonaron 50 mil',
      'me devolvieron 20 mil',
    ]) {
      expect(parseSpokenTransaction(text)).toMatchObject({ type: 'ingreso', description: 'Pago recibido' });
    }
  });

  it('no confunde con un ingreso lo que le cobraron al usuario', () => {
    expect(parseSpokenTransaction('me cobraron 80 mil de la tarjeta').type).toBe('gasto');
    expect(parseSpokenTransaction('me llegó la factura de 80 mil').type).toBe('gasto');
  });

  it('lo que le dio una sola persona y la mesada son ingresos, pero no todo lo que llega es plata', () => {
    for (const [text, amount, description] of [
      ['me llegó la mesada 400 mil', 400000, 'Mesada'],
      ['mesada 400 mil', 400000, 'Mesada'],
      ['juan me pagó los 50 mil', 50000, 'Juan'],
      ['mi jefe me pago 300 mil', 300000, 'Mi jefe'],
      ['mi papá me consignó 200 mil', 200000, 'Mi papá'],
      ['me mandó mi mamá 100 mil', 100000, 'Mi mamá'],
      ['me dio 50 mil', 50000, 'Pago recibido'],
      ['me llegaron 200.000', 200000, 'Pago recibido'],
      ['mi tía me dio un millón', 1000000, 'Mi tía'],
    ]) {
      expect(parseSpokenTransaction(text), text).toMatchObject({ type: 'ingreso', amount, description });
    }
    for (const text of [
      'me llegó la factura de 80 mil',
      'me llegó el recibo de la luz 80 mil',
      'me llegó 80 mil de luz',
      'me llegó el pago de la tarjeta 300 mil',
      'me llegaron 3 camisas 80 mil',
      'me mandó a comprar pan 5 mil',
      'me dio hambre, empanada 5 mil',
      'me pasé, pizza 40 mil',
      'le di la mesada a mi hermano 50 mil',
      'almuerzo con la mesada 15 mil',
    ]) {
      expect(parseSpokenTransaction(text).type, text).toBe('gasto');
    }
  });

  it('reconoce las palabras con tilde ("recibí")', () => {
    expect(parseSpokenTransaction('recibí 300 mil de mi mamá')).toMatchObject({
      type: 'ingreso',
      amount: 300_000,
      description: 'Mi mamá',
    });
  });

  it('pone una descripción al ingreso que solo dice el monto', () => {
    expect(parseSpokenTransaction('me pagaron 1,2 millones').description).toBe('Pago recibido');
  });

  it('con una cantidad ofrece el precio y el total, y conserva la cantidad en la descripción', () => {
    expect(parseSpokenTransaction('2 almuerzos de 12 mil')).toEqual({
      type: 'gasto',
      amount: 12000,
      options: [12000, 24000],
      description: '2 almuerzos',
      date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      ambiguous: true,
    });
    expect(parseSpokenTransaction('3 empanadas a 2 mil').options).toEqual([2000, 6000]);
  });

  it('si el dictado se come el "mil", un número pequeño al final se toma como miles', () => {
    expect(parseSpokenTransaction('3 almuerzos de 15')).toMatchObject({
      amount: 15000,
      options: [15000, 45000],
      description: '3 almuerzos',
    });
    expect(parseSpokenTransaction('almuerzo 15').amount).toBe(15000);
    // Un número pequeño que no está al final es una cantidad, no un precio.
    expect(parseSpokenTransaction('2 almuerzos').amount).toBe(2);
    // Desde 100 sí puede ser un precio real en pesos.
    expect(parseSpokenTransaction('propina 500').amount).toBe(500);
  });

  it('entiende la cantidad dicha con palabras ("tres almuerzos")', () => {
    expect(parseSpokenTransaction('tres almuerzos de 15')).toMatchObject({
      amount: 15000,
      options: [15000, 45000],
      description: 'Tres almuerzos',
    });
    expect(parseSpokenTransaction('dos empanadas a 2 mil').options).toEqual([2000, 4000]);
    // "dos mil" es parte del monto, no una cantidad.
    expect(parseSpokenTransaction('pasaje dos mil 500').options).toEqual([2500]);
    // Dos números sueltos: se pregunta, no se suman.
    expect(parseSpokenTransaction('arroz 12 mil 500 gramos')).toMatchObject({ amount: 12000, ambiguous: true });
  });

  it('no multiplica el "mil" repetido ("30.000mil") ni cuenta "mil pesos" como otro monto', () => {
    expect(parseSpokenTransaction('almuerzo 30.000mil pesos')).toMatchObject({ amount: 30000, options: [30000] });
    expect(
      parseSpokenTransaction('15 almuerzos a doña pepita el 08 de octubre de 30.000mil pesos', new Date(2026, 9, 29)),
    ).toMatchObject({
      amount: 30000,
      options: [30000, 450000],
      description: '15 almuerzos a doña pepita', // el relleno solo se quita de los bordes
      date: '2026-10-08',
    });
    // "mil pesos" solo sigue siendo $1.000.
    expect(parseSpokenTransaction('propina mil pesos').amount).toBe(1000);
  });

  it('con "10 mil pesos" y "cada uno" también ofrece el total', () => {
    expect(parseSpokenTransaction('Compré 15 almuerzos y cada uno me costó 10 mil pesos.')).toMatchObject({
      amount: 10000,
      options: [10000, 150000],
      description: '15 almuerzos',
    });
    expect(parseSpokenTransaction('3 empanadas, cada una a 2 mil pesos').options).toEqual([2000, 6000]);
  });

  it('no ofrece total si la cantidad es mayor que 20', () => {
    expect(parseSpokenTransaction('50 almuerzos de 12 mil')).toMatchObject({ options: [12000], ambiguous: true });
  });

  it('sin monto devuelve null y deja la descripción', () => {
    expect(parseSpokenTransaction('almuerzo')).toMatchObject({ amount: null, options: [], description: 'Almuerzo' });
    expect(parseSpokenTransaction('')).toMatchObject({ amount: null, options: [], description: '' });
  });

  it('acepta miles con coma y decimales con punto', () => {
    expect(parseSpokenTransaction('carro 1,500,000').amount).toBe(1_500_000);
    expect(parseSpokenTransaction('uber 1500.50').amount).toBe(1500.5);
  });

  it('descarta montos por encima del máximo que acepta la API en vez de recortarlos', () => {
    expect(parseSpokenTransaction('casa 20000000000').amount).toBeNull();
  });

  it('limpia lo que escribe Whisper: punto final y "un millón 200 mil"', () => {
    expect(parseSpokenTransaction('Ayer gasté 15 mil pesos en el almuerzo.')).toMatchObject({
      amount: 15000,
      description: 'Almuerzo',
    });
    expect(parseSpokenTransaction('Me pagaron un millón 200 mil.')).toMatchObject({
      type: 'ingreso',
      amount: 1_200_000,
      description: 'Pago recibido',
    });
    expect(parseSpokenTransaction('arriendo 1 millón 350 mil').amount).toBe(1_350_000);
  });

  describe('fecha dicha', () => {
    // Miércoles 28 de octubre de 2026.
    const now = new Date(2026, 9, 28, 15, 30);
    const parse = (text) => parseSpokenTransaction(text, now);

    it('sin fecha es hoy', () => {
      expect(parse('almuerzo 15 mil').date).toBe('2026-10-28');
    });

    it('"el 12 de octubre" es la fecha y su número no se toma como cantidad', () => {
      expect(parse('el 12 de octubre gaste 15.000 en el almuerzo')).toMatchObject({
        date: '2026-10-12',
        amount: 15000,
        options: [15000],
        description: 'Almuerzo',
        ambiguous: false,
      });
    });

    it('entiende ayer, antier, "hace tres días" y el día de la semana', () => {
      expect(parse('ayer taxi 12 mil')).toMatchObject({ date: '2026-10-27', description: 'Taxi' });
      expect(parse('antier almuerzo 15 mil').date).toBe('2026-10-26');
      expect(parse('hace tres días gasolina 50 mil').date).toBe('2026-10-25');
      expect(parse('el lunes mercado 80 mil')).toMatchObject({ date: '2026-10-26', description: 'Mercado' });
    });

    it('nunca da una fecha futura', () => {
      expect(parse('el 20 de diciembre regalos 100 mil').date).toBe('2025-12-20');
      expect(parse('el 30 cine 20 mil')).toMatchObject({ date: '2026-09-30', amount: 20000 });
    });

    it('"el 15 mil" es un monto, no un día', () => {
      expect(parse('almuerzo el 15 mil')).toMatchObject({ date: '2026-10-28', amount: 15000 });
    });
  });
});

describe('números pegados a letras (Rinde v2)', () => {
  it('no son el monto: son parte del nombre', () => {
    const p = parseSpokenTransaction('Netflix 4K 26 mil', new Date(2026, 10, 17));
    expect(p.amount).toBe(26000);
    expect(p.description).toBe('Netflix 4K');
    expect(parseSpokenTransaction('C1 taxi', new Date(2026, 10, 17)).amount ?? null).toBeNull();
  });
});

describe('relleno solo en los bordes (Rinde v2)', () => {
  it('quita verbos y artículos del principio y del final, no los del medio', () => {
    const d = (t) => parseSpokenTransaction(t, new Date(2026, 10, 17)).description;
    expect(d('pagué el arriendo 900 mil')).toBe('Arriendo');
    expect(d('almuerzo con el equipo 20 mil')).toBe('Almuerzo con el equipo');
    expect(d('gasté 20 mil en el mercado')).toBe('Mercado');
    expect(d('2 almuerzos de 12 mil')).toBe('2 almuerzos');
  });
});

describe('parseSpokenTransaction en inglés y portugués', () => {
  const usd = (text) => parseSpokenTransaction(text, new Date(2026, 10, 17), { smallMeansThousands: false, receivedLabel: 'Payment received' });

  it('en dólares un número pequeño es el monto, con centavos', () => {
    expect(usd('coffee 4.50')).toMatchObject({ type: 'gasto', amount: 4.5, description: 'Coffee' });
    expect(usd('lunch 15')).toMatchObject({ amount: 15, description: 'Lunch' });
  });

  it('reconoce ingresos, unidades y fechas', () => {
    expect(usd('got paid 1.2 million yesterday')).toMatchObject({ type: 'ingreso', amount: 1_200_000, description: 'Payment received', date: '2026-11-16' });
    expect(usd('I spent 20 on the groceries')).toMatchObject({ type: 'gasto', amount: 20, description: 'Groceries' });
    expect(usd('made 40')).toMatchObject({ type: 'ingreso', amount: 40 });
    expect(parseSpokenTransaction('recebi 3 mil ontem', new Date(2026, 10, 17))).toMatchObject({ type: 'ingreso', amount: 3000, date: '2026-11-16' });
  });
});

describe('montos en palabras', () => {
  it.each([
    ['taxi doce mil', 12000, 'Taxi'],
    ['taxi de doce mil pesos', 12000, 'Taxi'],
    ['arriendo ochocientos cincuenta mil pesos', 850000, 'Arriendo'],
    ['bus veintitrés mil', 23000, 'Bus'],
    ['mercado ciento treinta y cinco mil pesos', 135000, 'Mercado'],
    ['pan doce mil quinientos', 12500, 'Pan'],
    ['gaseosa 2 mil quinientos pesos', 2500, 'Gaseosa'],
    ['me pagaron dos millones quinientos mil', 2500000, 'Pago recibido'],
    ['almuerzo de 18 mil pesos en un restaurante', 18000, 'Almuerzo en un restaurante'],
    ['pan mil pesos', 1000, 'Pan'],
  ])('%s', (text, amount, description) => {
    expect(parseSpokenTransaction(text)).toMatchObject({ amount, description, ambiguous: false });
  });

  it('la cantidad en palabras sigue dando el precio y el total', () => {
    expect(parseSpokenTransaction('dos cafés de cinco mil').options).toEqual([5000, 10000]);
  });
});
