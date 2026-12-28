/**
 * Ensayo del camino de la nomina hasta el PAC, contra Postgres de verdad.
 *
 *  Cierra un periodo y timbra con el codigo real. Lo unico de mentira es SW: un servidor
 *  local que contesta lo que dice su documentacion (developers.sw.com.mx, 26/11/2026).
 *  Comprueba lo que jest no ve, porque ahi la base es de mentira:
 *
 *    · el certificado sale de la base, se sube a la boveda y el recibo queda timbrado
 *    · lo que se timbra es lo que se vio antes de timbrar
 *    · si se pierde la respuesta, el recibo sigue pendiente y al reintentar toma EL MISMO folio
 *    · un rechazo no deja el recibo timbrado, y en bloque los demas siguen
 *    · una empresa en PRUEBAS con su RFC real no manda nada
 *
 *  NO TIMBRA NI SALE A INTERNET. Crea una empresa con el RFC de prueba del SAT y la borra.
 *
 *  Correr:  npx ts-node scripts/ensayo/nomina-pac.ts
 */

import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
/* El servicio elige el PAC al cargarse: esto va antes de importarlo. */
process.env.PAC_PROVIDER = 'SW_SAPIEN';
process.env.SW_SAPIEN_TOKEN = 'token-de-ensayo';

import * as http from 'http';
import { createHash, randomUUID } from 'crypto';
import { AddressInfo } from 'net';
import axios from 'axios';
import { parseStringPromise } from 'xml2js';
import { query, closePool } from '../../src/config/database';
import { encryptCsdPassword } from '../../src/utils/csd-crypto';
import { cerrarPeriodo, timbrarRecibo, timbrarVarios, xmlDelRecibo } from '../../src/modules/nomina/cierre.service';

let ok = 0;
const fallos: string[] = [];
function check(nombre: string, cond: boolean, detalle: any = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else {
    const d = typeof detalle === 'string' ? detalle : JSON.stringify(detalle);
    fallos.push(`${nombre}${d ? ` — ${d}` : ''}`); console.log(`  MAL  ${nombre}  ${d}`);
  }
}
async function rechaza(nombre: string, f: () => Promise<any>, patron: RegExp) {
  try { await f(); check(nombre, false, 'no lo rechazo'); }
  catch (e: any) { check(nombre, patron.test(e.message), e.message); }
}

/* ═══════════ SW de mentira ═══════════ */

const sw = {
  boveda: null as any,
  timbrados: new Map<string, any>(),   // sello → timbre
  rutas: [] as string[],
  xmls: [] as string[],
  perderRespuesta: false,
  rechazarA: '',
};

async function emitir(cuerpo: Buffer, tipo: string): Promise<{ codigo: number; r: any }> {
  const mal = (message: string, messageDetail: string | null = null, data: any = null) =>
    ({ codigo: 400, r: { status: 'error', message, messageDetail, data } });
  const limite = /^multipart\/form-data; boundary=(.+)$/.exec(tipo)?.[1];
  const parte = limite && cuerpo.toString('utf8').split(`--${limite}`).find((p) => /name="xml"; filename=/.test(p));
  if (!parte) return mal('Xml CFDI no proporcionado o viene vacio.');
  const xml = parte.slice(parte.indexOf('\r\n\r\n') + 4).trimEnd();
  sw.xmls.push(xml);
  if (!sw.boveda) {
    return mal('No fue posible obtener el Certificado para el Rfc: EKU9003173C9. Es probable que no se haya cargado correctamente y/o este vencido.');
  }
  const doc = await parseStringPromise(xml).catch(() => null);
  const c = doc?.['cfdi:Comprobante'];
  if (!c || !['Sello', 'NoCertificado', 'Certificado'].every((a) => c.$[a] === '')) return mal('301 - La estructura del comprobante es incorrecta.');
  if (sw.rechazarA && xml.includes(`NumEmpleado="${sw.rechazarA}"`)) return mal('NOM99 - Rechazo de ensayo.', '. ValorEsperado: 1.00 ValorReportado: 2.00');

  const sello = createHash('sha256').update(xml).digest('base64');
  const previo = sw.timbrados.get(sello);
  if (previo) return mal('307. El comprobante contiene un timbre previo.', null, previo);
  const uuid = randomUUID();
  const data = {
    uuid, selloCFDI: sello, selloSAT: 'SAT', noCertificadoSAT: '30001000000400002495', noCertificadoCFDI: '30001000000400002434',
    fechaTimbrado: '2026-12-28T13:04:29', cadenaOriginalSAT: `||1.1|${uuid}||`, qrCode: 'iVBORw0K',
    cfdi: xml.replace(' Sello=""', ` Sello="${sello}"`)
      .replace('</cfdi:Complemento>', `  <tfd:TimbreFiscalDigital UUID="${uuid}"/>\n  </cfdi:Complemento>`),
  };
  sw.timbrados.set(sello, data);
  return { codigo: 200, r: { status: 'success', data } };
}

