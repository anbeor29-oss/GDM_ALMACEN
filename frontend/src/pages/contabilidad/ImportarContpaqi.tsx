/**
 * Importar respaldo — pasa la contabilidad de un respaldo a la empresa activa.
 *
 * Un respaldo `.bak` es binario de SQL Server y sólo se puede abrir en la PC (no
 * en el servidor). Por eso una HERRAMIENTA local lo lee y deja un PAQUETE `.zip`;
 * ese `.zip` se sube AQUÍ, se elige qué años cargar, y todo entra sin salir de
 * NEXO. La pantalla descomprime el `.zip` en el navegador. No duplica: repetirlo
 * es seguro. (Mismo flujo que el importador de nómina.)
 */
import { confirmar } from '@/utils/avisos';
import { useState, useEffect } from 'react';
import { Database, Download, Upload, PlayCircle, CheckCircle2, FileArchive, ShieldAlert, RefreshCw, Layers } from 'lucide-react';
import api from '@/services/api';
import { formatCuenta, useMascara } from '@/utils/cuenta';
import { BarraProgreso } from '@/components/BarraProgreso';
import { ModalProponerAgrupador } from './CatalogoCuentas';
import { extraerCfdisDeZip } from '@/utils/recuperarCfdi';
import { fechaMx } from '@/utils/fecha';

const ARCHIVOS = ['empresa', 'cuentas', 'polizas', 'movimientos', 'poliza_cfdi', 'cfdi', 'saldos'] as const;
type Archivo = typeof ARCHIVOS[number];
const mx = (n: any) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n) || 0);

