/**
 * Términos de uso y política de privacidad de Rinde (FT-0017). Un solo lugar para el texto y su
 * versión: las páginas `/terminos` y `/privacidad` lo pintan y el registro guarda `LEGAL_VERSION`
 * con la fecha en que la persona acepta. Al cambiar el texto de fondo hay que subir la versión,
 * y quienes aceptaron la anterior la vuelven a aceptar al entrar.
 */

/** Versión vigente (fecha de publicación, AAAA-MM-DD). La misma que valida el backend. */
export const LEGAL_VERSION = '2026-12-01';

/** Canal para consultas, reclamos y el ejercicio de los derechos sobre los datos. */
export const CONTACT_EMAIL = 'rindeoficial@gmail.com';

/**
 * Fecha de este texto, que aclara la versión vigente sin subir `LEGAL_VERSION` (PUB-14a). Con ella y la
 * fecha de aceptación se sabe qué texto leyó cada persona.
 */
const TEXT_UPDATED = '[PENDIENTE: fecha de publicación]';

/** Domicilio, dirección y teléfono de los responsables (Decreto 1377 de 2013, art. 13). */
const CONTACT_ADDRESS =
  'Domicilio y notificaciones: Carrera 13A # 14A-33, barrio Los Molinos, Campoalegre, Huila. Teléfono: [PENDIENTE: teléfono]';

/** Responsables del tratamiento de los datos. */
export const RESPONSIBLES = [
  'Andrés Felipe González Quiñones',
  'David Felipe Roa Rocha',
  'Nicolás Mosquera Perdomo',
];

/**
 * @typedef {object} LegalSection
 * @property {string} title
 * @property {string[]} [paragraphs]
 * @property {string[]} [items] Lista de viñetas, después de los párrafos.
 */

/** @type {LegalSection[]} */
export const TERMS = [
  {
    title: '1. Qué es Rinde',
    paragraphs: [
      `Texto actualizado el ${TEXT_UPDATED}. Aclara la versión del 1 de diciembre de 2026.`,
      'Rinde es una aplicación para llevar las finanzas personales: registrar ingresos y gastos, armar presupuestos, recibir consejos y recordatorios, juntar plata en grupo (vacas) y llevar las cuentas de un emprendimiento con sus socios. Se usa en la web y en la app para Android, que está en pruebas. Es un proyecto de estudiantes.',
      'Hoy Rinde no cobra. Si más adelante ofrecemos un plan Premium, verás el precio y las condiciones antes de pagar, y solo lo pagarás si lo aceptas.',
      `La prestan ${RESPONSIBLES.join(', ')} (en adelante, "nosotros"). Contacto: ${CONTACT_EMAIL}. ${CONTACT_ADDRESS}.`,
    ],
  },
  {
    title: '2. Aceptación',
    paragraphs: [
      'Al crear tu cuenta (con correo o con Google) aceptas estos términos y la política de privacidad. Si no estás de acuerdo, no uses la aplicación. Si los cambiamos de fondo te avisaremos dentro de la aplicación y te pediremos aceptarlos de nuevo.',
    ],
  },
  {
    title: '3. Tu cuenta',
    items: [
      'Debes ser mayor de edad (18 años) para crear una cuenta.',
      'Los datos que registres deben ser tuyos o de un grupo del que hagas parte.',
      'Cuida tu contraseña: eres responsable de lo que se haga con tu cuenta.',
      'Puedes eliminar tu cuenta cuando quieras desde Cuenta; se borran tus datos como explica la política de privacidad.',
    ],
  },
  {
    title: '4. Lo que Rinde es y no es',
    items: [
      'Rinde te ayuda a ordenar tu información. No es un banco, no recibe, guarda ni mueve tu dinero y no se conecta a tus cuentas bancarias.',
      'Los consejos, proyecciones y cálculos (incluidos los generados con inteligencia artificial) son orientativos, pueden tener errores y no son asesoría financiera, tributaria ni legal. Las decisiones sobre tu dinero son tuyas.',
      'En las vacas y los negocios, Rinde solo registra lo que cada persona anota. Los acuerdos de plata entre los miembros o socios son entre ellos.',
    ],
  },
  {
    title: '5. Uso permitido',
    paragraphs: ['No puedes usar Rinde para:'],
    items: [
      'actividades ilegales, fraude o lavado de activos;',
      'invitar a personas sin su consentimiento o publicar datos de terceros;',
      'intentar acceder a cuentas o datos de otros, o afectar el funcionamiento del servicio.',
    ],
  },
  {
    title: '6. Disponibilidad',
    paragraphs: [
      'Hacemos lo posible para que Rinde funcione siempre, pero es un proyecto en pruebas y puede tener interrupciones, cambios o dejar de prestarse. Si eso pasa te avisaremos con anticipación para que puedas descargar tus movimientos.',
    ],
  },
  {
    title: '7. Responsabilidad',
    paragraphs: [
      'Respondemos por lo que la ley nos obliga. No respondemos por decisiones tomadas con datos mal registrados ni por la orientación general de la aplicación, salvo que el error sea nuestro. Nada de esto limita los derechos que te da el Estatuto del Consumidor (Ley 1480 de 2011).',
    ],
  },
  {
    title: '8. Ley aplicable',
    paragraphs: [
      `Estos términos se rigen por las leyes de Colombia. Si tienes un problema, escríbenos primero a ${CONTACT_EMAIL} para buscar una solución.`,
    ],
  },
];

