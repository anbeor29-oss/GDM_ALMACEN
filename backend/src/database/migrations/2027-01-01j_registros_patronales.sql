-- ============================================================================
-- REGISTROS PATRONALES — una empresa puede tener más de uno, cada uno con su
-- clase y su prima de riesgo de trabajo; cada trabajador cotiza en UNO.
--
-- POR QUÉ
-- Hasta hoy la empresa tenía un solo registro patronal y una sola prima, en
-- `companies`. Lo normal es eso, pero un mismo patrón puede tener más de un
-- registro ante el IMSS (por ejemplo, uno por centro de trabajo), y cada
-- registro tiene su propia clase y su propia prima: la de una oficina no es la
-- de la planta. Con una sola prima, la cuota patronal de
-- Riesgos de Trabajo salía con la tasa equivocada para la mitad de la plantilla.
--
-- CÓMO QUEDA
--   · nomina_registros_patronales: los registros de la empresa. Uno es el
--     PRINCIPAL. El principal se sigue copiando a companies.registro_patronal
--     y companies.prima_riesgo, para que todo lo que ya los lee (reportes,
--     encabezados, la validación de Parámetros) siga funcionando igual.
--   · nomina_empleados.registro_patronal_id: en cuál cotiza el trabajador.
--     Si la empresa tiene uno solo, se le pone ése sin preguntar.
--
-- LO QUE HACE CON LO QUE YA EXISTE
-- Cada empresa que ya tenía registro capturado recibe su renglón (PRINCIPAL),
-- con la prima que ya tenía, y sus trabajadores con patrón quedan ligados a él.
-- Los asimilados y demás contratos sin relación de trabajo (09, 10 y 99) NO se
-- ligan: su CFDI no lleva registro patronal (NOM43).
--
-- La clase de riesgo (I a V) nace vacía: la dice la tarjeta del IMSS y NEXO no
-- la adivina a partir de la prima — después de la primera revisión anual la
-- prima ya no es la media de la clase (art. 74 LSS).
--
-- REVERSIÓN:
--   DROP TRIGGER IF EXISTS trg_nomina_empleado_registro_patronal ON nomina_empleados;
--   DROP FUNCTION IF EXISTS nomina_empleado_registro_patronal();
--   ALTER TABLE nomina_empleados DROP COLUMN IF EXISTS registro_patronal_id;
--   DROP TABLE IF EXISTS nomina_registros_patronales;
--   (companies.registro_patronal y companies.prima_riesgo no se tocan aquí.)
-- ============================================================================

CREATE TABLE IF NOT EXISTS nomina_registros_patronales (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  /* 11 posiciones, como en la tarjeta de identificación patronal. */
  registro      VARCHAR(11) NOT NULL,
  /* Para distinguirlos en el alta: "Planta Celaya", "Oficinas". */
  descripcion   VARCHAR(120),
  /* Clase I a V (art. 73 LSS); la misma clave del catálogo c_RiesgoPuesto. */
  clase_riesgo  CHAR(1),
  /* Porcentaje: 0.54355, no 0.0054355. */
  prima_riesgo  NUMERIC(8,5),
  es_principal  BOOLEAN NOT NULL DEFAULT FALSE,
  activo        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMP NOT NULL DEFAULT NOW(),
  CONSTRAINT nomina_rp_registro_ck CHECK (registro ~ '^[A-Z0-9]{11}$'),
  CONSTRAINT nomina_rp_clase_ck CHECK (clase_riesgo IS NULL OR clase_riesgo IN ('1','2','3','4','5')),
  /* Los límites del art. 74 LSS: 0.5 % y 15 %. */
  CONSTRAINT nomina_rp_prima_ck CHECK (prima_riesgo IS NULL OR (prima_riesgo >= 0.5 AND prima_riesgo <= 15))
);

/* El mismo registro no se captura dos veces en la misma empresa. */
CREATE UNIQUE INDEX IF NOT EXISTS nomina_rp_empresa_registro_ux
  ON nomina_registros_patronales (company_id, registro);

/* Un solo principal por empresa. */
CREATE UNIQUE INDEX IF NOT EXISTS nomina_rp_un_principal_ux
  ON nomina_registros_patronales (company_id) WHERE es_principal;

ALTER TABLE nomina_empleados
  ADD COLUMN IF NOT EXISTS registro_patronal_id UUID
  REFERENCES nomina_registros_patronales(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS nomina_empleados_rp_ix
  ON nomina_empleados (registro_patronal_id);

COMMENT ON TABLE nomina_registros_patronales IS
  'Registros patronales del IMSS de la empresa, cada uno con su clase y prima de riesgo. El principal se copia a companies.registro_patronal/prima_riesgo.';
COMMENT ON COLUMN nomina_empleados.registro_patronal_id IS
  'Registro patronal en que cotiza el trabajador. NULL en contratos sin relación de trabajo (09, 10, 99) o si la empresa no tiene registro.';

/* ── El paso 1, en la base: vale para TODA alta, venga de la pantalla, del
 *    importador de CONTPAQ, del XML o de un script ──
 *   · contrato sin relación de trabajo (09, 10, 99) → sin registro (NOM43)
 *   · sin registro elegido → el único de la empresa, o su principal
 *   · registro elegido → tiene que ser de la MISMA empresa */
CREATE OR REPLACE FUNCTION nomina_empleado_registro_patronal() RETURNS trigger AS $$
BEGIN
  IF COALESCE(NEW.tipo_contrato, '01') IN ('09', '10', '99') THEN
    NEW.registro_patronal_id := NULL;
    RETURN NEW;
  END IF;
  IF NEW.registro_patronal_id IS NULL THEN
    SELECT r.id INTO NEW.registro_patronal_id
      FROM nomina_registros_patronales r
     WHERE r.company_id = NEW.company_id AND r.activo
     ORDER BY r.es_principal DESC, r.registro
     LIMIT 1;
  ELSIF NOT EXISTS (
    SELECT 1 FROM nomina_registros_patronales r
     WHERE r.id = NEW.registro_patronal_id AND r.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'El registro patronal elegido no es de esta empresa.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_nomina_empleado_registro_patronal ON nomina_empleados;
CREATE TRIGGER trg_nomina_empleado_registro_patronal
  BEFORE INSERT OR UPDATE OF registro_patronal_id, tipo_contrato, company_id ON nomina_empleados
  FOR EACH ROW EXECUTE FUNCTION nomina_empleado_registro_patronal();

/* ── Lo que ya existía: el registro de companies pasa a ser el principal ── */
INSERT INTO nomina_registros_patronales (company_id, registro, prima_riesgo, es_principal)
SELECT c.id, c.registro_patronal, c.prima_riesgo, TRUE
  FROM companies c
 WHERE c.registro_patronal ~ '^[A-Z0-9]{11}$'
   AND NOT EXISTS (SELECT 1 FROM nomina_registros_patronales r WHERE r.company_id = c.id);

UPDATE nomina_empleados e
   SET registro_patronal_id = r.id
  FROM nomina_registros_patronales r
 WHERE r.company_id = e.company_id
   AND r.es_principal
   AND e.registro_patronal_id IS NULL
   AND COALESCE(e.tipo_contrato, '01') NOT IN ('09', '10', '99');
