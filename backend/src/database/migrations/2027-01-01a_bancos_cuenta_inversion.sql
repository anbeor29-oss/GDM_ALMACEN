/*
 * Tesorería: cuentas de tipo INVERSIÓN.
 *
 * Hay bancos que en el mismo estado de cuenta traen la chequera y una inversión
 * que paga interés todos los días (Revolut: «Cuenta en pesos mexicanos» y
 * «Rendimientos Diarios»). Cada producto tiene su saldo, y mezclarlos descuadra los
 * dos: el traspaso a la inversión sale de una y entra en la otra.
 *
 * Con este tipo, la inversión se da de alta como su propia cuenta de Tesorería y al
 * subirle el mismo PDF se cargan los movimientos de la inversión (rendimientos
 * diarios y aportaciones) en vez de los de la cuenta. Para lo demás se comporta
 * como una cuenta de cheques: es un activo.
 *
 * Sólo amplía la lista de tipos permitidos. No toca ningún renglón.
 *
 * REVERSIÓN (sólo si no hay cuentas de inversión dadas de alta):
 *   ALTER TABLE bancos_cuentas DROP CONSTRAINT IF EXISTS bancos_cuentas_tipo_ck;
 *   ALTER TABLE bancos_cuentas ADD CONSTRAINT bancos_cuentas_tipo_ck
 *     CHECK (tipo IN ('CHEQUES', 'TARJETA_CREDITO'));
 */
ALTER TABLE bancos_cuentas DROP CONSTRAINT IF EXISTS bancos_cuentas_tipo_ck;
ALTER TABLE bancos_cuentas
  ADD CONSTRAINT bancos_cuentas_tipo_ck
  CHECK (tipo IN ('CHEQUES', 'TARJETA_CREDITO', 'INVERSION'));