/** @type {LegalSection[]} */
export const PRIVACY = [
  {
    title: '1. Quién trata tus datos',
    paragraphs: [
      `Texto actualizado el ${TEXT_UPDATED}. Aclara la versión del 1 de diciembre de 2026 y no cambia para qué usamos tus datos.`,
      `Los responsables del tratamiento son ${RESPONSIBLES.join(', ')}. ${CONTACT_ADDRESS}. El equipo de Rinde atiende las consultas y los reclamos sobre tus datos en ${CONTACT_EMAIL}.`,
      'Esta política sigue la Ley 1581 de 2012 y el Decreto 1377 de 2013 de protección de datos personales.',
    ],
  },
  {
    title: '2. Qué datos recogemos',
    items: [
      'Cuenta: correo, nombre, contraseña guardada de forma cifrada (nunca la vemos), zona horaria y preferencias.',
      'Inicio con Google (solo si lo usas): tu correo, tu nombre y la confirmación de Google de que eres tú. No recibimos tu contraseña de Google.',
      'Finanzas: los movimientos, presupuestos, tarjetas, cuentas por cobrar o pagar y metas que registres, y los soportes (fotos o PDF) que adjuntes.',
      'Grupos: las vacas y los negocios de los que hagas parte, tus aportes y movimientos en ellos, y tu rol.',
      'Reflexión (opcional): qué representó una compra para ti y cómo te sentiste con ella.',
      'Voz y WhatsApp (solo si los usas): el audio que dictas para anotar y los mensajes que envíes al bot. De WhatsApp guardamos tu número o tu identificador de usuario y el identificador de cada mensaje, no el texto.',
      'Notificaciones: un identificador técnico de tu navegador o de tu celular para enviarte avisos, si los activas.',
      'Reportes de fallos de la app: si la app del celular se cierra por un error, el detalle técnico del error, el modelo y la versión del sistema del teléfono y la versión de la app. No incluye tus movimientos, montos, correo ni nombre.',
    ],
    paragraphs: [
      'No recogemos datos de tus cuentas bancarias ni tus contraseñas bancarias.',
      'Cómo te sentiste con una compra lo tratamos como dato sensible: no estás obligado a responder y Rinde funciona igual sin esa respuesta. La usamos solo para mostrarte tu reflexión semanal y no se la enviamos a la IA. No te pedimos otros datos sensibles, como los de salud; evita escribirlos en tus descripciones.',
    ],
  },
  {
    title: '3. Para qué los usamos',
    items: [
      'Prestarte el servicio: guardar tus registros, calcular tus totales, presupuestos y avances.',
      'Clasificar tus movimientos, darte consejos y responder tus preguntas al asistente, también con inteligencia artificial.',
      'Enviarte correos de verificación, recuperación de contraseña e invitaciones, y los recordatorios que tú configures, por correo, notificación o WhatsApp.',
      'Mostrar a los miembros de una vaca o socios de un negocio lo que corresponde a ese grupo.',
      'Mantener la seguridad del servicio y corregir errores de la web y de la app.',
    ],
    paragraphs: ['No vendemos tus datos ni los usamos para publicidad.'],
  },
  {
    title: '4. Con quién se comparten',
    paragraphs: [
      'Usamos proveedores que procesan datos por nosotros, solo para lo necesario. Algunos tratan tus datos fuera de Colombia, sobre todo en Estados Unidos, y al aceptar autorizas ese envío:',
    ],
    items: [
      'Supabase: base de datos y almacenamiento de soportes.',
      'Render y Vercel: servidores donde corre la aplicación.',
      'Google Gemini (IA): recibe la descripción de un movimiento para sugerir su categoría; para los consejos, solo totales agregados (sin nombres ni descripciones); y lo que le escribas al asistente o al bot de WhatsApp, junto con tus presupuestos del mes y los totales por categoría que el asistente consulte para responderte. Usamos su modalidad de pago: Google no usa lo que le enviamos ni las respuestas para mejorar sus productos, y las guarda por un tiempo limitado solo por seguridad, para detectar usos prohibidos o si la ley lo exige.',
      'Groq: transcribe el audio cuando dictas un movimiento; no guardamos el audio.',
      'Meta (WhatsApp), solo si vinculas tu número al bot.',
      'Brevo: envío de correos.',
      'Google Firebase (Cloud Messaging y Crashlytics): envía las notificaciones al celular y recibe los reportes de fallos de la app.',
      'RevenueCat: gestionará la suscripción Premium cuando exista. Hoy no cobramos y no le enviamos tus datos.',
      'Google, solo si entras con tu cuenta de Google.',
      'Los servicios de notificaciones de tu navegador o de tu celular (Google, Apple o Mozilla), si activas los avisos.',
    ],
  },
  {
    title: '5. Tus derechos',
    paragraphs: ['Como titular de los datos puedes:'],
    items: [
      'conocer, actualizar y rectificar tus datos (muchos los cambias tú mismo en la aplicación);',
      'pedir prueba de la autorización que nos diste;',
      'saber cómo hemos usado tus datos;',
      'revocar la autorización y pedir que borremos tus datos: puedes eliminar tu cuenta desde Cuenta o escribirnos;',
      'presentar quejas ante la Superintendencia de Industria y Comercio después de consultarnos.',
    ],
  },
  {
    title: '6. Cómo ejercerlos',
    paragraphs: [
      `Escríbenos a ${CONTACT_EMAIL} desde el correo de tu cuenta. Respondemos consultas en máximo 10 días hábiles y reclamos en máximo 15 días hábiles. Si necesitamos más tiempo te diremos por qué, y la ley nos da hasta 5 días hábiles más para consultas y 8 para reclamos.`,
    ],
  },
  {
    title: '7. Cuánto tiempo los guardamos',
    paragraphs: [
      'Las bases de datos estarán vigentes mientras exista Rinde, y tus datos, mientras tengas la cuenta. Al eliminarla borramos tus datos personales y tus registros; los aportes y movimientos que hiciste en vacas o negocios de otros quedan sin tu nombre para no alterar los totales del grupo. Las copias de seguridad de los proveedores se borran en sus ciclos normales.',
    ],
  },
  {
    title: '8. Seguridad',
    paragraphs: [
      'Las conexiones van cifradas (HTTPS), las contraseñas se guardan con un algoritmo de un solo sentido y cada consulta a la base solo devuelve los datos de quien la hace. Ningún sistema es infalible: si detectamos un incidente que afecte tus datos te avisaremos.',
    ],
  },
  {
    title: '9. Datos en tu dispositivo y cookies',
    paragraphs: [
      'Para funcionar sin conexión, Rinde guarda en tu navegador una copia de tus datos y tu sesión. No usamos cookies de rastreo ni de publicidad. Al cerrar sesión se borra la copia del dispositivo.',
      'En la app del celular, tu sesión y lo que anotas sin conexión se guardan en el almacenamiento seguro del teléfono hasta que se envían. La app no tiene publicidad ni rastreo.',
    ],
  },
  {
    title: '10. Menores de edad',
    paragraphs: ['Rinde es para mayores de 18 años. No recogemos a sabiendas datos de menores.'],
  },
  {
    title: '11. Cambios',
    paragraphs: [
      'Si cambiamos esta política de fondo te avisaremos en la aplicación y te pediremos aceptarla de nuevo. Arriba aparece la fecha de la versión vigente.',
    ],
  },
];