export function ImportarContpaqiPage() {
  const [datos, setDatos] = useState<Partial<Record<Archivo, any[]>>>({});
  // El .zip de la herramienta se descomprime en el SERVIDOR (los respaldos grandes
  // reventaban el navegador). Se guarda el File para reusarlo al importar.
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [empresa, setEmpresa] = useState<{ rfc?: string; nombre?: string } | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [ejerSel, setEjerSel] = useState<Set<number>>(new Set());
  const [forzar, setForzar] = useState(false);
  const [soloCatalogo, setSoloCatalogo] = useState(false);
  // Formato del código de cuenta. Precarga el de la empresa si ya lo fijó; si no,
  // arranca en '#-##-##-###' (1-10-25-050). Define los niveles del catálogo.
  const [mascara, setMascara] = useState('#-##-##-###');
  useEffect(() => { api.getMascaraCuenta().then((m: string) => { if (m) setMascara(m); }).catch(() => {}); }, []);
  // Estado de la e.firma: es REQUISITO para importar (el respaldo pide al SAT todos
  // sus XML). Se consulta al abrir para avisar antes de que el usuario haga el trabajo.
  const [efirma, setEfirma] = useState<{ cargada: boolean; vencida: boolean; vto?: string } | null>(null);
  useEffect(() => {
    api.getSatCredencial()
      .then((r: any) => {
        const c = r?.data?.credencial;
        setEfirma({ cargada: !!c, vencida: !!c?.vencida, vto: c?.vigencia_hasta });
      })
      .catch(() => setEfirma(null));
  }, []);
  const efirmaOk = !!efirma && efirma.cargada && !efirma.vencida;
  const [busy, setBusy] = useState(false);
  const [bajando, setBajando] = useState(false);
  const [rep, setRep] = useState<any>(null);
  const [error, setError] = useState('');
  const [rfcMismatch, setRfcMismatch] = useState(false);

  const descargarHerramienta = async () => {
    setBajando(true); setError('');
    try { await api.descargarHerramientaRespaldo(); }
    catch (e: any) { setError(e?.response?.data?.message || e?.message || 'No se pudo descargar la herramienta.'); }
    finally { setBajando(false); }
  };

  const parseJson = (txt: string): any[] => {
    try { const j = JSON.parse(txt.replace(/^﻿/, '')); return Array.isArray(j) ? j : [j]; } catch { return []; }
  };

  const recibir = async (lista: FileList | null) => {
    if (!lista || !lista.length) return;
    setError(''); setRep(null); setRfcMismatch(false); setForzar(false);
    const arr = Array.from(lista);
    const zip = arr.find((f) => /\.zip$/i.test(f.name));

    // .zip de la herramienta → se descomprime y resume en el SERVIDOR. Antes se hacía
    // en el navegador y los respaldos grandes (cfdi.json/movimientos.json de varios
    // años) reventaban el JSON.parse → el botón "no hacía nada".
    if (zip) {
      setZipFile(zip); setDatos({}); setEmpresa(null); setPreview(null);
      try {
        const r: any = await api.previewRespaldoZip(zip);
        const d = r.data || {};
        setEmpresa(d.empresa || null);
        if (d.cuentas && d.polizas && d.movimientos) {
          setPreview({
            cuentas: d.cuentas, polizas: d.polizas, movimientos: d.movimientos,
            cfdi: d.cfdi, ligas: d.ligas, cargos: d.cargos, abonos: d.abonos, ejercicios: d.ejercicios || [],
          });
          setEjerSel(new Set(d.ejercicios || []));
        } else {
          setError('El .zip no trae cuentas/pólizas/movimientos. ¿Lo generó la herramienta a partir del .bak de CPQ?');
        }
      } catch (e: any) {
        setZipFile(null);
        setError(e?.response?.data?.message || 'No se pudo leer el paquete .zip.');
      }
      return;
    }

    // Archivos .json sueltos (chicos) → se parsean en el navegador, como siempre.
    setZipFile(null);
    const next: Partial<Record<Archivo, any[]>> = { ...datos };
    try {
      for (const f of arr) {
        if (/\.json$/i.test(f.name)) {
          const base = f.name.replace(/\.json$/i, '').toLowerCase();
          const match = ARCHIVOS.find((a) => a === base);
          if (match) next[match] = parseJson(await f.text());
        }
      }
    } catch { setError('No se pudieron leer los archivos .json.'); return; }

    setDatos(next);
    setEmpresa(next.empresa?.[0] || null);
    const cuentas = next.cuentas || []; const pol = next.polizas || []; const mov = next.movimientos || [];
    if (cuentas.length && pol.length && mov.length) {
      const car = mov.filter((m: any) => m.tm === 0).reduce((a: number, m: any) => a + Number(m.importe || 0), 0);
      const ab = mov.filter((m: any) => m.tm === 1).reduce((a: number, m: any) => a + Number(m.importe || 0), 0);
      const ejs = ([...new Set(pol.map((p: any) => Number(p.ejercicio)))].filter(Boolean) as number[]).sort((a, b) => a - b);
      setPreview({
        cuentas: cuentas.length, polizas: pol.length, movimientos: mov.length,
        cfdi: (next.cfdi || []).length, ligas: (next.poliza_cfdi || []).length,
        cargos: Math.round(car * 100) / 100, abonos: Math.round(ab * 100) / 100, ejercicios: ejs,
      });
      setEjerSel(new Set(ejs));
    } else { setPreview(null); }
  };

  const importar = async () => {
    setBusy(true); setError(''); setRep(null); setRfcMismatch(false);
    try {
      const fd = new FormData();
      if (zipFile) {
        fd.append('paquete', zipFile);   // el servidor lo descomprime y parsea
      } else {
        ARCHIVOS.forEach((a) => {
          if (datos[a]) fd.append(a, new Blob([JSON.stringify(datos[a])], { type: 'application/json' }), `${a}.json`);
        });
      }
      if (forzar) fd.append('forzar', 'true');
      if (soloCatalogo) fd.append('soloCatalogo', 'true');
      if (mascara.trim().includes('#')) fd.append('mascara', mascara.trim());
      if (preview?.ejercicios?.length && ejerSel.size && ejerSel.size < preview.ejercicios.length) {
        fd.append('ejercicios', [...ejerSel].join(','));
      }
      const r: any = zipFile ? await api.importarRespaldoZip(fd) : await api.importarRespaldo(fd);
      setRep(r.data);
    } catch (e: any) {
      const msg = e?.response?.data?.message || e?.message || 'No se pudo importar.';
      setError(msg);
      if (/RFC del respaldo/i.test(msg)) setRfcMismatch(true);
    } finally { setBusy(false); }
  };

  const cuadra = preview && Math.abs(preview.cargos - preview.abonos) < 0.01;

  return (
    <div className="p-6 space-y-4 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <Database size={22} className="text-emerald-700" /> Importar respaldo
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          Pasa la contabilidad de un respaldo a la empresa que tengas abierta. No duplica: repetirlo es seguro.
        </p>
      </div>

      {/* Recuperar los XML/CFDI del respaldo a la bóveda (aparecen en el calendario). */}
      <RecuperarXmlRespaldo />

      {/* Migración desde Contalink (CTLK): catálogo + pólizas en Excel. */}
      <ImportarContalink />

      {/* La «Reconstrucción integral» ya NO vive suelta aquí: ahora aparece DENTRO de la
          pantalla verde de resultados (tanto del respaldo como de Contalink), justo
          donde el usuario acaba de importar. Se oculta la tarjeta independiente. */}

      {/* Pasos + descargar herramienta */}
      <div className="bg-white rounded-lg shadow border p-5 space-y-4">
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center gap-3">
          <button onClick={descargarHerramienta} disabled={bajando}
            className="flex items-center gap-2 bg-emerald-700 text-white px-4 py-2.5 rounded-lg hover:bg-emerald-800 disabled:opacity-50 text-sm font-semibold shrink-0">
            <Download size={18} /> {bajando ? 'Preparando…' : 'Descargar la herramienta'}
          </button>
          <p className="text-xs text-emerald-900">
            Se baja <b>una vez</b> por computadora. <b>Descomprímela</b> y da doble clic en
            <b> «Importar respaldo»</b>: trae tu <b>dirección</b> y <b>correo</b> ya puestos; elige el
            <b> .bak</b> de CPQ, <b>confirma con tu contraseña de NEXO</b> y genera el <b>paquete .zip</b>.
          </p>
        </div>
        <ol className="space-y-2 text-sm text-gray-700">
          <li className="flex gap-3"><span className="shrink-0 w-6 h-6 rounded-full bg-emerald-100 text-emerald-800 font-bold grid place-items-center">1</span>
            <span>Con la herramienta, lee el <b>respaldo</b> (<span className="font-mono">.bak</span>) → deja un <b>paquete</b> <span className="font-mono">.zip</span>.</span></li>
          <li className="flex gap-3"><span className="shrink-0 w-6 h-6 rounded-full bg-emerald-100 text-emerald-800 font-bold grid place-items-center">2</span>
            <span>Sube el <b>.zip</b> aquí abajo y elige qué <b>años</b> cargar.</span></li>
          <li className="flex gap-3"><span className="shrink-0 w-6 h-6 rounded-full bg-emerald-100 text-emerald-800 font-bold grid place-items-center">3</span>
            <span>Da <b>«Importar»</b> — verás el resumen de cuentas, pólizas y CFDI.</span></li>
        </ol>
      </div>

      {error && <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-lg px-4 py-3 text-sm">{error}</div>}

      {/* La e.firma es requisito: el respaldo va a solicitar al SAT todos sus XML.
          Se avisa aquí, antes de que el usuario prepare el paquete y elija años. */}
      {efirma && !efirmaOk && (
        <div className="bg-amber-50 border border-amber-300 text-amber-900 rounded-lg px-4 py-3 text-sm space-y-1">
          <p className="font-semibold flex items-center gap-1.5"><ShieldAlert size={15} /> Falta la e.firma para importar</p>
          {efirma.cargada && efirma.vencida ? (
            <p>Tu e.firma venció{efirma.vto ? ` el ${fechaMx(efirma.vto)}` : ''} y ya no autentica ante el SAT. Renuévala en <b>XML del SAT → Descargar del SAT</b> antes de importar.</p>
          ) : (
            <p>Al importar, el respaldo solicita al SAT <b>todos sus XML</b>, así que la e.firma es requisito. Cárgala en <b>XML del SAT → Descargar del SAT</b> y regresa aquí.</p>
          )}
          <p className="text-xs text-amber-700">Puedes importar <b>sólo el catálogo</b> sin e.firma (no baja XML); las pólizas sí la necesitan.</p>
        </div>
      )}
      {rep && <Reporte rep={rep} />}

      {/* Subir el paquete .zip */}
      <div className="bg-white rounded-lg shadow border p-4 space-y-3">
        {empresa?.rfc && (
          <p className="text-sm text-gray-700">Respaldo de <b>{empresa.nombre || '—'}</b> · RFC <b className="font-mono">{empresa.rfc}</b>. Debe coincidir con la empresa abierta.</p>
        )}
        <label className="flex items-center gap-2 bg-emerald-700 text-white px-4 py-2 rounded-lg hover:bg-emerald-800 text-sm cursor-pointer w-fit">
          <Upload size={16} />
          <input type="file" accept=".zip,.json" multiple className="hidden"
            onChange={(e) => { recibir(e.target.files); e.currentTarget.value = ''; }} />
          Seleccionar el paquete (.zip)
        </label>

        {preview && (
          <div className="border border-sky-200 bg-sky-50 rounded-lg p-3 text-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-sky-700 mb-1 flex items-center gap-1"><FileArchive size={13} /> Previo · lo que se va a importar</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1 text-gray-700">
              <span>Ejercicios: <b>{(preview.ejercicios || []).join(', ') || '—'}</b></span>
              <span>Cuentas: <b>{preview.cuentas}</b></span>
              <span>Pólizas: <b>{preview.polizas}</b></span>
              <span>Movimientos: <b>{preview.movimientos}</b></span>
              <span>CFDI: <b>{preview.cfdi}</b></span>
              <span>Ligas póliza-UUID: <b>{preview.ligas}</b></span>
            </div>
            <p className={`text-xs mt-1 ${cuadra ? 'text-emerald-700' : 'text-rose-700'}`}>
              Cargos {mx(preview.cargos)} {cuadra ? '=' : '≠'} Abonos {mx(preview.abonos)}
              {cuadra ? ' · cuadra' : ` · dif ${mx(preview.cargos - preview.abonos)}`}
            </p>
          </div>
        )}

        {preview?.ejercicios?.length > 1 && (
          <div className="border rounded-lg p-3">
            <p className="text-xs font-semibold text-gray-600 mb-2">¿Qué años importar? (elige uno, varios o todos)</p>
            <div className="flex flex-wrap gap-2">
              {preview.ejercicios.map((a: number) => {
                const on = ejerSel.has(a);
                return (
                  <button key={a} type="button"
                    onClick={() => setEjerSel((s) => { const n = new Set(s); if (n.has(a)) n.delete(a); else n.add(a); return n; })}
                    className={`px-3 py-1 rounded-full text-sm border ${on ? 'bg-emerald-700 text-white border-emerald-700' : 'text-gray-600 border-gray-300 hover:bg-gray-50'}`}>
                    {on ? '✓ ' : ''}{a}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {rfcMismatch && (
          <label className="flex items-center gap-2 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">
            <input type="checkbox" checked={forzar} onChange={(e) => setForzar(e.target.checked)} />
            El RFC no coincide — <b>importar de todos modos</b>.
          </label>
        )}

        {/* Formato del código: define los NIVELES del catálogo (cada '#' es un
            dígito). Con él, los terceros cuelgan de su control al mismo nivel en
            vez de unos de otros. Se guarda en la empresa al importar. */}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="text-gray-600">Formato del código</label>
          <input value={mascara} onChange={(e) => setMascara(e.target.value)}
            placeholder="#-##-##-###" spellCheck={false}
            className="border rounded px-2 py-1 font-mono w-40" />
          <span className="text-xs text-gray-500">
            ej. <b className="font-mono">11025050</b> → <b className="font-mono">{formatCuenta('11025050', mascara)}</b>
            &nbsp;· cada <b>#</b> es un dígito
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button onClick={importar}
            disabled={busy || !preview || (preview?.ejercicios?.length > 1 && ejerSel.size === 0) || (!efirmaOk && !soloCatalogo)}
            title={!efirmaOk && !soloCatalogo ? 'Carga la e.firma en «XML del SAT → Descargar del SAT» para importar (o marca «Sólo el catálogo»)' : undefined}
            className="btn-import-solid px-4 py-2">
            <PlayCircle size={16} /> {busy ? 'Importando…' : soloCatalogo ? 'Importar SÓLO el catálogo' : 'Importar a la empresa activa'}
          </button>
          <label className="flex items-center gap-1.5 text-sm text-gray-600"
            title="Trae sólo el catálogo de cuentas para revisarlo/corregirlo; luego re-importas SIN esto para las pólizas">
            <input type="checkbox" checked={soloCatalogo} onChange={(e) => setSoloCatalogo(e.target.checked)} />
            Sólo el catálogo (revisarlo antes de las pólizas)
          </label>
          {!preview && <span className="text-xs text-amber-700">Sube el paquete .zip que dejó la herramienta.</span>}
        </div>
      </div>
    </div>
  );
}

function Reporte({ rep }: { rep: any }) {
  return (
    <div className="bg-white rounded-lg shadow border p-4 space-y-3">
      <h2 className="font-semibold text-gray-800 flex items-center gap-2"><CheckCircle2 size={18} className="text-emerald-600" /> Resumen de la importación</h2>
      <div className="grid sm:grid-cols-2 gap-3 text-sm">
        <Tarjeta titulo="Ejercicios" valor={(rep.ejerciciosActivados || []).join(', ') || '—'} />
        <Tarjeta titulo="Cuentas" valor={`${rep.cuentas?.creadas ?? 0} nuevas${rep.cuentas?.agrupadorRellenado ? ` · ${rep.cuentas.agrupadorRellenado} con agrupador SAT rellenado` : ''}${rep.cuentas?.sinAgrupador ? ` · ${rep.cuentas.sinAgrupador} aún sin agrupador` : ''}`} />
        <Tarjeta titulo="Pólizas" valor={`${rep.polizas?.creadas ?? 0} creadas · ${rep.polizas?.yaExistian ?? 0} ya estaban · ${rep.polizas?.omitidas ?? 0} omitidas`} />
        <Tarjeta titulo="Comprobantes (CFDI)" valor={`${rep.cfdi?.creados ?? 0} nuevos`} />
        <Tarjeta titulo="Balanza" valor={`${rep.balanzaPeriodos ?? 0} periodo(s) actualizados`} />
        <Tarjeta titulo="XML del SAT" valor={rep.satDescarga > 0 ? `${rep.satDescarga} descarga(s) iniciada(s) desde el SAT` : 'no iniciada (revisa e.firma en los avisos)'} />
      </div>
      {rep.polizas?.conTemporal?.length > 0 && (
        <details className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2" open>
          <summary className="cursor-pointer font-semibold">⚠ {rep.polizas.conTemporal.length} póliza(s) quedaron con una cuenta temporal — hay que reasignarles la cuenta</summary>
          <p className="mt-1">Entraron completas (no se perdió nada), pero una parte quedó en la cuenta «MIG-TEMPORAL». Búscalas en <b>Pólizas</b> y cámbiales la cuenta correcta.</p>
          <ul className="mt-1 list-disc pl-5 space-y-0.5">
            {rep.polizas.conTemporal.slice(0, 40).map((m: any, i: number) => <li key={i}><b>{m.folio}</b>: {m.motivo}</li>)}
          </ul>
        </details>
      )}
      {rep.polizas?.motivos?.length > 0 && (
        <details className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
          <summary className="cursor-pointer">{rep.polizas.motivos.length} póliza(s) omitida(s) — ver por qué</summary>
          <ul className="mt-1 list-disc pl-5 space-y-0.5">
            {rep.polizas.motivos.map((m: any, i: number) => <li key={i}><span className="font-mono">{String(m.guid).slice(0, 8)}</span>: {m.motivo}</li>)}
          </ul>
        </details>
      )}
      <p className="text-xs text-gray-500">
        Siguiente: en <b>Balanza de comprobación</b>, dale «Actualizar desde pólizas» y compara los saldos contra el origen.
      </p>
      {/* #4 — la reconstrucción del respaldo vive AQUÍ, en la pantalla verde, justo
          después de importar (ya no en una tarjeta suelta). */}
      <ReconstruirIntegral compacto />
    </div>
  );
}

function Tarjeta({ titulo, valor }: { titulo: string; valor: string }) {
  return (
    <div className="border rounded-lg px-3 py-2">
      <p className="text-[11px] uppercase tracking-wide text-gray-400">{titulo}</p>
      <p className="text-sm text-gray-800 mt-0.5">{valor}</p>
    </div>
  );
}

/* ── Recuperar XML del respaldo a la bóveda (aparecen en el calendario de XML) ──
 * Se EXPORTA para reusarla también en Nómina (clientes solo-nómina). */
export function RecuperarXmlRespaldo() {
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState('');
  const [rep, setRep] = useState<any>(null);
  const [err, setErr] = useState('');
  const [corridas, setCorridas] = useState<any[]>([]);
  const cargarCorridas = () => api.getRecuperacionCorridas().then((r: any) => setCorridas(r?.data || [])).catch(() => {});
  useEffect(() => { cargarCorridas(); }, []);

  /* El navegador descomprime el respaldo, recorta los CFDI y los sube en lotes chicos:
   * no se sube el .zip entero ni se procesa el .bak en el servidor (evita el error de red). */
  const subir = async (file: File) => {
    setBusy(true); setErr(''); setRep(null); setProg('Leyendo el respaldo…');
    try {
      const buf = await file.arrayBuffer();
      setProg('Extrayendo CFDI del respaldo…');
      const { xmls, archivos, sinTimbre } = extraerCfdisDeZip(buf);
      if (!xmls.length) { setErr('No se encontraron CFDI con timbre en el respaldo.'); return; }

      const tot: any = {
        archivosEnZip: archivos, bytes: file.size, xmlEncontrados: 0, cfdiValidos: 0, nuevos: 0,
        duplicados: 0, emitidos: 0, recibidos: 0, nomina: 0, contabElectronica: 0, noCfdi: sinTimbre, errores: 0, porTipo: {},
      };
      const LOTE = 200;
      for (let i = 0; i < xmls.length; i += LOTE) {
        setProg(`Subiendo a la bóveda… ${Math.min(i + LOTE, xmls.length)} / ${xmls.length}`);
        const r: any = await api.recuperarXmlLote(file.name, xmls.slice(i, i + LOTE));
        const c = r?.data || {};
        for (const k of ['xmlEncontrados', 'cfdiValidos', 'nuevos', 'duplicados', 'emitidos', 'recibidos', 'nomina', 'contabElectronica', 'noCfdi', 'errores']) tot[k] += Number(c[k]) || 0;
        for (const [t, v] of Object.entries(c.porTipo || {})) tot.porTipo[t] = (tot.porTipo[t] || 0) + Number(v);
      }
      setProg('');
      await api.registrarCorridaRecuperacion(file.name, tot).catch(() => {});
      setRep(tot);
      cargarCorridas();
    } catch (e: any) {
      setErr(e?.response?.data?.message || e?.message || 'No se pudo procesar el respaldo.');
    } finally { setBusy(false); setProg(''); }
  };

  return (
    <div className="bg-white rounded-lg shadow border p-5 space-y-3">
      <div className="flex items-center gap-2">
        <FileArchive size={18} className="text-sky-700" />
        <h2 className="font-semibold text-gray-800">Recuperar XML del respaldo (a la bóveda)</h2>
      </div>
      <p className="text-xs text-gray-500">
        Sube un <b>.zip</b> del respaldo con los <b>XML/CFDI</b> (sueltos o exportados de la ADD). NEXO los
        recupera, los clasifica (emitidos / recibidos / nómina) y los acomoda en la <b>bóveda</b>; aparecen
        solos en el <b>calendario de XML</b>. No duplica: repetirlo es seguro.
      </p>
      <label className="inline-flex items-center gap-2 border rounded-lg px-3 py-2 text-sm hover:bg-gray-50 cursor-pointer w-fit">
        <Upload size={15} /> {busy ? 'Recuperando…' : 'Subir respaldo .zip'}
        <input type="file" accept=".zip" className="hidden" disabled={busy}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) subir(f); e.currentTarget.value = ''; }} />
      </label>
      {busy && prog && <p className="text-xs text-sky-700">{prog}</p>}
      <p className="text-[11px] text-gray-400">
        ¿El respaldo es un <span className="font-mono">.bak</span> pesado? Los XML dentro de un .bak grande se
        extraen con la herramienta local (abajo); aquí sube el <span className="font-mono">.zip</span> de XML.
      </p>

      {err && <p className="text-sm text-rose-600">{err}</p>}

      {rep && (
        <div className="bg-sky-50 border border-sky-200 rounded-lg p-3 text-sm text-sky-900 space-y-1">
          <p className="flex items-center gap-1.5 font-semibold"><CheckCircle2 size={15} /> {rep.cfdiValidos} CFDI recuperados</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-0.5 text-xs">
            <span>Nuevos: <b>{rep.nuevos}</b></span>
            <span>Ya estaban: <b>{rep.duplicados}</b></span>
            <span>Emitidos: <b>{rep.emitidos}</b></span>
            <span>Recibidos: <b>{rep.recibidos}</b></span>
            <span>Nómina: <b>{rep.nomina}</b></span>
            <span>Contab. electrónica: <b>{rep.contabElectronica}</b></span>
            <span>Archivos en el zip: <b>{rep.archivosEnZip}</b></span>
            <span>No CFDI: <b>{rep.noCfdi}</b></span>
          </div>
        </div>
      )}

      {corridas.length > 0 && (
        <details className="text-xs text-gray-600">
          <summary className="cursor-pointer text-gray-500">Corridas anteriores ({corridas.length})</summary>
          <ul className="mt-1 divide-y">
            {corridas.map((c) => (
              <li key={c.id} className="py-1 flex justify-between gap-3">
                <span className="truncate">{c.archivo}</span>
                <span className="shrink-0 text-gray-400">{c.cfdi_validos} CFDI · {c.nuevos} nuevos</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/* ── Migración desde Contalink (CTLK) — catálogo + pólizas en Excel ──
 * Dos pasos, en orden: primero el catálogo (crea las cuentas con los números de
 * Contalink tal cual) y luego las pólizas (se mapean por código, así que el
 * catálogo va antes). Pensado para una empresa NUEVA/vacía. No duplica: reimportar
 * es seguro (el catálogo casa por código; las pólizas por un hash de su contenido). */
export function ImportarContalink() {
  const [busy, setBusy] = useState<'' | 'cat' | 'pol'>('');
  const [repCat, setRepCat] = useState<any>(null);
  const [repPol, setRepPol] = useState<any>(null);
  const [err, setErr] = useState('');
  const [progreso, setProgreso] = useState<number | null>(null);
  // #3 — asistente de agrupadores SAT tras importar el catálogo.
  const mascara = useMascara();
  const [proponer, setProponer] = useState(false);
  const [agrupHecho, setAgrupHecho] = useState(false);

  // Si el catálogo recién importado dejó cuentas SIN agrupador SAT, abre
  // automáticamente el asistente «Proponer agrupadores» (una sola vez). El usuario
  // también lo puede reabrir con el botón del recuadro verde.
  useEffect(() => {
    if (repCat && Number(repCat.sinAgrupador) > 0) { setAgrupHecho(false); setProponer(true); }
  }, [repCat]);

  const subir = async (kind: 'cat' | 'pol', file: File) => {
    setBusy(kind); setErr(''); setProgreso(0);
    if (kind === 'cat') { setRepCat(null); setAgrupHecho(false); } else setRepPol(null);
    try {
      const fd = new FormData();
      fd.append('archivo', file, file.name);
      const r: any = kind === 'cat'
        ? await api.importarContalinkCatalogo(fd, setProgreso)
        : await api.importarContalinkPolizas(fd, setProgreso);
      if (kind === 'cat') setRepCat(r.data); else setRepPol(r.data);
    } catch (e: any) {
      setErr(e?.response?.data?.message || e?.message || 'No se pudo importar.');
    } finally { setBusy(''); setProgreso(null); }
  };

  const BotonXls = ({ kind, label }: { kind: 'cat' | 'pol'; label: string }) => (
    <label className={`inline-flex items-center gap-2 border rounded-lg px-3 py-2 text-sm cursor-pointer w-fit ${busy ? 'opacity-50 pointer-events-none' : 'hover:bg-gray-50'}`}>
      <Upload size={15} /> {busy === kind ? 'Importando…' : label}
      <input type="file" accept=".xls,.xlsx" className="hidden" disabled={!!busy}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) subir(kind, f); e.currentTarget.value = ''; }} />
    </label>
  );

  return (
    <div className="bg-white rounded-lg shadow border p-5 space-y-3">
      <div className="flex items-center gap-2">
        <Database size={18} className="text-indigo-700" />
        <h2 className="font-semibold text-gray-800">Importar de Contalink (CTLK)</h2>
      </div>
      <p className="text-xs text-gray-500">
        Pasa un cliente de <b>Contalink</b> a esta empresa (úsala <b>vacía</b>). Exporta de Contalink el
        <b> catálogo de cuentas</b> y el <b>libro diario</b> en <b>Excel</b>. Importa <b>primero el catálogo</b>
        (se conservan los números de cuenta tal cual) y luego las <b>pólizas</b> (se ligan por código y traen sus
        <b> CFDI</b>). No duplica: repetirlo es seguro.
      </p>

      {err && <p className="text-sm text-rose-600 bg-rose-50 border border-rose-200 rounded px-3 py-2">{err}</p>}

      {progreso !== null && (
        <BarraProgreso pct={progreso} procesando={!!busy}
          etiqueta={busy === 'cat' ? 'Importando catálogo de Contalink…' : 'Importando pólizas de Contalink…'} />
      )}

      <div className="grid sm:grid-cols-2 gap-3">
        {/* Paso 1 — catálogo */}
        <div className="border rounded-lg p-3 space-y-2">
          <p className="text-sm font-semibold text-gray-700">1 · Catálogo de cuentas</p>
          <p className="text-[11px] text-gray-500">Excel con: Num cuenta · Nombre · Cuenta Padre · Agrupador SAT.</p>
          <BotonXls kind="cat" label="Cargar catálogo de CTLK (.xls)" />
          {repCat && (
            <div className="text-xs bg-emerald-50 border border-emerald-200 rounded px-3 py-2 text-emerald-900 space-y-1">
              <p className="flex items-center gap-1.5 font-semibold"><CheckCircle2 size={14} /> Catálogo importado</p>
              <p>{repCat.creadas} creada(s) · {repCat.yaExistian} ya estaban{Number(repCat.sinAgrupador) > 0 ? ` · ${repCat.sinAgrupador} sin dígito agrupador` : ''}</p>
              {repCat.errores?.length > 0 && (
                <details className="text-rose-700"><summary className="cursor-pointer">{repCat.errores.length} con error</summary>
                  <ul className="list-disc pl-4">{repCat.errores.slice(0, 15).map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>
                </details>
              )}
              {/* #3 — mismo asistente que «Proponer agrupadores» del Catálogo: compara con
                  el Anexo 24, propone el agrupador SAT y lo aplicas con un clic. */}
              {Number(repCat.sinAgrupador) > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button onClick={() => setProponer(true)}
                    className="inline-flex items-center gap-1.5 bg-teal-600 text-white px-3 py-1.5 rounded hover:bg-teal-700 font-semibold">
                    <Layers size={13} /> {agrupHecho ? 'Seguir con los agrupadores' : 'Proponer agrupadores SAT'}
                  </button>
                  {agrupHecho && <span className="flex items-center gap-1 text-emerald-800 font-semibold"><CheckCircle2 size={13} /> Agrupadores aplicados</span>}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Paso 2 — pólizas */}
        <div className="border rounded-lg p-3 space-y-2">
          <p className="text-sm font-semibold text-gray-700">2 · Pólizas (libro diario)</p>
          <p className="text-[11px] text-gray-500">Excel «Impreso de pólizas» de Contalink. Importa el catálogo antes.</p>
          <BotonXls kind="pol" label="Subir pólizas de CTLK (.xls)" />
          {repPol && (
            <div className="text-xs bg-emerald-50 border border-emerald-200 rounded px-3 py-2 text-emerald-900 space-y-0.5">
              <p className="flex items-center gap-1.5 font-semibold"><CheckCircle2 size={14} /> Pólizas importadas</p>
              <p>{repPol.creadas} creada(s) · {repPol.yaExistian} ya estaban · {repPol.cfdiLigados} CFDI ligados</p>
              {repPol.conCuadre?.length > 0 && (
                <details className="text-amber-700" open><summary className="cursor-pointer font-semibold">{repPol.conCuadre.length} póliza(s) entraron con la cuenta «Por codificar» — revísalas</summary>
                  <p className="mt-0.5">No cuadraban de origen; la diferencia se mandó a la cuenta <b>«Por codificar»</b> para no perder nada. En <b>Contabilidad → Pólizas</b> aparecen marcadas: ábrelas por su folio azul y corrige la cuenta.</p>
                  <ul className="list-disc pl-4">{repPol.conCuadre.slice(0, 20).map((m: any, i: number) => <li key={i}><b>{m.folio}</b>: diferencia {m.diferencia}</li>)}</ul>
                </details>
              )}
              {repPol.omitidas?.length > 0 && (
                <details className="text-amber-700"><summary className="cursor-pointer">{repPol.omitidas.length} omitida(s) — ver por qué</summary>
                  <ul className="list-disc pl-4">{repPol.omitidas.slice(0, 20).map((m: any, i: number) => <li key={i}><b>{m.folio}</b>: {m.motivo}</li>)}</ul>
                </details>
              )}
            </div>
          )}
        </div>
      </div>
      <p className="text-[11px] text-gray-400">
        Al terminar, en <b>Balanza de comprobación</b> dale «Actualizar desde pólizas» para ver los saldos reconstruidos.
      </p>

      {/* #4 — tras importar (catálogo o pólizas) aparece aquí mismo la reconstrucción
          integral, en vez de en una tarjeta suelta. */}
      {(repCat || repPol) && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
          <ReconstruirIntegral compacto />
        </div>
      )}

      {/* #3 — asistente de agrupadores SAT (reutiliza el del Catálogo). */}
      {proponer && (
        <ModalProponerAgrupador
          mascara={mascara}
          onCerrar={() => setProponer(false)}
          onListo={() => setAgrupHecho(true)}
        />
      )}
    </div>
  );
}

/**
 * Reconstrucción INTEGRAL: tras importar un respaldo, reconstruye la balanza de
 * TODOS los ejercicios con pólizas de un tirón (en vez de ir año por año con
 * «Actualizar desde pólizas»). Idempotente y seguro: no borra los meses sin
 * pólizas (la apertura del respaldo de balanza se conserva).
 */
export function ReconstruirIntegral({ compacto = false }: { compacto?: boolean } = {}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const reconstruir = async () => {
    if (!await confirmar('¿Reconstruir la balanza de TODOS los ejercicios desde las pólizas?\n\nEs seguro y repetible: no borra nada, sólo vuelve a cuadrar la historia. Puede tardar un poco si hay muchos años.')) return;
    setBusy(true); setMsg(''); setError('');
    try {
      const r: any = await api.reconstruirIntegral();
      setMsg(r?.message || 'Reconstrucción integral terminada.');
    } catch (e: any) { setError(e?.response?.data?.message || 'No se pudo reconstruir.'); }
    finally { setBusy(false); }
  };

  // Variante COMPACTA: se incrusta dentro de la pantalla verde de resultados (#4).
  // Misma acción y misma leyenda, sin su propia tarjeta blanca.
  if (compacto) {
    return (
      <div className="border-t pt-3 mt-1 space-y-2">
        <p className="text-xs text-gray-600">
          <b>Reconstruir el respaldo:</b> vuelve a cuadrar la balanza de <b>todos los ejercicios</b> con pólizas,
          en orden y de una sola vez. Déjalo listo sin ir año por año. No duplica ni borra: es repetible.
        </p>
        <button onClick={reconstruir} disabled={busy}
          className="inline-flex items-center gap-2 bg-indigo-600 text-white px-4 py-2 rounded-lg hover:bg-indigo-700 disabled:opacity-50 text-sm font-semibold">
          <RefreshCw size={15} className={busy ? 'animate-spin' : ''} /> {busy ? 'Reconstruyendo…' : 'Reconstruir todos los ejercicios'}
        </button>
        {msg && <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">{msg}</p>}
        {error && <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">{error}</p>}
      </div>
    );
  }

  return (
    <div className="bg-white rounded-lg shadow border p-5 space-y-3">
      <h2 className="font-semibold text-gray-800 flex items-center gap-2"><RefreshCw size={18} className="text-indigo-600" /> Reconstruir todo el respaldo</h2>
      <p className="text-sm text-gray-600">
        Vuelve a cuadrar la balanza de <b>todos los ejercicios</b> que tengan pólizas, en orden y de una sola vez.
        Úsalo después de importar un respaldo para dejar toda la historia lista sin ir año por año. No duplica ni borra: es repetible.
      </p>
      <button onClick={reconstruir} disabled={busy}
        className="inline-flex items-center gap-2 bg-indigo-600 text-white px-4 py-2.5 rounded-lg hover:bg-indigo-700 disabled:opacity-50 text-sm font-semibold">
        <RefreshCw size={16} className={busy ? 'animate-spin' : ''} /> {busy ? 'Reconstruyendo…' : 'Reconstruir todos los ejercicios'}
      </button>
      {msg && <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">{msg}</p>}
      {error && <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">{error}</p>}
    </div>
  );
}

export default ImportarContpaqiPage;
