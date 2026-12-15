-- El RFC en la conciliación bancaria (especificación V1.2, §3.1 y §4.2).
--
-- El estado de cuenta puede traer el RFC de la contraparte; casi ningún banco
-- mexicano lo manda hoy, pero cuando viene es la prueba más fuerte que existe
-- para emparejar, y hasta ahora se tiraba al leer el archivo.
--
-- Nace NULL y se queda NULL mientras el banco no lo dé. Nunca se rellena con el
-- RFC de la empresa ni se infiere: la especificación lo prohíbe expresamente
-- (§3.2, regla especial del RFC) y un RFC inventado haría que la regla de
-- seguridad emparejara cosas distintas creyendo que coinciden.
ALTER TABLE bancos_movimientos ADD COLUMN IF NOT EXISTS rfc_contraparte VARCHAR(13);

COMMENT ON COLUMN bancos_movimientos.rfc_contraparte IS
  'RFC que el banco trae en el archivo, si lo trae. NULL cuando no. Nunca inferido.';