const servidor = http.createServer((req, res) => {
  const trozos: Buffer[] = [];
  req.on('data', (t) => trozos.push(t));
  req.on('end', async () => {
    const cuerpo = Buffer.concat(trozos);
    sw.rutas.push(req.url || '');
    let salida: { codigo: number; r: any } = { codigo: 404, r: { status: 'error', message: `no existe ${req.url}` } };
    if (req.url === '/certificates/save') {
      sw.boveda = JSON.parse(cuerpo.toString('utf8'));
      salida = { codigo: 200, r: { status: 'success', data: 'CSD Guardados Correctamente.' } };
    } else if (req.url === '/cfdi33/issue/v4') {
      salida = await emitir(cuerpo, req.headers['content-type'] || '');
      if (sw.perderRespuesta) { sw.perderRespuesta = false; res.destroy(); return; }
    }
    res.writeHead(salida.codigo, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(salida.r));
  });
});

/** Todo lo que iba a SW va al servidor local; y si algo se escapara, no sale. */
function desviar(puerto: number) {
  const crear = axios.create.bind(axios);
  (axios as any).create = (c: any) => crear({ ...c, baseURL: `http://127.0.0.1:${puerto}` });
  require('https').request = () => { throw new Error('el ensayo no sale a internet'); };
}

/* ═══════════ La empresa de prueba ═══════════ */

const RFC = 'EKU9003173C9', EMPRESA = 'ENSAYO NOMINA PAC';
const CSD = { cer: 'Y2VyLWRlLWVuc2F5bw==', key: 'a2V5LWRlLWVuc2F5bw==', clave: 'clave-de-ensayo' };

async function limpiar() {
  const { rows } = await query<any>(`SELECT id, business_name FROM companies WHERE rfc = $1`, [RFC]);
  for (const c of rows) {
    if (c.business_name !== EMPRESA) throw new Error(`ya hay una empresa con el RFC de prueba (${c.business_name}): el ensayo no la toca`);
    await query(`DELETE FROM nomina_recibos WHERE company_id = $1`, [c.id]);
    await query(`DELETE FROM nomina_periodos WHERE company_id = $1`, [c.id]);
    await query(`DELETE FROM nomina_empleados WHERE company_id = $1`, [c.id]);
    await query(`DELETE FROM companies WHERE id = $1`, [c.id]);
  }
}

async function montar() {
  const empresa = (await query<any>(
    `INSERT INTO companies (rfc, business_name, fiscal_regime, postal_code, registro_patronal,
                            csd_cer_data, csd_key_data, csd_password_encrypted)
     VALUES ($1,$2,'601','42501','B5510768108',$3,$4,$5) RETURNING id`,
    [RFC, EMPRESA, encryptCsdPassword(CSD.cer), encryptCsdPassword(CSD.key), encryptCsdPassword(CSD.clave)])).rows[0].id as string;
  const puesto = (await query<any>(
    `INSERT INTO nomina_puestos (company_id, nombre, riesgo_puesto) VALUES ($1, 'Diseño & señalización', '1') RETURNING id`,
    [empresa])).rows[0].id;
  for (const [i, nombre] of ['UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO'].entries()) {
    await query(
      `INSERT INTO nomina_empleados
         (company_id, num_empleado, nombre, apellido_pat, rfc, curp, nss, codigo_postal, tipo_jornada, puesto, puesto_id,
          fecha_ingreso, periodicidad_pago, entidad_federativa, salario_diario, salario_diario_integrado)
       VALUES ($1,$2,$3,'ENSAYO',$4,$5,$6,'42501','01','Diseño & señalización',$7,'2024-01-15','04','HID',400,419.72)`,
      [empresa, `PAC-${i + 1}`, nombre, `XEXA80010${i + 1}AA1`, `XEXA80010${i + 1}HHGXXX0${i + 1}`, `1234567890${i}`, puesto]);
  }
  const periodo = (await query<any>(
    `INSERT INTO nomina_periodos (company_id, anio, tipo, numero, fecha_inicio, fecha_fin, fecha_pago, dias)
     VALUES ($1,2026,'QUINCENAL',24,'2026-12-16','2026-12-31','2026-12-30',15) RETURNING id`, [empresa])).rows[0].id as string;
  await cerrarPeriodo(empresa, periodo);
  const { rows } = await query<any>(`SELECT id FROM nomina_recibos WHERE periodo_id = $1 ORDER BY num_empleado`, [periodo]);
  return { empresa, recibos: rows.map((r: any) => r.id as string) };
}

