import { env } from '../config/env.js';
import { currentRegion, t } from '../i18n/index.js';

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 8000;

/**
 * Envía un correo con la API de Brevo (HTTPS: Render bloquea SMTP en el plan gratis).
 * A los correos de dominio `.test` (pruebas) nunca envía nada. Sin `EMAIL_API_KEY` tampoco: en desarrollo imprime el texto en la consola para poder
 * seguir el enlace a mano; en producción solo avisa del error, porque el texto trae un enlace
 * que da acceso a la cuenta y no debe quedar en los logs.
 * @param {{ to: string, subject: string, html: string, text: string }} mail
 * @returns {Promise<void>}
 * @throws {Error} Si Brevo responde con error o no responde a tiempo.
 */
export async function sendEmail({ to, subject, html, text }) {
  // `.test` es un dominio reservado (RFC 2606) que nunca existe: lo usan las pruebas. Enviarle
  // gastaría la cuota de Brevo en correos que rebotan.
  if (to.toLowerCase().endsWith('.test')) return;
  if (!env.emailApiKey || !env.emailFrom) {
    if (env.nodeEnv === 'production') {
      console.error('No se envió el correo: faltan EMAIL_API_KEY o EMAIL_FROM');
    } else {
      console.info(`[correo de desarrollo] Para: ${to} | ${subject}\n${text}`);
    }
    return;
  }
  const res = await fetch(BREVO_URL, {
    method: 'POST',
    headers: {
      'api-key': env.emailApiKey,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { name: 'Rinde', email: env.emailFrom },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Brevo respondió ${res.status}`);
}

/**
 * Envía el correo con el enlace para crear una contraseña nueva.
 * @param {{ to: string, link: string, minutes: number }} data `minutes`: cuánto dura el enlace.
 * @returns {Promise<void>}
 */
export async function sendPasswordResetEmail({ to, link, minutes }) {
  const text = [
    t('Recibimos una solicitud para cambiar la contraseña de tu cuenta de Rinde.'),
    t('Crea una nueva desde este enlace (vence en {minutes} minutos):', { minutes }),
    link,
    '',
    t('Si no la pediste, ignora este correo: tu contraseña sigue igual.'),
  ].join('\n');
  await sendEmail({
    to,
    subject: t('Recupera tu contraseña de Rinde'),
    html: accountHtml({
      heading: t('Crea una nueva contraseña'),
      intro:
        t('Recibimos una solicitud para cambiar la contraseña de tu cuenta. Toca el botón para crear una nueva.'),
      button: t('Crear nueva contraseña'),
      link,
      expiry: t('{minutes} minutos', { minutes }),
      footer: t('Si no pediste este cambio, ignora este correo: tu contraseña sigue igual.'),
    }),
    text,
  });
}

/**
 * Envía el correo con el enlace para verificar la cuenta recién creada (FT-0016).
 * @param {{ to: string, link: string, hours: number }} data `hours`: cuánto dura el enlace.
 * @returns {Promise<void>}
 */
export async function sendVerificationEmail({ to, link, hours }) {
  const text = [
    t('Bienvenido a Rinde. Confirma que este correo es tuyo para empezar a usar tu cuenta.'),
    t('Verifícalo desde este enlace (vence en {hours} horas):', { hours }),
    link,
    '',
    t('Si no creaste una cuenta en Rinde, ignora este correo: nadie podrá entrar con él.'),
  ].join('\n');
  await sendEmail({
    to,
    subject: t('Confirma tu correo de Rinde'),
    html: accountHtml({
      heading: t('Confirma tu correo'),
      intro: t('Ya casi. Toca el botón para confirmar que este correo es tuyo y entrar a Rinde.'),
      button: t('Confirmar mi correo'),
      link,
      expiry: t('{hours} horas', { hours }),
      footer:
        t('Si no creaste una cuenta en Rinde, ignora este correo: nadie podrá entrar con él.'),
    }),
    text,
  });
}

/**
 * Envía al titular del correo el enlace para poner su contraseña cuando alguien intentó crear una
 * cuenta con ese correo y la cuenta aún no estaba verificada (F-02). Usa el enlace de restablecer.
 * @param {{ to: string, link: string, minutes: number }} data `minutes`: cuánto dura el enlace.
 * @returns {Promise<void>}
 */
export async function sendAccountClaimEmail({ to, link, minutes }) {
  const text = [
    t('Alguien, quizá tú, intentó crear una cuenta de Rinde con este correo.'),
    t('Si fuiste tú, pon tu contraseña desde este enlace (vence en {minutes} minutos):', { minutes }),
    link,
    '',
    t('Si no fuiste tú, ignora este correo: nadie podrá entrar a esa cuenta.'),
  ].join('\n');
  await sendEmail({
    to,
    subject: t('Termina de crear tu cuenta de Rinde'),
    html: accountHtml({
      heading: t('Pon tu contraseña'),
      intro: t('Alguien, quizá tú, intentó crear una cuenta de Rinde con este correo. Si fuiste tú, toca el botón para poner tu contraseña.'),
      button: t('Poner mi contraseña'),
      link,
      expiry: t('{minutes} minutos', { minutes }),
      footer: t('Si no fuiste tú, ignora este correo: nadie podrá entrar a esa cuenta.'),
    }),
    text,
  });
}

/**
 * Avisa que la cuenta se eliminó (FT-0017). Si no fue el dueño, al menos se entera.
 * @param {{ to: string }} data
 * @returns {Promise<void>}
 */
export async function sendAccountDeletedEmail({ to }) {
  const footer =
    t('Si no fuiste tú, alguien entró con tu contraseña: cámbiala en los demás servicios donde la uses y escríbenos respondiendo este correo.');
  await sendEmail({
    to,
    subject: t('Tu cuenta de Rinde fue eliminada'),
    html: accountHtml({
      heading: t('Tu cuenta fue eliminada'),
      intro:
        t('Borramos tu cuenta de Rinde y tus datos: movimientos, presupuestos, tarjetas, soportes y ajustes. Esto no se puede deshacer. Si algún día vuelves, puedes crear una cuenta nueva con este mismo correo.'),
      footer,
    }),
    text: [
      t('Borramos tu cuenta de Rinde y tus datos: movimientos, presupuestos, tarjetas, soportes y ajustes.'),
      t('Esto no se puede deshacer. Si algún día vuelves, puedes crear una cuenta nueva con este mismo correo.'),
      '',
      footer,
    ].join('\n'),
  });
}

/**
 * Plantilla HTML de los correos de la cuenta (recuperar contraseña, verificar el correo y avisar que
 * se eliminó). Usa tablas y estilos en línea porque Gmail y Outlook ignoran el CSS moderno; los
 * colores son los de la marca (violeta #6142ff). Los textos son fijos del backend, no los escribe
 * el usuario.
 * @param {{ heading: string, intro: string, button?: string, link?: string, expiry?: string, footer: string }} data
 *   `expiry`: cuánto dura el enlace (p. ej. "30 minutos"). Sin `link` el correo no lleva botón.
 * @returns {string}
 */
function accountHtml({ heading, intro, button, link, expiry, footer }) {
  const action = link
    ? `<a href="${link}" style="display:inline-block;background:#6142ff;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:14px 28px;border-radius:12px">
            ${button}
          </a>
          <p style="margin:28px 0 0;font-size:13px;line-height:1.6;color:#6e6b7b">
            ${t('El enlace vence en {expiry} y sirve una sola vez. Si el botón no funciona, copia esta dirección en tu navegador:', { expiry })}<br>
            <a href="${link}" style="color:#5b3df5;word-break:break-all">${link}</a>
          </p>`
    : '';
  return `<!doctype html>
<html lang="${currentRegion().language}">
<body style="margin:0;padding:0;background:#f5f4f9;font-family:Arial,Helvetica,sans-serif;color:#16141f">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f4f9;padding:32px 16px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;padding:40px 32px">
        <tr><td>
          <p style="margin:0 0 32px;font-size:20px;font-weight:bold">
            <span style="display:inline-block;width:28px;height:28px;border-radius:8px;background:#6142ff;vertical-align:middle"></span>
            <span style="vertical-align:middle;margin-left:8px">Rinde</span>
          </p>
          <h1 style="margin:0 0 12px;font-size:24px;line-height:1.3">${heading}</h1>
          <p style="margin:0 0 28px;font-size:15px;line-height:1.6;color:#4b4858">
            ${intro}
          </p>
          ${action}
          <hr style="border:none;border-top:1px solid #ece9f3;margin:28px 0">
          <p style="margin:0;font-size:13px;line-height:1.6;color:#6e6b7b">
            ${footer}
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

/**
 * Escapa un texto escrito por un usuario (nombre de la vaca, de quien invita) antes de ponerlo
 * en el HTML del correo.
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/**
 * Envía la invitación a una vaca (FT-0014) con el enlace para unirse.
 * @param {{ to: string, inviter: string, vacaName: string, goal: string, link: string }} data
 *   `goal`: la meta ya formateada (p. ej. "$ 500.000").
 * @returns {Promise<void>}
 */
export async function sendVacaInvitationEmail({ to, inviter, vacaName, goal, link }) {
  const text = [
    t('{inviter} te invitó a la vaca "{vacaName}" en Rinde (meta: {goal}).', { inviter, vacaName, goal }),
    t('Únete desde este enlace (si no tienes cuenta, créala con este mismo correo):'),
    link,
    '',
    t('Si no conoces a quien te invita, ignora este correo.'),
  ].join('\n');
  await sendEmail({
    to,
    subject: t('{inviter} te invitó a la vaca "{vacaName}"', { inviter, vacaName }),
    html: invitationHtml({
      heading: t('Te invitaron a una vaca'),
      intro: t('{inviter} te invitó a {vacaName}, una meta de ahorro en grupo de {goal}. Únete para ver cuánto lleva cada uno y registrar tus aportes.', {
        inviter: `<strong>${escapeHtml(inviter)}</strong>`,
        vacaName: `<strong>${escapeHtml(vacaName)}</strong>`,
        goal: escapeHtml(goal),
      }),
      button: t('Unirme a la vaca'),
      link,
    }),
    text,
  });
}

/** Cómo se llama cada rol en el correo de invitación a un negocio. */
const ROLE_TEXT = {
  get dueno() { return t('como dueño'); },
  get editor() { return t('para registrar sus ventas y gastos'); },
  get lector() { return t('para ver sus finanzas'); },
};

/**
 * Envía la invitación a un negocio (FT-0016) con el enlace para unirse.
 * @param {{ to: string, inviter: string, businessName: string, role: 'dueno'|'editor'|'lector', link: string }} data
 * @returns {Promise<void>}
 */
export async function sendBusinessInvitationEmail({ to, inviter, businessName, role, link }) {
  const text = [
    t('{inviter} te invitó al negocio "{businessName}" en Rinde {role}.', { inviter, businessName, role: ROLE_TEXT[role] }),
    t('Únete desde este enlace (si no tienes cuenta, créala con este mismo correo):'),
    link,
    '',
    t('Si no conoces a quien te invita, ignora este correo.'),
  ].join('\n');
  await sendEmail({
    to,
    subject: t('{inviter} te invitó al negocio "{businessName}"', { inviter, businessName }),
    html: invitationHtml({
      heading: t('Te invitaron a un negocio'),
      intro: t('{inviter} te invitó a {businessName} {role}. Las finanzas del negocio quedan separadas de las tuyas.', {
        inviter: `<strong>${escapeHtml(inviter)}</strong>`,
        businessName: `<strong>${escapeHtml(businessName)}</strong>`,
        role: ROLE_TEXT[role],
      }),
      button: t('Unirme al negocio'),
      link,
    }),
    text,
  });
}

/**
 * Plantilla HTML de las invitaciones (vacas y negocios), con el mismo estilo que la de recuperar
 * la contraseña. `intro` ya viene escapado (es HTML).
 * @param {{ heading: string, intro: string, button: string, link: string }} data
 * @returns {string}
 */
function invitationHtml({ heading, intro, button, link }) {
  return `<!doctype html>
<html lang="${currentRegion().language}">
<body style="margin:0;padding:0;background:#f5f4f9;font-family:Arial,Helvetica,sans-serif;color:#16141f">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f4f9;padding:32px 16px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;padding:40px 32px">
        <tr><td>
          <p style="margin:0 0 32px;font-size:20px;font-weight:bold">
            <span style="display:inline-block;width:28px;height:28px;border-radius:8px;background:#6142ff;vertical-align:middle"></span>
            <span style="vertical-align:middle;margin-left:8px">Rinde</span>
          </p>
          <h1 style="margin:0 0 12px;font-size:24px;line-height:1.3">${heading}</h1>
          <p style="margin:0 0 28px;font-size:15px;line-height:1.6;color:#4b4858">
            ${intro}
          </p>
          <a href="${link}" style="display:inline-block;background:#6142ff;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:14px 28px;border-radius:12px">
            ${button}
          </a>
          <p style="margin:28px 0 0;font-size:13px;line-height:1.6;color:#6e6b7b">
            ${t('Si no tienes cuenta, créala con este mismo correo. Si el botón no funciona, copia esta dirección en tu navegador:')}<br>
            <a href="${link}" style="color:#5b3df5;word-break:break-all">${link}</a>
          </p>
          <hr style="border:none;border-top:1px solid #ece9f3;margin:28px 0">
          <p style="margin:0;font-size:13px;line-height:1.6;color:#6e6b7b">
            ${t('Si no conoces a quien te invita, ignora este correo.')}
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
