/**
 * Muestra de la CÉDULA DE RETENCIONES en PDF y Excel, sin tocar la base.
 *
 * No es una prueba de aritmética —de eso se encargan retenciones.test.ts y
 * retenciones-xml.test.ts—: es para MIRAR el papel. Los nombres de los conceptos
 * son largos («IVA retenido 2/3 — 10.6667 %…») y la cédula va apaisada con doce
 * columnas de meses: la única manera de saber si se corta un renglón es verlo.
 *
 * Por eso la muestra trae TODOS los conceptos con cifra, incluidos los que casi
 * nunca aparecen juntos (IEPS, desperdicios, 6 %). Con una sola retención, un
 * formato que no quepa PARECE correcto.
 *
 *   npx ts-node scripts/muestra-retenciones.ts [carpeta-destino]
 */
import './_entorno-postizo';
import * as fs from 'fs';
import * as path from 'path';

/* Se enchufa la base ANTES de cargar el exportador: los servicios llaman
 * `database_1.query(...)` en tiempo de ejecución, así que basta con cambiar la
 * propiedad. Si algún día una consulta no está prevista aquí, truena de frente
 * en vez de devolver cero y aparentar que la cédula está vacía. */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const db = require('../src/config/database');

const factura = (regimen: string, retenciones: string, resumen: string) =>
  `<cfdi:Comprobante Version="4.0" SubTotal="10000.00">
    <cfdi:Emisor Rfc="PRO010101AAA" Nombre="PROVEEDOR" RegimenFiscal="${regimen}"/>
    <cfdi:Conceptos><cfdi:Concepto Importe="10000.00">
      <cfdi:Impuestos><cfdi:Retenciones>${retenciones}</cfdi:Retenciones></cfdi:Impuestos>
    </cfdi:Concepto></cfdi:Conceptos>
    <cfdi:Impuestos><cfdi:Retenciones>${resumen}</cfdi:Retenciones></cfdi:Impuestos>
  </cfdi:Comprobante>`;

const ret = (imp: string, tasa: string, importe: string) =>
  `<cfdi:Retencion Base="10000.00" Impuesto="${imp}" TipoFactor="Tasa" TasaOCuota="${tasa}" Importe="${importe}"/>`;
const res = (imp: string, importe: string) => `<cfdi:Retencion Impuesto="${imp}" Importe="${importe}"/>`;

/** Un proveedor de cada tipo, repartidos por el año. */
const PUE = [
  { mes: 1, rfc_emisor: 'DESP850101AB1', nombre_emisor: 'DESPACHO CONTABLE SC',
    xml: factura('612', ret('001', '0.100000', '1000.00') + ret('002', '0.106667', '1066.67'),
      res('001', '1000.00') + res('002', '1066.67')) },
  { mes: 1, rfc_emisor: 'RESI900202CD2', nombre_emisor: 'ANA LOPEZ (RESICO)',
    xml: factura('626', ret('001', '0.012500', '62.50') + ret('002', '0.106667', '533.33'),
      res('001', '62.50') + res('002', '533.33')) },
  { mes: 2, rfc_emisor: 'ARRE750303EF3', nombre_emisor: 'INMUEBLES DEL NORTE',
    xml: factura('606', ret('001', '0.100000', '2500.00') + ret('002', '0.106667', '2666.67'),
      res('001', '2500.00') + res('002', '2666.67')) },
  { mes: 2, rfc_emisor: 'FLET800404GH4', nombre_emisor: 'TRANSPORTES RAPIDOS SA',
    xml: factura('601', ret('002', '0.040000', '400.00'), res('002', '400.00')) },
  { mes: 3, rfc_emisor: 'PERS820505IJ5', nombre_emisor: 'SERVICIOS DE PERSONAL SA',
    xml: factura('601', ret('002', '0.060000', '600.00'), res('002', '600.00')) },
  { mes: 3, rfc_emisor: 'DESP930606KL6', nombre_emisor: 'RECICLADORA DEL BAJIO',
    xml: factura('601', ret('002', '0.160000', '1600.00'), res('002', '1600.00')) },
  { mes: 3, rfc_emisor: 'IEPS940707MN7', nombre_emisor: 'COMBUSTIBLES DEL CENTRO',
    xml: factura('601', ret('003', '0.265000', '2650.00'), res('003', '2650.00')) },
];

