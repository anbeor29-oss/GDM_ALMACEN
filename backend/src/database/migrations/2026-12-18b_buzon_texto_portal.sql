-- ============================================================================
-- El texto del comunicado, pegado desde el portal del SAT.
--
-- POR QUE HACE FALTA. El contrato de SatGo tiene UN solo endpoint de
-- comunicados y su `ComunicadoFile` tiene exactamente diez campos:
--
--   id  titulo  fechaComunicado  enlace  fileContent  fileName
--   fechaDescarga  descargaExitosa  errorDescarga  esLeido
--
-- Ninguno lleva el cuerpo. Y el cuerpo EXISTE: el SAT lo publica como HTML
-- dentro de su portal, desplegable con el signo «+» del renglon, con tablas de
-- periodos, importes y diferencias de decenas de miles de pesos. El proveedor
-- no lo expone, asi que NEXO no puede traerlo solo.
--
-- Lo que si puede es GUARDARLO cuando el contribuyente lo pega. Y eso no es un
-- parche: el buzon del SAT no conserva los comunicados para siempre, y cuando
-- los quite, la unica copia que quedara es esta. NEXO guarda veinte anos.
--
-- Idempotente.
-- ============================================================================

-- El CHECK nacio con dos origenes. Falta el tercero, que es el unico que de
-- verdad trae el cuerpo de un comunicado.
ALTER TABLE sat_buzon DROP CONSTRAINT IF EXISTS sat_buzon_texto_origen_check;

ALTER TABLE sat_buzon ADD CONSTRAINT sat_buzon_texto_origen_check
  CHECK (texto_origen IS NULL OR texto_origen IN ('pdf', 'encabezado', 'portal'));

COMMENT ON COLUMN sat_buzon.texto_origen IS
  'De donde salio el texto: «pdf» leido del documento que mando el SAT, «encabezado» armado con lo poco que mando el proveedor, o «portal» pegado por el contribuyente desde el buzon tributario. El «portal» es el unico con el cuerpo completo de un comunicado: SatGo no lo expone.';

-- Quien lo pego y cuando. No es burocracia: este texto NO viene del SAT, lo
-- escribio una persona, y dentro de tres anos hay que poder distinguir lo que
-- certifico el SAT de lo que transcribio alguien.
ALTER TABLE sat_buzon ADD COLUMN IF NOT EXISTS texto_por UUID REFERENCES users(id);

COMMENT ON COLUMN sat_buzon.texto_por IS
  'Usuario que pego el texto, cuando texto_origen = «portal». NULL en el resto: ahi el texto lo puso el sistema leyendo lo que mando el SAT.';
