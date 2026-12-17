-- ============================================================================
-- Buzón del SAT: guardar el CONTENIDO, no sólo el título.
--
-- Por qué: `sat_buzon` nació con una sola columna `documento`, pensando en que
-- cada entrada tenía un PDF. El contrato de SatGo dice otra cosa: cada
-- NotificacionRow trae hasta TRES documentos distintos —
--
--   pdfContent                        la notificación
--   actoAdministrativoRow.pdfContent  el acto administrativo (el documento
--                                     real del requerimiento: lo que pide
--                                     el SAT y con qué fundamento)
--   acuseRow.pdfContent               el acuse de notificación (la constancia
--                                     de cuándo quedó notificado, que es la
--                                     que hace correr el plazo)
--
-- Con una sola columna se perdían dos de cada tres, y precisamente los dos que
-- importan cuando hay un requerimiento: qué piden y desde cuándo corre.
--
-- También se guarda `enlace`, que el proveedor devuelve en cada comunicado y
-- hasta hoy se descartaba. Es la URL del documento en el portal del SAT: la
-- única salida cuando el proveedor contesta `descargaExitosa:false` y no dice
-- por qué, que es lo que está pasando hoy.
--
-- Idempotente: se puede correr dos veces sin romper nada.
-- ============================================================================

-- El enlace al documento en el portal. Sirve para TODAS las clases: en los
-- comunicados es lo único que se guarda (son muchos y casi siempre
-- informativos), y en los demás es el plan B cuando la descarga falla.
ALTER TABLE sat_buzon ADD COLUMN IF NOT EXISTS enlace TEXT;

-- El acto administrativo. Es el documento que de verdad interesa de un
-- requerimiento; sin él sólo se sabe el título del acto.
ALTER TABLE sat_buzon ADD COLUMN IF NOT EXISTS documento_acto        TEXT;
ALTER TABLE sat_buzon ADD COLUMN IF NOT EXISTS documento_acto_nombre VARCHAR(160);

-- El acuse de notificación. Es la constancia de la fecha en que surtió
-- efectos, de la que cuelga el plazo para responder.
ALTER TABLE sat_buzon ADD COLUMN IF NOT EXISTS documento_acuse        TEXT;
ALTER TABLE sat_buzon ADD COLUMN IF NOT EXISTS documento_acuse_nombre VARCHAR(160);

-- Cuándo se intentó bajar por última vez. Distinto de `descargado_at`, que
-- sólo se llena cuando SÍ se consiguió: sin esta columna, el repaso semanal no
-- puede distinguir «nunca se ha intentado» de «se intentó hace una hora y
-- falló», y reintentaría lo mismo en bucle dentro de la misma corrida.
ALTER TABLE sat_buzon ADD COLUMN IF NOT EXISTS intento_ultimo_at TIMESTAMPTZ;

-- ---------------------------------------------------------------------------
-- El índice que usa el repaso semanal para encontrar lo que le falta bajar.
--
-- La consulta es «de esta empresa, los requerimientos y notificaciones que no
-- tienen documento, empezando por los más recientes». Parcial a propósito: en
-- cuanto una entrada se baja sale del índice, así que el índice encoge con el
-- tiempo en vez de crecer, y nunca indexa los comunicados —de los que no se
-- baja el PDF por decisión, no por falta de ganas.
-- ---------------------------------------------------------------------------
-- El `NULLS LAST` no es decoracion: en Postgres `DESC` implica NULLS FIRST, y
-- la consulta del repaso ordena `fecha DESC NULLS LAST` para que las entradas
-- sin fecha no se cuelen por delante de un requerimiento reciente. Si el indice
-- no dice lo mismo, el planificador ordena a mano y aparece un Sort que el
-- indice venia justamente a evitar. Se vio en el EXPLAIN del ensayo.
DROP INDEX IF EXISTS ix_sat_buzon_pendiente_descarga;
CREATE INDEX IF NOT EXISTS ix_sat_buzon_pendiente_descarga
  ON sat_buzon (company_id, fecha DESC NULLS LAST)
  WHERE documento IS NULL AND clase IN ('notificacion', 'requerimiento');

COMMENT ON COLUMN sat_buzon.enlace IS
  'URL del documento en el portal del SAT. En comunicados es lo unico que se guarda; en el resto es el plan B cuando la descarga falla.';
COMMENT ON COLUMN sat_buzon.documento_acto IS
  'PDF (base64) del acto administrativo: que pide el SAT y con que fundamento.';
COMMENT ON COLUMN sat_buzon.documento_acuse IS
  'PDF (base64) del acuse de notificacion: la fecha desde la que corre el plazo.';
COMMENT ON COLUMN sat_buzon.intento_ultimo_at IS
  'Ultimo INTENTO de descarga, haya salido bien o mal. descargado_at solo se llena cuando salio bien.';
