/**
 * Copia de `frontend/src/lib/voiceEntry.js` para el registro por WhatsApp: Render y Vercel despliegan
 * cada carpeta por separado y no pueden compartir el archivo. Se cambia allá primero y se copia aquí;
 * `whatsapp.unit.test.js` falla si las dos versiones dejan de ser iguales.
 */

/** Monto máximo que acepta la API (numeric(12,2)). */
const MAX_AMOUNT = 9_999_999_999.99;

/**
 * Convierte lo que el usuario dijo ("almuerzo 15 mil", "me pagaron 1,2 millones") en los datos
 * de un movimiento nuevo. Corre en el dispositivo, sin red ni IA: la categoría la sigue
 * eligiendo la IA del servidor al guardar, igual que en el formulario.
 */

/** Palabras que indican que entró plata; todo lo demás se toma como gasto. */
const INCOME_WORDS =
  /(?<!\p{L})(me pag(?:[oó]|aron)|pagaron|recib[ií]|me consign(?:[oó]|aron)|me dieron|me entr[oó]|me entraron|me transfiri(?:[oó]|eron)|me deposit(?:[oó]|aron)|me gir(?:[oó]|aron)|me abon(?:[oó]|aron)|me devolvi(?:[oó]|eron)|gan[eé]|cobr[eé]|vend[ií]|salario|sueldo|prima|ingreso|(?<=^(?:(?:la|mi)\s+)?)mesada|got paid|paid me|received|earned|salary|paycheck|income|refund|me pagou|me pagaram|pagaram|recebi|ganhei|sal[aá]rio|renda)(?!\p{L})/u;

/** "Me llegó", "me dio" o "me pasó" solo son un ingreso si lo que llegó es plata: "me llegó la factura de 80 mil" es un gasto. */
const GOT_MONEY =
  /(?<!\p{L})me (?:di[oó]|(?:mand|envi|pas)(?:[oó]|aron)|lleg(?:[oó]|aron)(?!.*\sdel?\s+(?:la\s+|el\s+)?(?:luz|agua|gas|energ[ií]a|internet|celular|tarjeta|recibo|factura|servicios|multa|arriendo)(?!\p{L})))(?=\s+(?:mi (?:mam[aá]|pap[aá]|t[ií][oa]|abuel[oa]|herman[oa]|novi[oa]|jef[ea])\s+)?(?:(?:la|el|mi|una?|los|las|unos|como)\s+)?(?:(?:mesada|quincena|plata|platica|dinero|pago|giro|beca|subsidio|transferencia|consignaci[oó]n|n[oó]mina|sueldo|salario|prima|(?:un|medio) palo|un mill[oó]n)(?!\p{L})|\$?\s?\d(?:[\d.,]{3,}|[\d.,]*\s*(?:(?:mil|k|lucas?|palos?|mill[oó]n(?:es)?|pesos)(?!\p{L})|$))))/u;

/**
 * "Hice 38 mil", "hoy me hice 40.000": así cuenta lo que ganó quien trabaja por días (FT-0038). Solo
 * si el monto va justo después; "hice mercado 80 mil" sigue siendo un gasto.
 */
const WORK_INCOME = /(?<!\p{L})(?:(?:me\s+)?hice|i\s+made|made|fiz)(?=\s+\$?\s?\d)/iu;

/** Montos dichos solo con palabras, como se habla en Colombia. */
const SPOKEN_AMOUNTS = [
  // Sin una cifra antes, pegada o no: en "30.000mil pesos" o "10 mil pesos", "mil pesos" no es otro monto.
  [/(?<!\p{L})(?<!\d\s*)medio palo(?!\p{L})/u, 500_000],
  [/(?<!\p{L})(?<!\d\s*)(un palo|un mill[oó]n)(?!\p{L})/u, 1_000_000],
  [/(?<!\p{L})(?<!\d\s*)una luca(?!\p{L})/u, 1_000],
  [/(?<!\p{L})(?<!\d\s*)mil pesos(?!\p{L})/u, 1_000],
];

