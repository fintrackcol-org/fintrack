# Ambiente de pruebas (QA)

Una copia de la API para probar cambios antes de llevarlos a producción. Tiene su propia base de
datos, así que lo que se haga aquí no toca a los usuarios reales. Es gratis.

> Antes estaba en AWS (FT-0064, FT-0072). El 1-dic-2026 el equipo lo retiró porque costaba plata:
> se borró el stack `rinde-pruebas` y la variable de GitHub, y ya no hay nada de AWS en el repositorio.
> Quedan dos limpiezas pequeñas: ver [Pendientes de AWS](#pendientes-de-aws).

## Dónde vive

| Pieza | Dónde |
|---|---|
| API | Render, servicio `rinde-api-qa` (plan gratis) en el espacio de trabajo **Rinde QA** |
| URL | https://rinde-api-qa.onrender.com (prueba rápida: `/health`) |
| Base de datos | Supabase, proyecto gratis `rinde-qa` en la organización Fintrack (región `us-west-2`) |
| Soportes de pago | En el disco del servidor. Se pierden cada vez que Render reinicia o publica; para pruebas está bien |
| Recordatorios | Apagados: `REMINDERS_ENABLED=false` y sin llaves de avisos |
| Bot de WhatsApp | App de Meta «Rinde QA», con su propio número de prueba: nunca el número de producción. Solo responde a los celulares agregados como destinatarios en Meta (máximo 5). Si faltan las llaves `WHATSAPP_*` en Render, queda apagado |
| Fotos y voz por WhatsApp | `WHATSAPP_PHOTOS_ENABLED=true`, `WHATSAPP_PHOTO_DAILY_MAX=20` y `WHATSAPP_VOICE_ENABLED=true` (la voz necesita `GROQ_API_KEY`); en producción siguen apagadas |
| Avisos de bancos en Android | `BANK_NOTICES_APPS=bancolombia,daviplata,nequi,nu`; en producción vacía, o sea apagados |
| Número libre del invitado | Encendido en QA desde el 17-dic-2026 (`GUEST_FREE_ENABLED=true`, `TRUST_PROXY=3`, contrato B04-1 §5.6); en producción sigue apagado |
| Pagos con Apple Pay (Atajos) | Encendidos para todas las cuentas de QA (`SHORTCUTS_ALLOWED_EMAILS=*`, [guía](apple-pay-atajo.md)); en producción siguen cerrados |

Las claves (`DATABASE_URL`, `JWT_SECRET`, etc.) están solo en el panel de Render de QA. Nunca van en
el repositorio ni en el chat, y nunca son las mismas de producción.

`DATABASE_URL` usa la cadena del **Session pooler** de Supabase terminada en `?sslmode=no-verify`,
igual que producción (ver [despliegue.md](despliegue.md#base-de-datos-supabase)).

Los soportes van al disco porque QA no tiene Supabase Storage. Si alguien pone `NODE_ENV=production`
en QA sin `SUPABASE_URL` ni `SUPABASE_SERVICE_KEY`, los soportes se apagan (así se protege producción).

## Cómo se publica

Render publica QA solo desde la rama **`develop`**; producción sale de `main` y no se entera.

Los cambios se proponen con una PR hacia `develop`, donde se revisan y se prueban en QA antes de pasar a
producción. `main` es la versión estable: pasar cambios de `develop` a `main` lo decide el equipo.

Antes de probar, revisar que `develop` tenga lo que se quiere ver; si no, QA corre código viejo.
Para ver si quedó arriba: abrir `https://rinde-api-qa.onrender.com/health`.

## Frontend de QA (Vercel)

La vista previa de la rama `develop` en Vercel es el frontend de QA. Para que hable con esta API:

1. Vercel → *Settings* → *Environment Variables*: `VITE_API_URL` = `https://rinde-api-qa.onrender.com`,
   solo para **Preview** y la rama **develop** (antes apuntaba a AWS; hay que cambiarla).
2. Render de QA → *Environment*: `CORS_ORIGIN` = la URL fija de `develop` en Vercel
   (`https://<proyecto>-git-develop-<equipo>.vercel.app`) y `http://localhost:5173`, separadas por coma
   y sin barra final.
3. Google Cloud → *Credentials* → cliente OAuth web: agregar el frontend de QA en
   *Authorized JavaScript origins* y `https://rinde-api-qa.onrender.com/api/v1/auth/google/redirect`
   en *Authorized redirect URIs*. Quitar las direcciones viejas de AWS (`sslip.io`).

Las vistas previas de cada PR tienen una URL distinta y QA las rechaza a propósito: para probar una
PR contra QA, usar el alias de `develop` o el frontend local (`VITE_API_URL=https://rinde-api-qa.onrender.com npm run dev`).

## Cosas que van a pasar (y qué hacer)

**La primera petición tarda ~50 s.** El servidor gratis de Render se duerme tras 15 minutos sin
uso. La primera petición lo despierta; las siguientes van normal. No es un error.

**La base se pausa.** Supabase pausa los proyectos gratis tras 7 días sin uso. Se nota porque la
API responde con errores de base de datos. Arreglo: entrar a Supabase, abrir el proyecto `rinde-qa`
y reactivarlo (*Restore project*). Tarda unos minutos y los datos no se pierden, **siempre que se
haga dentro de los 90 días** de pausa; después Supabase ya no deja restaurarlo desde el panel.

**Los soportes desaparecieron.** Normal: viven en el disco del servidor y se borran al reiniciar.

## Advertencia: QA nunca en el espacio de trabajo de producción

Render da **750 horas gratis al mes por espacio de trabajo**. Un servicio prendido todo el mes
gasta casi todas. Si QA y producción estuvieran en el mismo espacio, se pasarían de las 750 horas y
**Render apagaría también producción** hasta el mes siguiente.

Por eso QA vive en su propio espacio de trabajo (**Rinde QA**). No muevan `rinde-api-qa` al espacio
de producción ni creen ahí otros servicios gratis.

## Cargar una base nueva

Si hay que empezar de cero (proyecto nuevo de Supabase o base borrada):

1. Crear el proyecto gratis en Supabase.
2. En el **editor SQL** del proyecto, ejecutar en orden el contenido de:
   1. `db/init/01_schema.sql` (tablas)
   2. `db/init/02_seed_categorias.sql` (categorías)
   3. `db/init/03_rls.sql` (seguridad por fila)
3. Copiar la cadena del **Session pooler**, añadirle `?sslmode=no-verify` y pegarla en
   `DATABASE_URL` en el panel de Render de QA.
4. Render reinicia solo. Al arrancar, el servidor aplica los parches de
   `backend/src/config/migrations.js` (una copia a mano de `db/patches/`).

El paso 2 se hace una sola vez. Después, cada cambio de base va en `db/patches/NNN_*.sql` **y** se
copia a `backend/src/config/migrations.js`: un parche que no esté en ese archivo nunca llega a QA
(ni a producción).

## Pendientes de AWS

- [x] Borrar el stack `rinde-pruebas` en CloudFormation (región `us-east-1`): instancia EC2, IP
      elástica, bucket (ya estaba vacío), presupuesto y roles. Hecho el 1-dic-2026 (`DELETE_COMPLETE`).
- [x] GitHub → *Settings* → *Secrets and variables* → *Actions* → *Variables*: borrar
      `AWS_DEPLOY_ROLE_ARN`. Hecho el 1-dic-2026.
- [ ] **DNS:** `api-qa.rindecol.online` sigue apuntando a la IP vieja de AWS (`44.193.22.247`), que ya
      se liberó. Borrar ese registro en el panel DNS del dominio (Hostinger): si queda, otro cliente de
      AWS que reciba esa IP podría responder en nombre de Rinde. Si más adelante se quiere un nombre
      bonito para QA, se apunta con un CNAME a `rinde-api-qa.onrender.com` y se agrega en Render.
- [ ] Revisar en AWS → Systems Manager → Parameter Store si quedaron parámetros bajo
      `/rinde-pruebas/` y borrarlos (no se borran con el stack; no cobran, pero guardan secretos viejos).
