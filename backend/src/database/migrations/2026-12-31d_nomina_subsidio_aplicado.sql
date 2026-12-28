-- Nómina: cuánto subsidio al empleo se aplicó en cada recibo, SIN pagarlo.
--
-- El decreto vigente (DOF 01/05/2024, artículo segundo, segundo párrafo) resta el
-- subsidio del ISR y no deja entregar lo que sobre. NEXO lo restaba del ISR y
-- además lo sumaba al neto (ERRORES #214); para eso lo guardaba en
-- total_otros_pagos.
--
-- Desde ahora total_otros_pagos queda en 0 y lo aplicado se guarda aquí. Es un dato:
-- no entra al neto ni a la póliza. Lo usa el reporte de ISR.
--
-- NULL = recibo cerrado antes de este arreglo, o importado de otro sistema. NO se
-- tocan: su subsidio sigue en total_otros_pagos y su neto es el que se cerró. Cuáles
-- son y por cuánto lo dice `node scripts/subsidio-de-mas.js`, que sólo lee.
--
-- REVERSIÓN: ALTER TABLE nomina_recibos DROP COLUMN subsidio_aplicado;

ALTER TABLE nomina_recibos ADD COLUMN IF NOT EXISTS subsidio_aplicado NUMERIC(12,2);

COMMENT ON COLUMN nomina_recibos.subsidio_aplicado IS
  'Subsidio al empleo que bajó el ISR retenido. Informativo: no se paga. NULL = recibo anterior al 28/12/2026 o importado.';
