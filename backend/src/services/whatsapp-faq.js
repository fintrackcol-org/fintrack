import { env } from '../config/env.js';
import { t } from '../i18n/index.js';

/** Correo de contacto, el mismo de la política de privacidad (`frontend/src/pages/legal/legalContent.js`). */
const SUPPORT_EMAIL = 'rindeoficial@gmail.com';

/**
 * Preguntas frecuentes del bot, con respuestas escritas por el equipo: nada lo inventa una IA. Se prueban en
 * orden sobre el texto en minúsculas y sin tildes; la primera que coincide responde.
 */
const FAQ = [
  [
    /(?<!\p{L})(elimin\p{L}*|borr\p{L}*|cerrar|cierro|delete|apag\p{L}*|exclu\p{L}*) (mi|la|my|minha) (cuenta|account|conta)(?!\p{L})/u,
    () => t('Tu cuenta se elimina desde la app: entra a tu cuenta y, al final, toca "Eliminar cuenta". Aquí no puedo hacerlo por ti.'),
  ],
  [
    /(?<!\p{L})(desconect\p{L}*|disconnect|dejar de usar (whatsapp|este chat))(?!\p{L})/u,
    () => t('Para desconectar este número, abre Rinde, entra a tu cuenta y toca "Anotar por WhatsApp" → "Desconectar". Tus movimientos no se borran.'),
  ],
  [
    /(?<!\p{L})(hablar con|asesor|soporte|servicio al cliente|una persona|un humano|queja|reclamo|no funciona|support|human|suporte|atendente)(?!\p{L})/u,
    () => t('Soy un bot. Para hablar con el equipo de Rinde, escribe a {email} y cuéntanos qué pasó. No mandes claves ni códigos.', { email: SUPPORT_EMAIL }),
  ],
  [
    /(?<!\p{L})(segur[oa]s?|seguridad|clave|claves|contrasena|privacidad|mis datos|estafa|robar|safe|secure|password|privacy|my data|scam|senha|privacidade|meus dados|golpe)(?!\p{L})/u,
    () => t('Rinde no entra a tu banco ni mueve tu plata, y nunca te pide claves ni códigos. Si alguien te los pide a nombre de Rinde, no se los des. Qué hacemos con tus datos: {url}', { url: `${env.appUrl}/privacidad` }),
  ],
  [
    /(?<!\p{L})(cuanto (cuesta|vale|cobran)|precio|es gratis|gratis|premium|hay que pagar|how much (is it|does it cost)|price|free|quanto custa|preco|gratuito)(?!\p{L})/u,
    () => t('Hoy no se cobra nada por usar Rinde. Premium llega pronto.'),
  ],
  [
    /(?<!\p{L})(conect\p{L}*|sincroniz\p{L}*|vincul\p{L}*|connect|link|sync) .*(banco|nequi|daviplata|bancolombia|nu|tarjeta|bank|card|cartao)(?!\p{L})/u,
    () => t('Rinde no se conecta a tu banco. Cuéntame aquí cada pago, como "mercado 80 mil", y queda anotado.'),
  ],
  [
    /(?<!\p{L})(cuanto debo|cuanto me deben|mis deudas|deudas|how much do i owe|my debts?|quanto devo|minhas dividas)(?!\p{L})/u,
    () => t('Tus deudas están en la app, con lo que falta y cada abono: {url}', { url: `${env.appUrl}/app/cuentas` }),
  ],
  [
    /(?<!\p{L})(corrij\p{L}*|corregir|arregl\p{L}*|me equivoque|edit\p{L}*|borr\p{L}*|fix|undo|mistake|corrig\p{L}*|errei|apag\p{L}*)(?!\p{L})/u,
    () => t('Para arreglar lo último que anotaste aquí, escribe "corregir almuerzo 18 mil". Para quitarlo, escribe "borrar". Lo de antes se cambia en la app.'),
  ],
  [
    /(?<!\p{L})(anot\p{L}*|registr\p{L}*|agreg\p{L}*|record|log|add|adicion\p{L}*)(?!\p{L})/u,
    () => t('Escríbeme en qué fue y cuánto: "almuerzo 15 mil". Si te entró plata: "me pagaron 200 mil". Si fue otro día, dilo: "ayer taxi 12 mil".'),
  ],
  [
    /(?<!\p{L})(que es rinde|para que sirve|quien eres|que eres|eres (un|una) (bot|robot|ia|persona)|what is rinde|who are you|are you a (bot|robot)|o que e (o )?rinde|quem e voce)(?!\p{L})/u,
    () => t('Soy el bot de Rinde, la app que te dice cuánto puedes gastar sin quedarte corto antes de tu próximo ingreso. Aquí anotas lo que gastas y lo que te entra sin abrir la app.'),
  ],
  [
    /^\W*(muchas gracias|gracias|thanks|thank you|obrigad[oa]|valeu)(?!\p{L})/u,
    () => t('Con gusto. Cuando gastes algo, cuéntamelo aquí.'),
  ],
];

/** Saludos y pedidos de ayuda: se responden con lo que sabe hacer el bot. */
const GREETING =
  /^\W*(hola|buenas|buenos dias|buenas (tardes|noches)|ayuda|menu|hi|hello|hey|help|oi|ola|bom dia|boa (tarde|noite)|ajuda)(?!\p{L})/u;

/**
 * @param {string} asked Lo que escribió la persona, en minúsculas y sin tildes.
 * @returns {string|null} La respuesta, o `null` si no es una de las preguntas frecuentes.
 */
export function faqAnswer(asked) {
  return FAQ.find(([question]) => question.test(asked))?.[1]() ?? null;
}

/**
 * @param {string} asked
 * @returns {boolean}
 */
export const isGreeting = (asked) => GREETING.test(asked);
