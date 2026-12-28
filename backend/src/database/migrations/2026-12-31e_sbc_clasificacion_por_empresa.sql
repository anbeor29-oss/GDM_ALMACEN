-- SBC bimestral: cada empresa dice qué conceptos integran, y dos que venían juntos.
-- ═══════════════════════════════════════════════════════════════════════════
-- `nomina_sbc_integracion` es el criterio GENERAL: no tiene empresa. La pantalla
-- escribía ahí, así que un administrador le habría cambiado el criterio a todas.
-- No llegó a pasar porque el guardado siempre fallaba (mandaba `confirmado` nulo a una
-- columna que no lo acepta). Ver ERRORES #215.
--
-- Lo que la empresa conteste va en su propia tabla y manda sobre el general.
--
-- Además, el fondo de ahorro (005) y el seguro de vida (011) dejaron de compartir
-- concepto con la caja de ahorro (006) y el seguro de retiro (024): se quedan con el
-- criterio que ya tenían cuando iban juntos.
--
-- REVERSIÓN:
--   DROP TABLE nomina_sbc_clasificacion;
--   DELETE FROM nomina_sbc_integracion WHERE clave IN ('005','011');
--   UPDATE nomina_sbc_integracion SET nombre = 'Caja / fondo de ahorro'  WHERE clave = '006';
--   UPDATE nomina_sbc_integracion SET nombre = 'Seguro de retiro / vida' WHERE clave = '024';
--   DELETE FROM schema_migrations WHERE filename = '2026-12-31e_sbc_clasificacion_por_empresa.sql';
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS nomina_sbc_clasificacion (
  company_id  UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  clave       TEXT        NOT NULL,          -- c_TipoPercepcion
  integra     BOOLEAN     NOT NULL,          -- ¿integra la parte VARIABLE del SBC?
  updated_by  UUID        REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (company_id, clave)
);

INSERT INTO nomina_sbc_integracion (clave, nombre, integra, nota)
SELECT n.clave, n.nombre, g.integra, g.nota
  FROM (VALUES ('005', 'Fondo de ahorro', '006'), ('011', 'Prima de seguro de vida', '024')) AS n(clave, nombre, venia_en)
  JOIN nomina_sbc_integracion g ON g.clave = n.venia_en
ON CONFLICT (clave) DO NOTHING;

UPDATE nomina_sbc_integracion SET nombre = 'Caja de ahorro'   WHERE clave = '006' AND nombre = 'Caja / fondo de ahorro';
UPDATE nomina_sbc_integracion SET nombre = 'Seguro de retiro' WHERE clave = '024' AND nombre = 'Seguro de retiro / vida';
