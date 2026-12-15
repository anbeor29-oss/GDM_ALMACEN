-- ===========================================================================
-- EL BUZÓN TRIBUTARIO, GUARDADO.
--
-- Hasta ahora el Panel fiscal preguntaba a SatGo cada vez que alguien abría la
-- pantalla y no guardaba nada. Eso tiene tres consecuencias que se notan:
--
--   · lo que el SAT retira del portal, se pierde. El buzón enseña unos meses;
--     pasado ese plazo, un requerimiento que llegó ya no se puede volver a ver;
--   · cada visita son tres llamadas con e.firma, lentas, para volver a traer lo
--     mismo;
--   · y no hay forma de saber qué había ayer, que es justo lo que se pregunta
--     cuando aparece un crédito fiscal.
--
-- Se guarda lo que el SAT manda, tal cual, y se conserva DOS AÑOS. Pasado ese
-- tiempo se borra solo: no es un archivo histórico, es una copia de trabajo, y
-- un buzón de diez años acabaría pesando más que la contabilidad.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS sat_buzon (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id        UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,

  -- En qué pestaña va. Un REQUERIMIENTO obliga y tiene plazo; una NOTIFICACIÓN
  -- es un acto notificado; un COMUNICADO informa «y no crea derechos». Verlos
  -- revueltos hace que el que tiene plazo se pierda entre avisos.
  clase             VARCHAR(20) NOT NULL
                    CHECK (clase IN ('comunicado','notificacion','requerimiento')),

  -- El identificador que da el SAT: `id` en comunicados, `rowKey` o `folio` en
  -- notificaciones. Es lo que evita guardar dos veces lo mismo.
  id_sat            VARCHAR(160) NOT NULL,

  asunto            TEXT,
  fecha             DATE,
  autoridad         TEXT,
  folio             VARCHAR(100),
  leido             BOOLEAN NOT NULL DEFAULT false,

  -- Comunicado que avisa de obligaciones omitidas: no obliga, pero es el que
  -- conviene atender ANTES de que llegue el requerimiento.
  por_omision       BOOLEAN NOT NULL DEFAULT false,

  -- Todo lo que mandó el SAT, sin recortar. Si mañana hace falta un campo que
  -- hoy no se pinta, está aquí y no hay que volver a pedirlo.
  datos             JSONB,

  -- El documento, cuando se consigue. Se guarda al abrirlo, no al listar:
  -- bajar dos años de PDF de todos los clientes de una vez tardaría una
  -- eternidad y ocuparía más de lo que vale.
  documento         TEXT,
  documento_nombre  VARCHAR(160),
  descargado_at     TIMESTAMPTZ,

  -- Cuántas veces se ha intentado bajar y qué dijo el proveedor la última vez.
  -- SatGo responde `descargaExitosa:false` cuando él mismo no pudo bajarlo del
  -- SAT; sin esto no habría forma de distinguir «no tiene PDF» de «falló».
  descarga_intentos SMALLINT NOT NULL DEFAULT 0,
  descarga_nota     TEXT,

  -- Cuándo lo vimos por primera vez y por última. La primera fecha es la que
  -- importa: dice desde cuándo lo teníamos, aunque el SAT lo haya retirado.
  visto_primera     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  visto_ultima      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT sat_buzon_unico UNIQUE (company_id, clase, id_sat)
);

-- El listado siempre es «de esta empresa, lo más reciente arriba».
CREATE INDEX IF NOT EXISTS ix_sat_buzon_empresa
  ON sat_buzon (company_id, fecha DESC);

-- La purga busca por fecha en toda la tabla.
CREATE INDEX IF NOT EXISTS ix_sat_buzon_fecha ON sat_buzon (fecha);

-- Lo pendiente de leer, que es el contador del Panel fiscal.
CREATE INDEX IF NOT EXISTS ix_sat_buzon_sin_leer
  ON sat_buzon (company_id, clase) WHERE NOT leido;

COMMENT ON TABLE sat_buzon IS
  'Buzon tributario del SAT guardado: comunicados, notificaciones y requerimientos. '
  'Se conserva 2 anos y despues se borra solo.';
COMMENT ON COLUMN sat_buzon.documento IS
  'PDF en base64, cuando se consiguio. Se baja al abrirlo, no al listar.';
COMMENT ON COLUMN sat_buzon.visto_primera IS
  'Desde cuando lo tenemos. Importa porque el SAT retira del portal lo viejo.';
