-- ===========================================================================
-- IMPUESTO SOBRE NOMINA (ISN)
-- El estado y su tasa, para calcularlo en cada nomina y dejar su pasivo.
--
-- Es un impuesto ESTATAL que paga la empresa sobre lo que eroga en sueldos. No
-- se le descuenta al trabajador, no va en el CFDI y no mueve el neto a pagar.
--
-- LA TASA LA CAPTURA LA EMPRESA
-- Cada estado fija la suya y la cambia cuando quiere. Aqui no se siembra
-- ninguna: una tasa supuesta produciria una provision que nadie pidio.
--
-- CON VIGENCIA
-- Una tasa nueva no reescribe la anterior: se guarda con la fecha desde la que
-- aplica. Asi una nomina de diciembre pagada con la tasa vieja se queda con la
-- vieja aunque en enero se capture otra.
--
-- Idempotente: se puede correr dos veces.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS nomina_isn_tasas (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,

  -- Clave c_Estado del SAT (JAL, NLE, CMX...), la misma que lleva el trabajador
  -- en su expediente y el CFDI en ClaveEntFed.
  estado      VARCHAR(3) NOT NULL
              CONSTRAINT chk_isn_estado CHECK (estado ~ '^[A-Z]{3}$'),

  -- En PORCENTAJE y no en fraccion: 3.00 es tres por ciento. Un entero y dos
  -- decimales, que es como la publica cada estado. El tope superior rechaza de
  -- paso 'NaN', que en NUMERIC es mayor que cualquier numero.
  tasa        NUMERIC(3,2) NOT NULL
              CONSTRAINT chk_isn_tasa CHECK (tasa >= 0 AND tasa <= 9.99),

  -- Desde que fecha de PAGO aplica.
  desde       DATE NOT NULL,

  -- Conceptos que ese estado no grava, elegidos por la empresa. Nace vacio: que
  -- se excluye cambia de un estado a otro y no se supone.
  excluye     TEXT[] NOT NULL DEFAULT '{}',

  created_by  UUID,
  created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Una sola tasa por estado y fecha. Es tambien el indice de la consulta que usa
-- cada nomina: "la vigente de cada estado a la fecha de pago".
CREATE UNIQUE INDEX IF NOT EXISTS ux_isn_tasa_estado_desde
  ON nomina_isn_tasas (company_id, estado, desde);

-- ---------------------------------------------------------------------------
-- El estado del trabajador, congelado en su recibo.
--
-- El impuesto se le paga al estado donde se presto el servicio. Si la persona
-- se cambia de plaza en marzo, la nomina de febrero le sigue tocando al estado
-- anterior; leerlo del expediente de hoy la moveria de lugar.
-- ---------------------------------------------------------------------------
ALTER TABLE nomina_recibos ADD COLUMN IF NOT EXISTS entidad_federativa VARCHAR(3);

-- Los recibos que ya existen lo traen dentro de su XML, en ClaveEntFed. Se toma
-- de ahi, que es lo que se timbro, y no del expediente de hoy.
UPDATE nomina_recibos
   SET entidad_federativa =
         substring(COALESCE(xml_timbrado, xml_pretimbre) from 'ClaveEntFed="([A-Z]{3})"')
 WHERE entidad_federativa IS NULL
   AND COALESCE(xml_timbrado, xml_pretimbre) ~ 'ClaveEntFed="[A-Z]{3}"';
