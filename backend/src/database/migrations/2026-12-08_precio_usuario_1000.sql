-- ============================================================================
-- Nuevo precio de lista (2026-12-08): $1,000 por usuario facturable.
--
--   Renta del mes = $1,000 × usuarios facturables (el checador sigue gratis)
--   Incluidos     = 1,000 timbres base + 250 por cada usuario adicional
--   Timbre extra  = $1.30 base + $0.20 por cada usuario adicional (sin cambio)
--
-- SE ACABA EL PRECIO DE INTRODUCCION. El calendario decidido el 13/10/2026
-- --$750 para quien contrato en 2026 y brinco a $1,000 el 01/04/2027-- queda sin
-- efecto por decision del 08/12/2026: $1,000 para TODOS desde el siguiente corte
-- (dia 30), nuevos y actuales. El codigo que llevaba ese calendario se quito.
--
-- Los timbres incluidos por usuario adicional BAJAN de 500 a 250: la renta sube
-- y el paquete se ajusta. Lo que ya se facturo no se toca --cada renglon de
-- `facturacion_mensual` guarda el precio con el que se cobro--, asi que esto
-- aplica del periodo en curso en adelante.
--
-- Un despacho con precio propio negociado (despachos_contables.precio_usuario_mxn
-- distinto de NULL) sigue mandando sobre este global: aqui no se tocan.
-- ============================================================================

-- Los DEFAULT de la tabla tambien cambian: una instalacion nueva nace con el
-- precio de hoy, no con el de septiembre.
ALTER TABLE facturacion_config ALTER COLUMN timbres_por_usuario SET DEFAULT 250;

UPDATE facturacion_config
   SET precio_usuario_mxn  = 1000.00,
       timbres_incluidos   = 1000,
       timbre_extra_mxn    = 1.30,
       timbres_por_usuario = 250,
       timbre_extra_por_usuario = 0.20,
       updated_at = NOW()
 WHERE id = 1;

-- Si por lo que sea no existia el renglon de config, nace con el precio nuevo.
INSERT INTO facturacion_config
  (id, precio_usuario_mxn, timbres_incluidos, timbre_extra_mxn,
   timbres_por_usuario, timbre_extra_por_usuario, updated_at)
SELECT 1, 1000.00, 1000, 1.30, 250, 0.20, NOW()
 WHERE NOT EXISTS (SELECT 1 FROM facturacion_config WHERE id = 1);
