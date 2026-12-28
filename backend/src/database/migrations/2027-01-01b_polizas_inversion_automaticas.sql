/*
 * Tesorería: pólizas automáticas de inversiones.
 *
 * Al cargar un estado de cuenta, NEXO arma sola la póliza de los RENDIMIENTOS del
 * periodo (cargo al banco por lo que entró, cargo al ISR que retuvo el banco y abono
 * al ingreso por intereses, que es el bruto). También la de los cargos con IVA que
 * el banco factura aparte (Revolut: «Redondeo en Revpoints»).
 *
 * 1. Tres cuentas fijas más, por empresa, en `bancos_config`. Las elige cada empresa:
 *    ningún número de cuenta va escrito en el código.
 *      cuenta_intereses_ganados_id  ingreso por intereses (rendimientos)
 *      cuenta_isr_retenido_id       ISR que retuvo el banco (a favor de la empresa)
 *      cuenta_no_deducibles_id      gasto no deducible: un cargo cuyo CFDI no salió al
 *                                   RFC de la empresa (p. ej. a público en general)
 * 2. `bancos_estados_cuenta.datos_extra`: lo que el estado DECLARA y no es un
 *    movimiento (interés bruto, ISR retenido, tasa, el CFDI de los cargos con IVA).
 *    La póliza se puede volver a intentar después sin pedir otra vez el PDF.
 *
 * Sólo agrega columnas. No toca ningún renglón.
 *
 * REVERSIÓN:
 *   ALTER TABLE bancos_config
 *     DROP COLUMN IF EXISTS cuenta_intereses_ganados_id,
 *     DROP COLUMN IF EXISTS cuenta_isr_retenido_id,
 *     DROP COLUMN IF EXISTS cuenta_no_deducibles_id;
 *   ALTER TABLE bancos_estados_cuenta DROP COLUMN IF EXISTS datos_extra;
 */
ALTER TABLE bancos_config
  ADD COLUMN IF NOT EXISTS cuenta_intereses_ganados_id UUID REFERENCES accounting_accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cuenta_isr_retenido_id      UUID REFERENCES accounting_accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cuenta_no_deducibles_id     UUID REFERENCES accounting_accounts(id) ON DELETE SET NULL;

ALTER TABLE bancos_estados_cuenta
  ADD COLUMN IF NOT EXISTS datos_extra JSONB;

COMMENT ON COLUMN bancos_estados_cuenta.datos_extra IS
  'Lo que el estado declara y no es movimiento: {rendimientos:{bruto,isr,tasa,fuente}, '
  'cargosConIva:{concepto,total,base,iva,cfdi:{uuid,rfcReceptor}}}. Lo usa la póliza automática.';