/** Cuánto vale cada unidad que puede ir después del número. */
const UNITS = {
  mil: 1e3, k: 1e3, luca: 1e3, lucas: 1e3, palo: 1e6, palos: 1e6, millon: 1e6, millón: 1e6, millones: 1e6,
  thousand: 1e3, million: 1e6, millions: 1e6, milhao: 1e6, milhão: 1e6, milhoes: 1e6, milhões: 1e6,
};

/**
 * Un número (con puntos o comas) y, opcionalmente, su unidad: "15 mil", "26.900", "1,2 millones".
 * Pegado a letras por delante no es un monto: "iPhone15", "MP3" o "C1" son parte del nombre.
 */
const NUMBER = /(?<![\p{L}\d.,])\$?\s?(\d+(?:[.,]\d+)*)\s*(mil|k|lucas?|palos?|mill[oó]n|millones|thousand|millions?|milh[aã]o|milh[oõ]es)?(?!\p{L})/gu;

/** Cantidades dichas con palabras ("tres almuerzos"); el dictado suele escribirlas así. */
const QUANTITY_WORDS = ['dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez'];
const QUANTITY_WORD = new RegExp(`(?<!\\p{L})(${QUANTITY_WORDS.join('|')})(?!\\p{L})(?!\\s+(mil|mill))`, 'u');

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']; // como Date#getDay
const DAYS_AGO = { un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };

/**
 * Formas de decir cuándo fue, de la más precisa a la más general. Cada una da la fecha a partir
 * de "hoy" (medianoche local), o `null` si no existe ("31 de febrero"). Nunca da una fecha futura:
 * "el 20 de diciembre" dicho en octubre es el del año pasado; "el 30", el del mes pasado.
 */
const DATE_PATTERNS = [
  {
    re: /(?<!\p{L})(?:el\s+)?(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+(?:de|del)\s+(\d{4}))?(?!\p{L})/iu,
    date: (m, today) => {
      const month = m[2].toLowerCase() === 'setiembre' ? 8 : MONTHS.indexOf(m[2].toLowerCase());
      const year = m[3] ? Number(m[3]) : today.getFullYear();
      const date = validDate(year, month, Number(m[1]));
      if (!date || m[3] || date <= today) return date;
      return validDate(year - 1, month, Number(m[1]));
    },
  },
  { re: /(?<!\p{L})(antier|anteayer|antes de ayer)(?!\p{L})/iu, date: (m, today) => addDays(today, -2) },
  { re: /(?<!\p{L})(ayer|yesterday|ontem)(?!\p{L})/iu, date: (m, today) => addDays(today, -1) },
  { re: /(?<!\p{L})(hoy|today|hoje)(?!\p{L})/iu, date: (m, today) => today },
  {
    re: /(?<!\p{L})hace\s+(\d{1,2}|una?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s+d[ií]as?(?!\p{L})/iu,
    date: (m, today) => addDays(today, -(DAYS_AGO[m[1].toLowerCase()] ?? Number(m[1]))),
  },
  {
    re: /(?<!\p{L})(?:el\s+)?(?:pasado\s+)?(domingo|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado)(?:\s+pasado)?(?!\p{L})/iu,
    date: (m, today) => {
      const weekday = WEEKDAYS.indexOf(m[1].toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''));
      return addDays(today, -((today.getDay() - weekday + 7) % 7));
    },
  },
  {
    // "el 12 gasté…": día de este mes. No si sigue una unidad ("el 15 mil" es un monto).
    re: /(?<!\p{L})el\s+(\d{1,2})(?![\d.,])(?!\s*(?:mil|k|lucas?|palos?|mill))(?!\p{L})/iu,
    date: (m, today) => {
      const day = Number(m[1]);
      const date = validDate(today.getFullYear(), today.getMonth(), day);
      return date && date <= today ? date : validDate(today.getFullYear(), today.getMonth() - 1, day);
    },
  },
];

/** "un millón 200 mil" o "1 millón 200 mil": millones y miles dichos por separado. */
const MILLIONS_AND_THOUSANDS = /(?<!\p{L})(un|\d+)\s+mill[oó]n(?:es)?\s+(?:y\s+)?(\d{1,3})\s+mil(?!\p{L})/iu;