const recibo = (fecha: string, isr: string, subsidio: string, regimen: string) =>
  `<cfdi:Comprobante Version="4.0" TipoDeComprobante="N">
    <nomina12:Nomina Version="1.2" FechaPago="${fecha}">
      <nomina12:Receptor TipoRegimen="${regimen}"/>
      <nomina12:Deducciones><nomina12:Deduccion TipoDeduccion="002" Importe="${isr}"/></nomina12:Deducciones>
      <nomina12:OtrosPagos><nomina12:OtroPago TipoOtroPago="002" Importe="${subsidio}"/></nomina12:OtrosPagos>
    </nomina12:Nomina>
  </cfdi:Comprobante>`;

const NOMINA: any[] = [];
for (let m = 1; m <= 12; m++) {
  const mm = String(m).padStart(2, '0');
  NOMINA.push({ mes_emision: m, anio_emision: 2026, xml: recibo(`2026-${mm}-15`, '18450.00', '1070.00', '02') });
  NOMINA.push({ mes_emision: m, anio_emision: 2026, xml: recibo(`2026-${mm}-15`, '3200.00', '0.00', '09') });
}

db.query = async (sql: string) => {
  if (/FROM companies/.test(sql)) {
    return { rows: [{ business_name: 'GRUPO HCGM SA DE CV', rfc: 'GHC1707275Y0' }] };
  }
  if (/COUNT\(\*\)/.test(sql)) return { rows: [{ n: 3 }] };
  if (/tipo_comprobante='N'/.test(sql)) return { rows: NOMINA };
  if (/tipo_comprobante='P'/.test(sql)) return { rows: [] };
  if (/tipo_comprobante='I'/.test(sql)) return { rows: PUE };
  throw new Error(`La muestra no tiene prevista esta consulta:\n${sql}`);
};

// eslint-disable-next-line @typescript-eslint/no-var-requires
const exporta = require('../src/modules/accounting/reportes-export.service');

async function main() {
  const destino = process.argv[2] || path.join(__dirname, '..', '..', 'muestras');
  fs.mkdirSync(destino, { recursive: true });

  const pdf = await exporta.cedulaPdf('empresa-postiza', 'retenciones', 2026);
  fs.writeFileSync(path.join(destino, pdf.nombre), pdf.buffer);
  const xls = await exporta.cedulaExcel('empresa-postiza', 'retenciones', 2026);
  fs.writeFileSync(path.join(destino, xls.nombre), xls.buffer);

  // Y la cédula en crudo, para cotejar las cifras contra el papel.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { cedulaRetenciones } = require('../src/modules/accounting/retenciones.service');
  const c = await cedulaRetenciones('empresa-postiza', 2026);
  console.log('Enero  — ISR honorarios:', c.filas[0].ISR_HONORARIOS,
    '· RESICO:', c.filas[0].ISR_RESICO, '· IVA 2/3:', c.filas[0].IVA_DOS_TERCIOS);
  console.log('Marzo  — IEPS:', c.filas[2].IEPS_RET, '· IVA 6 %:', c.filas[2].IVA_SERVICIOS_PERSONAL,
    '· IVA 100 %:', c.filas[2].IVA_TOTAL);
  console.log('Nómina — sueldos:', c.filas[0].NOM_SUELDOS, '· asimilados:', c.filas[0].NOM_ASIMILADOS,
    '· subsidio:', c.filas[0].NOM_SUBSIDIO, '· a enterar:', c.filas[0].nominaAEnterar);
  console.log('TOTAL del año:', c.filas.reduce((a: number, f: any) => a + f.total, 0).toFixed(2));
  console.log('\nAvisos:'); for (const a of c.avisos) console.log('  ·', a);
  console.log(`\nArchivos en ${destino}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
