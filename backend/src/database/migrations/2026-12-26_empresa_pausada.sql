-- ============================================================================
-- PAUSAR UNA EMPRESA QUE SE FUE.
--
-- Por que no sirve ninguno de los tres estados que ya habia:
--
--   is_active            apaga la empresa, pero no dice por que ni desde
--                        cuando. Sin fecha no se puede contar el plazo de dos
--                        anos, que es justo lo que se quiere.
--   servicio_suspendido  es IMPAGO, y lo maneja el cobrador solo: al entrar un
--                        pago lo quita (conciliar-cobro.service). Usarlo para
--                        un cliente que se fue significaria que el sistema se
--                        lo reactiva solo, y que se le sigue facturando.
--   deleted_at           es la baja definitiva. Lo que se pide es lo de ANTES
--                        de eso: conservar todo dos anos por si vuelve o por
--                        si el SAT pregunta.
--
-- Hacen falta tres datos, no uno: CUANDO se pauso -el plazo se cuenta desde
-- ahi-, POR QUE -dentro de dos anos nadie se acordara- y QUIEN lo hizo.
--
-- Idempotente.
-- ============================================================================

ALTER TABLE companies ADD COLUMN IF NOT EXISTS pausada_at TIMESTAMPTZ;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS pausada_motivo TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS pausada_por UUID REFERENCES users(id);

COMMENT ON COLUMN companies.pausada_at IS
  'Cuando se puso en pausa esta empresa porque dejo de ser cliente. NULL = opera con normalidad. Distinto de servicio_suspendido (impago, lo quita el cobrador solo) y de deleted_at (baja definitiva). El plazo de conservacion de dos anos se cuenta desde esta fecha.';

COMMENT ON COLUMN companies.pausada_motivo IS
  'Por que se pauso, en palabras. Dentro de dos anos, cuando toque decidir si se borra, nadie se va a acordar.';

COMMENT ON COLUMN companies.pausada_por IS
  'Que super admin la pauso. Es una decision comercial con consecuencias -se paran los cobros y los avisos del SAT-, y tiene que quedar a nombre de alguien.';

-- El indice es PARCIAL a proposito: las pausadas son unas pocas entre muchas,
-- y lo que se consulta es «cuales estan pausadas» y «cuales ya cumplieron dos
-- anos». Un indice sobre toda la tabla seria mas grande y mas lento para eso.
CREATE INDEX IF NOT EXISTS idx_companies_pausadas
  ON companies (pausada_at)
  WHERE pausada_at IS NOT NULL AND deleted_at IS NULL;
