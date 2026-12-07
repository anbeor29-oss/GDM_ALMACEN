-- ════════════════════════════════════════════════════════════════════════════
-- EL PERIODO DEL ESTADO DE CUENTA MANDA, NO EL MES CALENDARIO
--
-- ── EL PROBLEMA ──
-- Banamex (y no es el único) corta el día 26, no a fin de mes: un estado va del
-- 27 de octubre al 26 de noviembre. Hasta hoy un estado se identificaba por
-- (cuenta, año, mes), así que:
--
--   · Dos estados consecutivos de Banamex caían los dos en «octubre» y el
--     segundo BORRABA al primero (la carga reemplaza el mes).
--   · El enlace comparaba el saldo inicial de este estado contra el saldo final
--     del MES anterior. Con fecha de corte esa cadena está mal por
--     construcción: siempre reclama, aunque todo esté bien.
--
-- ── LO QUE CAMBIA ──
-- El estado guarda su PERIODO REAL. (año, mes) se queda nada más como ETIQUETA
-- —el mes del corte—, para el combo y para ordenar.
--
--   · El enlace sigue los periodos: el estado anterior es el que cerró justo
--     antes de que éste abriera. Para un banco que cierra a fin de mes es
--     exactamente lo mismo de antes; para uno con corte, ahora SÍ cuadra.
--   · El reemplazo deja de ser por mes y pasa a ser por TRASLAPE de periodos,
--     que es la protección de verdad: lo que no puede pasar es cargar dos veces
--     los mismos días y contar el dinero doble.
--
-- Los movimientos NO cambian: siempre guardaron su fecha real (`fecha`), sacada
-- del documento y no del mes elegido. Por eso la conciliación, las pólizas y
-- los reportes ya los veían en su mes correcto.
-- ════════════════════════════════════════════════════════════════════════════

ALTER TABLE bancos_estados_cuenta
  ADD COLUMN IF NOT EXISTS periodo_inicio DATE,
  ADD COLUMN IF NOT EXISTS periodo_fin    DATE;

COMMENT ON COLUMN bancos_estados_cuenta.periodo_inicio IS
  'Primer día que cubre el documento. De la carátula si el PDF la trae; si no, del primer movimiento.';
COMMENT ON COLUMN bancos_estados_cuenta.periodo_fin IS
  'Último día que cubre el documento (la fecha de corte). De la carátula o del último movimiento.';

-- ── Los estados que ya estaban: su periodo sale de sus propios movimientos ──
-- Si no tiene movimientos (una carga que no reconoció nada), se le pone el mes
-- completo, que es lo que el sistema suponía hasta hoy.
UPDATE bancos_estados_cuenta e
   SET periodo_inicio = COALESCE(m.mn, MAKE_DATE(e.anio, e.mes, 1)),
       periodo_fin    = COALESCE(m.mx, (MAKE_DATE(e.anio, e.mes, 1) + INTERVAL '1 month - 1 day')::date)
  FROM (
    SELECT estado_id, MIN(fecha) AS mn, MAX(fecha) AS mx
      FROM bancos_movimientos
     WHERE inferido = false
     GROUP BY estado_id
  ) m
 WHERE m.estado_id = e.id
   AND e.periodo_inicio IS NULL;

UPDATE bancos_estados_cuenta
   SET periodo_inicio = MAKE_DATE(anio, mes, 1),
       periodo_fin    = (MAKE_DATE(anio, mes, 1) + INTERVAL '1 month - 1 day')::date
 WHERE periodo_inicio IS NULL;

-- ── La unicidad pasa del mes al periodo ──
-- Un estado no puede empezar el mismo día que otro de la misma cuenta. El
-- traslape parcial lo ataja el código al cargar (borra lo que se encime), pero
-- esto cierra la puerta a la carga repetida del MISMO documento.
DROP INDEX IF EXISTS bancos_estados_cuenta_mes_uq;

-- El índice único se crea SÓLO si los datos que ya están lo permiten. Una base
-- con dos estados que arrancan el mismo día haría fallar la migración, y una
-- migración que truena al arrancar deja el sistema abajo: eso es peor que un
-- índice de menos. Si no se puede, queda el índice normal de abajo y la
-- protección la sigue dando el borrado por traslape, que corre en la misma
-- transacción que el alta.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM bancos_estados_cuenta
     GROUP BY cuenta_id, periodo_inicio HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS bancos_estados_cuenta_periodo_uq
      ON bancos_estados_cuenta (cuenta_id, periodo_inicio);
  ELSE
    RAISE NOTICE 'bancos_estados_cuenta: hay periodos repetidos; se omite el indice unico';
  END IF;
END $$;

-- El mes sigue sirviendo para ordenar y filtrar, pero ya no manda.
CREATE INDEX IF NOT EXISTS bancos_estados_cuenta_mes_idx
  ON bancos_estados_cuenta (cuenta_id, anio DESC, mes DESC);

CREATE INDEX IF NOT EXISTS bancos_estados_cuenta_periodo_idx
  ON bancos_estados_cuenta (cuenta_id, periodo_fin DESC);
