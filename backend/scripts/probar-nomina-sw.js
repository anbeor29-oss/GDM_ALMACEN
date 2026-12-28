/**
 * Manda UNA nómina inventada al ambiente de PRUEBAS de SW y dice qué contestó.
 *
 *   node scripts/probar-nomina-sw.js        en el Web Shell de Render, ya desplegado
 *
 * NO TIMBRA DE VERDAD: va siempre a services.test.sw.com.mx, sin importar el ambiente de las
 * empresas, con el emisor y el trabajador de prueba que publica el SAT. No lee ni escribe la
 * base de datos. Usa el token de pruebas (SW_SAPIEN_TOKEN) y gasta un timbre de prueba.
 *
 * Contesta lo que ningún simulador puede: si SW acepta la ruta y el XML que arma NEXO, y si
 * al mandarlo dos veces regresa el mismo folio en vez de hacer otro CFDI.
 */
const { SWSapienProvider } = require('../dist/modules/pac/providers/sw-sapien.provider');
const { construirXmlPretimbre } = require('../dist/modules/nomina/cierre.service');

const PRUEBAS = { provider: 'SW_SAPIEN', username: '', password: '', is_test_mode: true, env: 'sandbox' };

/** El día de hace `atras` días en México, como AAAA-MM-DD. */
const dia = (atras) =>
  new Date(Date.now() - atras * 86400000).toLocaleDateString('sv-SE', { timeZone: 'America/Mexico_City' });

function nominaInventada() {
  const percepciones = [{ clave: '001', concepto: 'Sueldo', gravado: 6000, exento: 0, importe: 6000 }];
  const deducciones = [
    { clave: '001', concepto: 'IMSS', importe: 157.4 },
    { clave: '002', concepto: 'ISR', importe: 450.25 },
  ];
  return construirXmlPretimbre({
    empresa: { rfc: 'EKU9003173C9', business_name: 'ESCUELA KEMPER URGATE', fiscal_regime: '601', postal_code: '42501',
      registro_patronal: 'B5510768108' },
    periodo: { tipo: 'QUINCENAL', fecha_inicio: dia(14), fecha_fin: dia(0), fecha_pago: dia(0) },
    recibo: { num_empleado: '1', nombre: 'XOCHILT CASAS CHAVEZ', rfc: 'CACX7605101P8', curp: 'CACX760510MGTSHC04',
      nss: '00000000000', dias: 15, percepciones, deducciones },
    empleado: { codigo_postal: '36257', regimen_fiscal: '605', tipo_contrato: '01', tipo_regimen: '02', tipo_jornada: '01',
      fecha_ingreso: '2024-01-15', entidad_federativa: 'HID', puesto: 'Analista', riesgo_puesto: '1',
      salario_diario: 400, salario_diario_integrado: 419.72 },
    tipoNomina: 'O',
  });
}

/** Qué quiere decir el rechazo, para saber si falló la ruta o el recibo. */
function significado(motivo) {
  if (/no contestó/i.test(motivo)) return 'No hubo respuesta: vuelve a correrlo.';
  if (/token/i.test(motivo)) return 'Es el token de pruebas (SW_SAPIEN_TOKEN), no la ruta.';
  if (/certificado para el rfc/i.test(motivo)) {
    return 'La ruta está bien: a la cuenta de pruebas de SW le falta el certificado de prueba de EKU9003173C9.';
  }
  if (/HTTP \d+ en/.test(motivo)) return 'Contestó algo que no es de SW: la ruta no llegó a donde debía.';
  return 'La ruta está bien: SW recibió el recibo y lo revisó. Lo que hay que corregir es lo que dice arriba.';
}

async function main() {
  const sw = new SWSapienProvider();
  const xml = nominaInventada();
  console.log('Mandando una nómina inventada al ambiente de PRUEBAS de SW...\n');

  const primera = await sw.stampUnsealed(xml, PRUEBAS);
  if (!primera.success) {
    const motivo = primera.errors.join(' ');
    console.log(`NO la timbró. Contestó:\n  ${motivo}\n\n${significado(motivo)}`);
    process.exitCode = 1;
    return;
  }
  console.log(`BIEN: SW la selló y la timbró, sin validez fiscal. Folio ${primera.uuid}`);

  const segunda = await sw.stampUnsealed(xml, PRUEBAS);
  if (segunda.success && segunda.already_stamped && segunda.uuid === primera.uuid) {
    console.log('BIEN: mandada otra vez, regresó el mismo folio. No hizo otro CFDI.');
    return;
  }
  console.log(`OJO: mandada otra vez, no regresó el mismo folio. Contestó: ${segunda.uuid || segunda.errors.join(' ')}`);
  process.exitCode = 1;
}

main().catch((e) => { console.error('ERROR:', e.message); process.exitCode = 1; });