/** Números en palabras: "doce mil", "ciento treinta y cinco mil". El valor es la suma de las palabras. */
const NUMBER_WORDS = {
  un: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11,
  doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20,
  veintiun: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27,
  veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80,
  noventa: 90, cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500,
  seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900,
};
const UNIT_WORD = 'dos|tres|cuatro|cinco|seis|siete|ocho|nueve';
const TENS_WORDS =
  `(?:(?:treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)(?:\\s+y\\s+(?:un|uno|${UNIT_WORD}))?|` +
  `diez|once|doce|trece|catorce|quince|dieci(?:s[eé]is|siete|ocho|nueve)|veinte|` +
  `veinti(?:[uú]n|d[oó]s|tr[eé]s|cuatro|cinco|s[eé]is|siete|ocho|nueve)|${UNIT_WORD})`;
const HUNDREDS_WORDS = `(?:cien(?:to)?|(?:dos|tres|cuatro|seis|ocho)cientos|quinientos|setecientos|novecientos)(?:\\s+${TENS_WORDS})?`;

/** "doce" en "doce mil" o "dos" en "dos millones". Sin esto, de "doce mil pesos" se tomaba "mil pesos". */
const WORDS_BEFORE_UNIT = new RegExp(`(?<!\\p{L})(?:${HUNDREDS_WORDS}|${TENS_WORDS})(?=\\s+(?:mil|mill[oó]n(?:es)?)(?!\\p{L}))`, 'giu');

/** "12 mil quinientos" o "12 mil 500": lo que falta después de los miles. "12 mil 500 gramos" no: son dos números. */
const HUNDREDS_AFTER_THOUSANDS = new RegExp(`(?<![\\p{L}\\d.,])(\\d{1,3})\\s+mil\\s+(${HUNDREDS_WORDS}|[1-9]\\d\\d(?=\\s*(?:$|[.,;](?!\\d)|(?:pesos?|en|de|por|para)(?!\\p{L}))))(?!\\p{L})`, 'giu');

/**
 * @param {string} words "ciento treinta y cinco"
 * @returns {number} 135
 */
function wordsValue(words) {
  const plain = words.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  return plain.split(/\s+/).reduce((sum, word) => sum + (NUMBER_WORDS[word] ?? 0), 0);
}

