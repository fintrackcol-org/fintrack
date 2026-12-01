# Ambiente de pruebas (QA)

Una copia de la API para probar cambios antes de llevarlos a producción. Tiene su propia base de
datos, así que lo que se haga aquí no toca a los usuarios reales. Es gratis.

> Antes estaba en AWS (FT-0064, FT-0072). El 1-dic-2026 el equipo lo retiró porque costaba plata.
> Ya no hay nada de AWS en el repositorio.

## Dónde vive

| Pieza | Dónde |
|---|---|
| API | Render, servicio `rinde-api-qa` (plan gratis) en el espacio de trabajo **Rinde QA** |
| URL | https://rinde-api-qa.onrender.com (prueba rápida: `/health`) |
| Base de datos | Supabase, proyecto gratis `rinde-qa` en la organización Fintrack (región `us-west-2`) |
| Soportes de pago | En el disco del servidor. Se pierden cada vez que Render reinicia o publica; para pruebas está bien |
| Avisos y WhatsApp | Apagados: `REMINDERS_ENABLED=false` y sin llaves de WhatsApp ni de avisos |

Las claves (`DATABASE_URL`, `JWT_SECRET`, etc.) están solo en el panel de Render de QA. Nunca van en
el repositorio ni en el chat, y nunca son las mismas de producción.

`DATABASE_URL` usa la cadena del **Session pooler** de Supabase terminada en `?sslmode=no-verify`,
igual que producción (ver [despliegue.md](despliegue.md#base-de-datos-supabase)).

Los soportes van al disco porque QA no tiene Supabase Storage. Si alguien pone `NODE_ENV=production`
en QA sin `SUPABASE_URL` ni `SUPABASE_SERVICE_KEY`, los soportes se apagan (así se protege producción).

## Cómo se publica

Se fusiona en la rama **`develop`**. Render publica QA solo desde `develop`; producción sigue
saliendo de `main` y no se entera.

```
rama propia → PR a develop → se fusiona → Render publica QA
develop probado → PR a main → se fusiona → Render y Vercel publican producción
```

Para ver si quedó arriba: abrir `https://rinde-api-qa.onrender.com/health`.

## Cosas que van a pasar (y qué hacer)

**La primera petición tarda ~50 s.** El servidor gratis de Render se duerme tras 15 minutos sin
uso. La primera petición lo despierta; las siguientes van normal. No es un error.

**La base se pausa.** Supabase pausa los proyectos gratis tras 7 días sin uso. Se nota porque la
API responde con errores de base de datos. Arreglo: entrar a Supabase, abrir el proyecto `rinde-qa`
y reactivarlo (*Restore project*). Tarda unos minutos; los datos no se pierden.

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
4. Render reinicia solo. Al arrancar, el servidor aplica lo que falte de `db/patches/`.

El paso 2 se hace una sola vez: después, los cambios de base llegan como parches nuevos en
`db/patches/` y el servidor los aplica solo.
