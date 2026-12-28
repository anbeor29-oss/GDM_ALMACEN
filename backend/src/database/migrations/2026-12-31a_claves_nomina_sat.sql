-- ═══════════════════════════════════════════════════════════════════════════
-- CLAVES DE PERCEPCIÓN Y DEDUCCIÓN DE NÓMINA: LAS DEL CATÁLOGO DEL SAT
--
-- El motor usaba claves propias que en el c_TipoPercepcion del SAT significan
-- otra cosa (ERRORES #211). Cotejado contra el `cat_Nomina.xls` oficial,
-- c_TipoPercepcion versión 2 rev. 4 (12/06/2026). Esta migración traduce lo YA
-- GUARDADO con las claves viejas a la clave del SAT con el MISMO significado:
--
--   vieja → SAT   concepto
--   012   → 038   Gratificaciones / bonos  (junto con la 039: «Otros ingresos por salarios»)
--   014   → 013   Cuotas sindicales pagadas por el patrón
--   015   → 029   Vales de despensa
--   028   → 012   Seguro de gastos médicos mayores
--   029   → 014   Subsidio por incapacidad
--   030   → 015   Becas
--   035   → 034   Ayuda para artículos escolares
--   036   → 035   Ayuda para anteojos
--   037   → 036   Ayuda para transporte
--   038   → 037   Ayuda para gastos de funeral
--   039   → 038   Otros ingresos gravados
--   040   → 039   Jubilaciones y pensiones (la 040 no existe en el catálogo)
--   046   → 028   Comisiones (la 046 es «Ingresos asimilados a salarios»)
--   deducción 004 «Crédito INFONAVIT» / «Seguro de daños INFONAVIT» → 009
--
-- ES UNA PERMUTACIÓN: se aplica de una sola vez por renglón (un CASE contra la
-- tabla), nunca una sustitución tras otra, que encadenaría 015→029→014.
-- La misma tabla está en `claves-sat.ts` y una prueba cuida que coincidan.
--
-- QUÉ SE TOCA
--   nomina_captura.otros_ingresos      todo: es captura del motor.
--   nomina_concepto_cuenta (PERCEPCION) la cuenta asignada sigue al concepto.
--                                       Si la empresa tenía cuenta en la 012 y
--                                       en la 039, se queda la de la 039.
--   nomina_sbc_integracion             igual; si chocan 012 y 039, queda la 039.
--   nomina_isn_tasas.excluye           los conceptos que el estado no grava.
--   nomina_recibos  SÓLO origen NEXO, estatus PENDIENTE y sin UUID: su JSON y
--                   su XML pretimbre. Así se timbran ya con la clave correcta.
--
-- QUÉ NO SE TOCA
--   Los recibos TIMBRADOS (o cancelados): así están en el SAT y el XML sellado
--   no se puede cambiar. `scripts/claves-nomina-afectadas.js` dice cuáles traen
--   una clave vieja. Los importados (CONTPAQ, bóveda) ya traían la del SAT.
--
-- Se protege contra correr dos veces: aplicar la permutación otra vez
-- revolvería todo. La marca queda en nomina_remapeos.
--
-- REVERSIÓN (aproximada: la 038 no distingue ya si era bono o «otros»):
--   aplicar la tabla al revés (013→014, 029→015, 012→028, 014→029, 015→030,
--   034→035, 035→036, 036→037, 037→038, 038→039, 039→040, 028→046; deducción
--   009 con concepto INFONAVIT → 004) en las mismas tablas, luego
--   DELETE FROM nomina_remapeos WHERE nombre = 'claves_sat_2026_12';
--   DELETE FROM schema_migrations WHERE filename = '2026-12-31a_claves_nomina_sat.sql';
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS nomina_remapeos (
  nombre      TEXT PRIMARY KEY,
  aplicado_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  nota        TEXT
);

DO $$
DECLARE
  m RECORD;
  n_captura INT; n_cuentas INT; n_sbc INT; n_isn INT; n_recibos INT;
BEGIN
  IF EXISTS (SELECT 1 FROM nomina_remapeos WHERE nombre = 'claves_sat_2026_12') THEN
    RAISE NOTICE 'Las claves de nómina ya se habían traducido; no se hace nada.';
    RETURN;
  END IF;

  /* Dentro del bloque y no afuera: así funciona igual con el ejecutor de
   * migraciones (una sola transacción) que con `psql -f` (una por sentencia). */
  DROP TABLE IF EXISTS _mapa_percepcion;
  CREATE TEMP TABLE _mapa_percepcion (viejo TEXT PRIMARY KEY, nuevo TEXT NOT NULL);
  INSERT INTO _mapa_percepcion VALUES
    ('012','038'), ('014','013'), ('015','029'), ('028','012'), ('029','014'),
    ('030','015'), ('035','034'), ('036','035'), ('037','036'), ('038','037'),
    ('039','038'), ('040','039'), ('046','028');

  /* 1. Captura del motor (arreglo de {clave, importe, ...}). */
  UPDATE nomina_captura c
     SET otros_ingresos = (
           SELECT COALESCE(jsonb_agg(
                    CASE WHEN mp.nuevo IS NULL THEN e
                         ELSE jsonb_set(e, '{clave}', to_jsonb(mp.nuevo)) END
                    ORDER BY t.ord), '[]'::jsonb)
             FROM jsonb_array_elements(c.otros_ingresos) WITH ORDINALITY AS t(e, ord)
             LEFT JOIN _mapa_percepcion mp ON mp.viejo = t.e->>'clave')
   WHERE jsonb_typeof(c.otros_ingresos) = 'array'
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(c.otros_ingresos) e
                  JOIN _mapa_percepcion mp ON mp.viejo = e->>'clave');
  GET DIAGNOSTICS n_captura = ROW_COUNT;

  /* 2. Cuenta asignada a cada concepto. Primero se quita la 012 donde también
   *    hay 039 (las dos van a 038 y la llave es única). */
  DELETE FROM nomina_concepto_cuenta a
   WHERE a.grupo = 'PERCEPCION' AND a.clave = '012'
     AND EXISTS (SELECT 1 FROM nomina_concepto_cuenta b
                  WHERE b.company_id = a.company_id AND b.grupo = 'PERCEPCION' AND b.clave = '039');
  /* Por una clave temporal: la llave (empresa, grupo, clave) es única y se
   * revisa renglón por renglón; mover 015→029 mientras la 029 sigue ahí chocaría. */
  UPDATE nomina_concepto_cuenta cc
     SET clave = '~' || mp.nuevo, updated_at = NOW()
    FROM _mapa_percepcion mp
   WHERE cc.grupo = 'PERCEPCION' AND cc.clave = mp.viejo;
  GET DIAGNOSTICS n_cuentas = ROW_COUNT;
  UPDATE nomina_concepto_cuenta SET clave = substr(clave, 2)
   WHERE grupo = 'PERCEPCION' AND clave LIKE '~%';

  /* 3. Qué integra al SBC (catálogo general). Misma regla de choque. Se mueve
   *    por una clave temporal para no pisar la llave primaria a media permutación. */
  DELETE FROM nomina_sbc_integracion WHERE clave = '012'
     AND EXISTS (SELECT 1 FROM nomina_sbc_integracion WHERE clave = '039');
  UPDATE nomina_sbc_integracion s SET clave = '~' || mp.nuevo
    FROM _mapa_percepcion mp WHERE s.clave = mp.viejo;
  GET DIAGNOSTICS n_sbc = ROW_COUNT;
  UPDATE nomina_sbc_integracion SET clave = substr(clave, 2), updated_at = NOW()
   WHERE clave LIKE '~%';

  /* 4. Conceptos que el estado no grava (arreglo de texto). */
  UPDATE nomina_isn_tasas t
     SET excluye = (
           SELECT COALESCE(array_agg(DISTINCT COALESCE(mp.nuevo, x) ORDER BY COALESCE(mp.nuevo, x)), '{}')
             FROM unnest(t.excluye) AS x
             LEFT JOIN _mapa_percepcion mp ON mp.viejo = x)
   WHERE t.excluye && ARRAY(SELECT viejo FROM _mapa_percepcion);
  GET DIAGNOSTICS n_isn = ROW_COUNT;

  /* 5. Recibos de NEXO cerrados y SIN timbrar: JSON y XML pretimbre. */
  DROP TABLE IF EXISTS _recibos_a_traducir;
  CREATE TEMP TABLE _recibos_a_traducir AS
  SELECT r.id FROM nomina_recibos r
   WHERE r.origen = 'NEXO' AND r.estatus = 'PENDIENTE' AND r.uuid IS NULL
     AND (EXISTS (SELECT 1 FROM jsonb_array_elements(r.percepciones) e
                   JOIN _mapa_percepcion mp ON mp.viejo = e->>'clave')
          OR EXISTS (SELECT 1 FROM jsonb_array_elements(r.deducciones) e
                      WHERE e->>'clave' = '004'
                        AND e->>'concepto' IN ('Crédito INFONAVIT', 'Seguro de daños INFONAVIT')));

  UPDATE nomina_recibos r
     SET percepciones = (
           SELECT COALESCE(jsonb_agg(
                    CASE WHEN mp.nuevo IS NULL THEN e
                         ELSE jsonb_set(e, '{clave}', to_jsonb(mp.nuevo)) END
                    ORDER BY t.ord), '[]'::jsonb)
             FROM jsonb_array_elements(r.percepciones) WITH ORDINALITY AS t(e, ord)
             LEFT JOIN _mapa_percepcion mp ON mp.viejo = t.e->>'clave'),
         deducciones = (
           SELECT COALESCE(jsonb_agg(
                    CASE WHEN t.e->>'clave' = '004'
                              AND t.e->>'concepto' IN ('Crédito INFONAVIT', 'Seguro de daños INFONAVIT')
                         THEN jsonb_set(t.e, '{clave}', to_jsonb('009'::text))
                         ELSE t.e END
                    ORDER BY t.ord), '[]'::jsonb)
             FROM jsonb_array_elements(r.deducciones) WITH ORDINALITY AS t(e, ord))
   WHERE r.id IN (SELECT id FROM _recibos_a_traducir)
     AND jsonb_typeof(r.percepciones) = 'array' AND jsonb_typeof(r.deducciones) = 'array';
  GET DIAGNOSTICS n_recibos = ROW_COUNT;

  /* El XML: el motor escribe cada nodo como
   *   TipoPercepcion="015" Clave="P015"   y   TipoDeduccion="004" Clave="D004" Concepto="Crédito INFONAVIT"
   * Se marca lo ya traducido con «§» para que ninguna sustitución vuelva a
   * tocar el resultado de otra, y al final se quita la marca. */
  FOR m IN SELECT viejo, nuevo FROM _mapa_percepcion LOOP
    UPDATE nomina_recibos
       SET xml_pretimbre = replace(xml_pretimbre,
             'TipoPercepcion="' || m.viejo || '" Clave="P' || m.viejo || '"',
             'TipoPercepcion="§' || m.nuevo || '" Clave="P§' || m.nuevo || '"')
     WHERE id IN (SELECT id FROM _recibos_a_traducir) AND xml_pretimbre IS NOT NULL;
  END LOOP;
  UPDATE nomina_recibos
     SET xml_pretimbre = replace(replace(xml_pretimbre,
           'TipoDeduccion="004" Clave="D004" Concepto="Crédito INFONAVIT"',
           'TipoDeduccion="009" Clave="D009" Concepto="Crédito INFONAVIT"'),
           'TipoDeduccion="004" Clave="D004" Concepto="Seguro de daños INFONAVIT"',
           'TipoDeduccion="009" Clave="D009" Concepto="Seguro de daños INFONAVIT"')
   WHERE id IN (SELECT id FROM _recibos_a_traducir) AND xml_pretimbre IS NOT NULL;
  UPDATE nomina_recibos
     SET xml_pretimbre = replace(xml_pretimbre, '§', '')
   WHERE id IN (SELECT id FROM _recibos_a_traducir) AND xml_pretimbre LIKE '%§%';

  INSERT INTO nomina_remapeos (nombre, nota) VALUES (
    'claves_sat_2026_12',
    format('captura=%s cuentas=%s sbc=%s isn=%s recibos_pendientes=%s',
           n_captura, n_cuentas, n_sbc, n_isn, n_recibos));
  DROP TABLE _mapa_percepcion;
  DROP TABLE _recibos_a_traducir;
  RAISE NOTICE 'Claves de nómina traducidas: captura=%, cuentas=%, sbc=%, isn=%, recibos=%',
    n_captura, n_cuentas, n_sbc, n_isn, n_recibos;
END $$;