/** Puntuación y comillas que el dictado deja al principio o al final ("Almuerzo."). */
const EDGE_PUNCTUATION = /^[\s.,;:!?¡¿"“”']+|[\s.,;:!?¡¿"“”']+$/g;

/** Palabras que sobran en la descripción, al principio o al final ("pagué el arriendo", "taxi de"). */
const FILLER =
  /(?<!\p{L})(me pag(?:[oó]|aron)|me consign(?:[oó]|aron)|me dieron|me di[oó]|me (?:lleg|mand|envi|pas)(?:[oó]|aron)|me entr[oó]|me entraron|me transfiri(?:[oó]|eron)|me deposit(?:[oó]|aron)|me gir(?:[oó]|aron)|me abon(?:[oó]|aron)|me devolvi(?:[oó]|eron)|gan[eé]|cobr[eé]|recib[ií]|gast[eé]|pagu[eé]|compr[eé]|y cada un[oa]|cada un[oa]|me cost[oó]|cost[oó]|me sali[oó]|de|en|por|a|el|la|los|las|pesos?|got paid|paid me|received|earned|me pagou|me pagaram|recebi|ganhei|i spent|spent|i paid|paid|i bought|bought|for|on|at|the|dollars?|bucks|gastei|paguei|comprei|em|no|na|o|os|as|reais)(?!\p{L})/giu;

const FILLER_AT_START = new RegExp(`^(?:${FILLER.source})\\s*`, 'iu');
const FILLER_AT_END = new RegExp(`\\s*(?:${FILLER.source})$`, 'iu');

/**
 * Quita las palabras de relleno solo de los bordes: "pagué el arriendo" → "arriendo", pero
 * "almuerzo con el equipo" y "regalo para la mamá" se quedan como se dijeron.
 * @param {string} text
 */
function trimFiller(text) {
  let out = text.trim();
  for (let prev = ''; prev !== out; ) {
    prev = out;
    out = out.replace(FILLER_AT_START, '').replace(FILLER_AT_END, '').replace(EDGE_PUNCTUATION, '').trim();
  }
  return out;
}

/**
 * @param {string} text Lo que entendió el reconocimiento de voz.
 * @param {Date} [now] Para las pruebas: "hoy" desde el que se cuentan "ayer", "el lunes"…
 * @param {{ smallMeansThousands?: boolean, receivedLabel?: string }} [settings] `smallMeansThousands`:
 *   «almuerzo 15» son 15 mil (en pesos sí; en dólares no). `receivedLabel`: la descripción de un
 *   ingreso sin descripción, en el idioma de la persona.
 * @returns {{ type: 'gasto'|'ingreso', amount: number|null, options: number[], description: string, date: string, ambiguous: boolean }}
 *   `amount` es el número mayor que se dijo (`null` si no hubo un monto válido). `ambiguous` es
 *   `true` si se dijo más de un número; en ese caso la pantalla pide revisar el monto y, si uno era
 *   una cantidad ("2 almuerzos de 12 mil"), `options` trae el precio y el total: `[12000, 24000]`.
 *   `date` es AAAA-MM-DD: la que se dijo ("ayer", "el 12 de octubre") u hoy si no se dijo ninguna.
 */
export function parseSpokenTransaction(text, now = new Date(), settings = {}) {
  const { smallMeansThousands = true, receivedLabel = 'Pago recibido' } = settings;
  // La fecha se quita primero para que su número ("el 12 de octubre") no se tome como monto.
  const { date, rest } = extractDate(String(text ?? '').trim(), now);
  const said = rest
    .replace(WORDS_BEFORE_UNIT, (words) => String(wordsValue(words)))
    .replace(HUNDREDS_AFTER_THOUSANDS, (_, thousands, hundreds) => String(Number(thousands) * 1e3 + (Number(hundreds) || wordsValue(hundreds))))
    .replace(MILLIONS_AND_THOUSANDS, (_, millions, thousands) =>
      String((millions.toLowerCase() === 'un' ? 1 : Number(millions)) * 1e6 + Number(thousands) * 1e3),
    );
  const lower = said.toLowerCase();
  const workIncome = WORK_INCOME.test(lower);
  const type = workIncome || INCOME_WORDS.test(lower) || GOT_MONEY.test(lower) ? 'ingreso' : 'gasto';

  const found = [...lower.matchAll(NUMBER)].map((match) => ({
    text: match[0].trim(),
    value: toNumber(match[1]) * unitValue(match[1], match[2]),
    plain: !match[2], // sin unidad: puede ser una cantidad ("2 almuerzos")
    index: match.index,
    beforeWord: /^\s*\p{L}/u.test(lower.slice(match.index + match[0].length)), // "2 cabezas"
    atEnd: lower.slice(match.index + match[0].length).trim() === '',
  }));
  for (const [pattern, value] of SPOKEN_AMOUNTS) {
    const match = lower.match(pattern);
    if (match) found.push({ text: match[0], value, plain: false, index: match.index, atEnd: false });
  }
  // "tres almuerzos de 15 mil": la cantidad en palabras cuenta como un número más. No se toma si
  // va antes de "mil" o "millones" ("dos mil"), porque ahí es parte del monto, ni si va después
  // del monto: en "11.000 de tomate y dos cabezas de ajo" describe lo comprado, no el precio.
  const word = found.length === 1 && lower.match(QUANTITY_WORD);
  if (word && word.index < found[0].index) found.push({ text: word[0], value: QUANTITY_WORDS.indexOf(word[1]) + 2, plain: true, atEnd: false });

  const biggest = found.reduce((best, item) => (item.value > (best?.value ?? 0) ? item : best), null);
  // El dictado a veces se come el "mil" ("3 almuerzos de 15"). Nadie paga $15 pesos: un número
  // sin unidad, menor que 100 y al final de la frase, es un precio en miles.
  if (smallMeansThousands && biggest?.plain && biggest.atEnd && biggest.value < 100) biggest.value *= 1000;
  const amount = biggest && biggest.value > 0 && biggest.value <= MAX_AMOUNT ? biggest.value : null;

  // "11.000 de tomate y 2 cabezas de ajo", "2 libras de arroz y 3 tomates por 8 mil": las cantidades
  // que van después del monto, o varias a la vez, describen lo comprado; no son precio ni total.
  const counts = found.filter((item) => item !== biggest && isQuantity(item));
  const described = counts.filter((item) => counts.length > 1 || (item.index > biggest.index && item.beforeWord));
  const amounts = found.filter((item) => !described.includes(item));

  // "2 almuerzos de 12 mil": se ofrece el precio dicho y el total; la persona elige.
  const quantity = amounts.length === 2 ? amounts.find((item) => item !== biggest && isQuantity(item)) : null;
  const total = quantity && amount * quantity.value <= MAX_AMOUNT ? amount * quantity.value : null;
  const options = amount ? (total ? [amount, total] : [amount]) : [];

  // Solo se quita el número usado como monto: "2 almuerzos de 12 mil" → "2 almuerzos".
  let description = workIncome ? said.replace(WORK_INCOME, ' ') : said;
  // Con el monto en medio se van también su "de" y su moneda: "almuerzo de 18 mil pesos en la u".
  if (biggest) description = description.replace(new RegExp(`(?:(?<!\\p{L})(?:de|por|for)\\s+)?${escapeRegExp(biggest.text)}(?:\\s+(?:pesos?|dollars?|bucks|reais)(?!\\p{L}))?`, 'iu'), ' ');
  description = trimFiller(description.replace(/\s+/g, ' ').replace(EDGE_PUNCTUATION, '')).slice(0, 200);
  if (description) description = description[0].toUpperCase() + description.slice(1);
  else if (type === 'ingreso') description = receivedLabel;

  return { type, amount, options, description, date, ambiguous: amounts.length > 1 };
}

/**
 * Busca la primera forma de decir la fecha y la quita del texto.
 * @param {string} text
 * @param {Date} now
 * @returns {{ date: string, rest: string }} Fecha AAAA-MM-DD (hoy si no se dijo) y el texto sin ella.
 */
function extractDate(text, now) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (const pattern of DATE_PATTERNS) {
    const match = pattern.re.exec(text);
    const date = match && pattern.date(match, today);
    if (date) {
      const rest = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`;
      return { date: toIsoDate(date), rest: rest.replace(/\s+/g, ' ').trim() };
    }
  }
  return { date: toIsoDate(today), rest: text };
}

/** Fecha local, o `null` si el día no existe en ese mes ("31 de febrero"). */
function validDate(year, month, day) {
  const date = new Date(year, month, day);
  return date.getDate() === day ? date : null;
}

function addDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** AAAA-MM-DD en la zona del dispositivo (como `today()` del formulario). */
function toIsoDate(date) {
  return date.toLocaleDateString('en-CA');
}

/**
 * Número escrito por el reconocimiento de voz → valor. Los grupos de 3 dígitos son miles, con
 * punto o coma ("15.000", "1,500,000"); 1 o 2 dígitos tras el separador son decimales ("1,2",
 * "1500.50"). No recorta dígitos como el campo de monto: un número enorme da `Infinity` y se
 * descarta, en vez de convertirse en otro monto en silencio.
 * @param {string} digits
 * @returns {number}
 */
function toNumber(digits) {
  if (/^\d{1,3}([.,]\d{3})+$/.test(digits)) return Number(digits.replace(/[.,]/g, ''));
  if (/^\d+[.,]\d{1,2}$/.test(digits)) return Number(digits.replace(',', '.'));
  if (/^\d+$/.test(digits)) return Number(digits);
  return Infinity; // "1.2.3": no es un monto
}

/**
 * Cuánto multiplica la unidad. Si la cifra ya viene con puntos de miles ("30.000mil"), el "mil"
 * se dijo de más: "treinta mil" escrito dos veces, no treinta millones.
 * @param {string} digits
 * @param {string|undefined} unit
 * @returns {number}
 */
function unitValue(digits, unit) {
  const factor = UNITS[unit] ?? 1;
  return factor === 1e3 && /^\d{1,3}([.,]\d{3})+$/.test(digits) ? 1 : factor;
}

/** Un número entero pequeño y sin unidad, como el 2 de "2 almuerzos". */
function isQuantity(item) {
  return item.plain && Number.isInteger(item.value) && item.value >= 2 && item.value <= 20;
}

/** Escapa un texto para usarlo dentro de una expresión regular. */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