async function comprobar({ empresa, recibos }: Awaited<ReturnType<typeof montar>>) {
  const [uno, dos, tres, cuatro, cinco] = recibos;
  const guardado = async (id: string) => (await query<any>(
    `SELECT estatus, uuid, xml_timbrado, timbrado_at FROM nomina_recibos WHERE id = $1`, [id])).rows[0];
  const envios = () => sw.rutas.length;

  console.log('\n1. La boveda de SW no tiene el certificado');
  const visto = (await xmlDelRecibo(empresa, uno)).xml;
  await timbrarRecibo(empresa, uno);
  let g = await guardado(uno);
  check('se manda, falta el certificado, se sube y se vuelve a mandar',
    sw.rutas.join(' ') === '/cfdi33/issue/v4 /certificates/save /cfdi33/issue/v4', sw.rutas);
  check('el certificado que sube es el de la empresa',
    sw.boveda?.b64Cer === CSD.cer && sw.boveda?.b64Key === CSD.key && sw.boveda?.password === CSD.clave);
  check('el recibo queda timbrado con el folio de SW', g.estatus === 'TIMBRADO' && !!g.timbrado_at && [...sw.timbrados.values()][0].uuid === g.uuid, g.estatus);
  check('se guarda el XML sellado', g.xml_timbrado === [...sw.timbrados.values()][0].cfdi && /TimbreFiscalDigital/.test(g.xml_timbrado));
  check('se timbro lo que se vio, con sus acentos, mas el sello vacio',
    sw.xmls[1].replace(' Sello="" NoCertificado="" Certificado=""', '') === visto && visto.includes('Puesto="Diseño &amp; señalización"')
    && visto.includes('Antigüedad='), sw.xmls[1].slice(0, 300));

  console.log('\n2. Se pierde la respuesta');
  sw.perderRespuesta = true;
  await rechaza('avisa que SW no contesto, no que lo rechazo', () => timbrarRecibo(empresa, dos), /DOS.*SW no contestó.*Vuelve a intentarlo/);
  g = await guardado(dos);
  check('el recibo sigue pendiente, aunque SW si lo timbro', g.estatus === 'PENDIENTE' && !g.uuid && sw.timbrados.size === 2, g);
  const perdido = [...sw.timbrados.values()][1].uuid;
  await timbrarRecibo(empresa, dos);
  g = await guardado(dos);
  check('al reintentar toma el mismo folio', g.uuid === perdido && g.estatus === 'TIMBRADO' && /TimbreFiscalDigital/.test(g.xml_timbrado), g.uuid);
  check('y SW no hizo otro CFDI', sw.timbrados.size === 2, sw.timbrados.size);

  console.log('\n3. Varios a la vez, y uno rechazado');
  sw.rechazarA = 'PAC-3';
  const lote = await timbrarVarios(empresa, [tres, cuatro]);
  check('uno pasa y el otro no', lote.timbrados === 1 && lote.fallaron === 1 && (await guardado(cuatro)).estatus === 'TIMBRADO', lote);
  check('del rechazado se dice quien, el codigo y los importes',
    /TRES.*NOM99 - Rechazo de ensayo\. ValorEsperado: 1\.00 ValorReportado: 2\.00/.test(lote.fallidos[0]?.motivo), lote.fallidos);
  g = await guardado(tres);
  check('y sigue pendiente, sin folio', g.estatus === 'PENDIENTE' && !g.uuid && !g.xml_timbrado, g.estatus);
  sw.rechazarA = '';
  await timbrarRecibo(empresa, tres);
  check('corregido, pasa', (await guardado(tres)).estatus === 'TIMBRADO');

  console.log('\n4. Lo que no debe salir de aqui');
  const antes = envios();
  await rechaza('uno ya timbrado no se manda otra vez', () => timbrarRecibo(empresa, uno), /ya está timbrado/);
  await query(`UPDATE nomina_recibos SET xml_pretimbre = replace(xml_pretimbre, $2, 'AAA010101AAA') WHERE id = $1`, [cinco, RFC]);
  sw.boveda = null;
  await rechaza('en PRUEBAS, con el RFC de una empresa real, tampoco', () => timbrarRecibo(empresa, cinco), /PRUEBAS.*EKU9003173C9.*emite con AAA010101AAA/);
  await query(`UPDATE companies SET prueba_inicio = NOW() WHERE id = $1`, [empresa]);
  await rechaza('ni en el modo prueba de 72 horas', () => timbrarRecibo(empresa, cinco), /modo prueba/);
  check('SW no recibio nada, ni el certificado', envios() === antes && sw.boveda === null, sw.rutas.slice(antes));
  check('en todo el ensayo nadie uso la ruta que pide el XML sellado', !sw.rutas.some((r) => r.includes('/stamp')), sw.rutas);
}

async function main() {
  await new Promise<void>((listo) => servidor.listen(0, '127.0.0.1', listo));
  desviar((servidor.address() as AddressInfo).port);
  console.log('\n=== ENSAYO: la nomina hasta el PAC (con un SW de mentira) ===');
  await limpiar();
  try { await comprobar(await montar()); } finally { await limpiar(); }
  console.log(`\n${fallos.length === 0 ? 'TODO BIEN' : 'HAY FALLOS'}: ${ok} de ${ok + fallos.length}`);
  for (const f of fallos) console.log(`  - ${f}`);
}

main()
  .catch((e) => { console.error('ERROR:', e.message); fallos.push(e.message); })
  .finally(async () => {
    servidor.closeAllConnections(); servidor.close();
    await closePool();
    process.exitCode = fallos.length ? 1 : 0;
  });
