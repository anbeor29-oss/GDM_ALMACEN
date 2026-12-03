/**
 * Alta RÁPIDA de una subcuenta cuando, al asignar, la cuenta no existe todavía.
 *
 * En vez de guardar un código que no está en el catálogo (y que descuadra la
 * póliza), esta pantallita ofrece CREARLA: muestra la cuenta de MAYOR de la que
 * colgará —adivinada del código o el rubro— y propone la subcuenta con su número
 * y un nombre que ya trae puesto (la descripción del producto o el nombre del
 * tercero). Se crea y se asigna sola.
 *
 * EL NÚMERO LO DA EL BACKEND. Rellena el último segmento de la máscara
 * —`2-10-05-000` → `2-10-05-001`— y ocupa el PRIMER hueco libre, que es la misma
 * regla con la que el motor numera a los terceros. Aquí se calculaba aparte y se
 * había quedado con el formato viejo `<mayor>-NNN`: proponía `2-10-05-000-001`,
 * con un segmento de tres dígitos de más. Dos copias de una regla terminan
 * siempre así, de modo que ahora hay una sola y vive en el servidor.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X, Loader2, CornerDownRight } from 'lucide-react';
import api from '@/services/api';
import { formatCuenta } from '@/utils/cuenta';

/** Anchos de segmento de la máscara ('#-##-##-###' → [1,2,2,3]). */
function anchosDeMascara(m?: string): number[] | null {
  if (!m) return null;
  const a = (m.match(/#+/g) || []).map((g) => g.length);
  return a.length >= 2 ? a : null;
}
/** Los dígitos del código llevados a la máscara: corto = ceros a la derecha. */
function enMascara(codigo: string, anchos: number[] | null): string {
  const d = String(codigo || '').replace(/\D/g, '');
  const total = anchos ? anchos.reduce((x, y) => x + y, 0) : 0;
  return total && d.length > 0 && d.length <= total ? d.padEnd(total, '0') : d;
}

/**
 * Ancestros de un código, del más cercano al más lejano (para adivinar el mayor),
 * en DÍGITOS. Van en dígitos porque el catálogo escribe el mismo número de varias
 * formas —«201.01», «201-01», «20101000»— y comparándolos como texto no se
 * encontraba al padre: la pantalla ofrecía entonces el primer mayor de la lista,
 * que es cómo una cuenta nueva acaba colgada de donde no va.
 */
function ancestrosDe(codigo: string, anchos: number[] | null): string[] {
  const base = codigo.replace(/-\d+$/, '');            // si es <base>-NNN, el mayor es <base>
  const out: string[] = [];
  if (base !== codigo) out.push(enMascara(base, anchos));
  const c = enMascara(base, anchos);
  if (anchos && anchos.reduce((x, y) => x + y, 0) === c.length) {
    const segs: Array<[number, number]> = [];
    let i = 0;
    for (const w of anchos) { segs.push([i, i + w]); i += w; }
    let ultimo = -1;
    for (let k = 0; k < segs.length; k++) if (!/^0+$/.test(c.slice(segs[k][0], segs[k][1]))) ultimo = k;
    for (let k = ultimo; k >= 1; k--) {
      const ch = c.split('');
      for (let s = k; s < segs.length; s++) for (let p = segs[s][0]; p < segs[s][1]; p++) ch[p] = '0';
      out.push(ch.join(''));
    }
  } else {
    const n = c.length;
    for (let k = 1; k < n; k++) out.push(c.slice(0, n - k) + '0'.repeat(k));
  }
  return out;
}

export function ModalCrearSubcuenta({
  codigo, sugerirNombre, mascara, onHecho, onCerrar,
}: {
  codigo: string;
  sugerirNombre?: string;
  mascara?: string;
  onHecho: (codigo: string) => void;
  onCerrar: () => void;
}) {
  const ctasQ = useQuery({ queryKey: ['ctas-todas'], queryFn: () => api.getCuentasContables() });
  const cuentas: any[] = ctasQ.data?.data?.cuentas || [];

  // Candidatas a MAYOR: las acumulativas o las que ya tienen hijas (los controles).
  const mayores = useMemo(
    () => cuentas.filter((c) => !c.permite_movimientos || Number(c.hijos) > 0),
    [cuentas]);

  // Mayor sugerido: el ancestro EXISTENTE más cercano al código tecleado.
  const sugerido = useMemo(() => {
    const anchos = anchosDeMascara(mascara);
    const porCodigo = new Map<string, any>();
    for (const c of cuentas) {
      const k = enMascara(c.codigo, anchos);
      if (!porCodigo.has(k)) porCodigo.set(k, c);
    }
    for (const anc of ancestrosDe(codigo, anchos)) {
      const c = porCodigo.get(enMascara(anc, anchos));
      if (c) return c;
    }
    return null;
  }, [cuentas, codigo, mascara]);

  const [mayorId, setMayorId] = useState('');
  const [nombre, setNombre] = useState(sugerirNombre || '');
  /* Válvula: cuando el servidor no puede proponer número —el catálogo no cuadra
   * con la máscara de la empresa— se escribe a mano. Antes el aviso decía
   * justamente eso y la pantalla no tenía dónde: callejón sin salida. */
  const [codigoManual, setCodigoManual] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Al cargar/cambiar el catálogo, fija el mayor sugerido si aún no se eligió uno.
  const mayorSel = mayores.find((m) => m.id === mayorId) || sugerido || mayores[0] || null;

  // El número lo decide el servidor, con la regla del motor (ver el encabezado).
  const sigQ = useQuery({
    queryKey: ['sig-codigo', mayorSel?.id],
    queryFn: () => api.getSiguienteCodigoCuenta(String(mayorSel!.id)),
    enabled: !!mayorSel?.id,
  });
  const propuesto: string = sigQ.data?.data?.codigo || '';
  /* Cuando no hay número, el servidor dice POR QUÉ (el padre no está en la
   * máscara, o la serie se llenó). Sin eso sólo se veía un botón apagado. */
  const motivoSin: string = propuesto ? '' : (sigQ.data?.data?.motivo || '');
  const aMano = !propuesto && !sigQ.isFetching && !!mayorSel;
  const codigoFinal = propuesto || codigoManual.trim();

  const crear = async () => {
    if (!mayorSel) { setError('Elige la cuenta de mayor de la que colgará.'); return; }
    // Sin número no se crea nada: mejor un aviso que una cuenta con el código
    // equivocado, que después hay que renumerar a mano en las pólizas.
    if (!codigoFinal) { setError('Escribe el código de la subcuenta.'); return; }
    if (!nombre.trim()) { setError('Ponle un nombre a la subcuenta.'); return; }
    setBusy(true); setError('');
    try {
      const r: any = await api.crearCuentaContable({
        parentId: mayorSel.id,
        codigo: codigoFinal,
        nombre: nombre.trim(),
        codigoAgrupador: mayorSel.codigo_agrupador || undefined,
      });
      /* Se asigna el código que el servidor CREÓ, no el que se propuso: al
       * guardarlo puede escribirse como sus hermanos —con separadores o sin
       * ellos— y es ése el que la cuenta tiene de verdad. Asignar el otro deja
       * al tercero apuntando a un código que no existe. */
      onHecho(r?.data?.cuenta?.codigo || codigoFinal);
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo crear la cuenta.');
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onCerrar}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <h3 className="font-semibold text-gray-900">Crear la cuenta que falta</h3>
          <button onClick={onCerrar} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>

        <div className="p-5 space-y-4">
          {ctasQ.isLoading ? (
            <p className="text-sm text-gray-500 flex items-center gap-2"><Loader2 size={15} className="animate-spin" /> Cargando el catálogo…</p>
          ) : (<>
            <p className="text-xs text-gray-500">
              El código <b className="font-mono">{codigo}</b> no existe. Cuélgalo de su cuenta de mayor
              y dale nombre — se crea y se asigna aquí mismo.
            </p>

            {/* Cuenta de MAYOR (agrupadora) */}
            <label className="block">
              <span className="text-xs font-medium text-gray-600">Cuenta de mayor (de la que cuelga)</span>
              <select value={mayorSel?.id || ''} onChange={(e) => setMayorId(e.target.value)}
                className="input w-full mt-1 text-sm">
                {mayores.map((m) => (
                  <option key={m.id} value={m.id}>
                    {formatCuenta(m.codigo, mascara)} — {m.nombre}
                  </option>
                ))}
              </select>
            </label>

            {/* La SUBCUENTA nueva */}
            <div className="bg-gray-50 border rounded-lg p-3 space-y-2">
              <div className="flex items-center gap-2 text-sm">
                <CornerDownRight size={15} className="text-gray-400" />
                <span className="font-mono text-gray-800">
                  {propuesto ? formatCuenta(propuesto, mascara) : (sigQ.isFetching ? 'buscando el hueco…' : '—')}
                </span>
                <span className="text-[11px] text-gray-400">
                  {propuesto ? 'primer número libre' : 'número automático'}
                </span>
              </div>
              <label className="block">
                <span className="text-xs font-medium text-gray-600">Nombre</span>
                <input value={nombre} onChange={(e) => setNombre(e.target.value)} autoFocus
                  placeholder="Nombre de la cuenta" className="input w-full mt-1 text-sm" />
              </label>
              {motivoSin && <p className="text-[11px] text-amber-700">{motivoSin}</p>}
              {aMano && (
                <label className="block">
                  <span className="text-xs font-medium text-gray-600">Código de la subcuenta</span>
                  <input value={codigoManual} onChange={(e) => setCodigoManual(e.target.value)}
                    placeholder={`como sus hermanas (p. ej. ${String(mayorSel.codigo).replace(/0(?=0*$)/, '1')})`}
                    className="input w-full mt-1 text-sm font-mono" />
                </label>
              )}
              {mayorSel?.codigo_agrupador && (
                <p className="text-[11px] text-gray-500">
                  Hereda el agrupador SAT <b className="font-mono">{mayorSel.codigo_agrupador}</b> y el tipo de su mayor.
                </p>
              )}
            </div>

            {error && <p className="text-sm text-rose-600">{error}</p>}
          </>)}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t">
          <button onClick={onCerrar} className="px-3 py-1.5 text-sm text-gray-600 hover:text-gray-800">Cancelar</button>
          <button onClick={crear} disabled={busy || ctasQ.isLoading || !mayorSel || !codigoFinal}
            className="flex items-center gap-1.5 bg-primary text-white px-4 py-1.5 rounded-lg hover:opacity-90 disabled:opacity-50 text-sm">
            {busy && <Loader2 size={14} className="animate-spin" />} Crear y asignar
          </button>
        </div>
      </div>
    </div>
  );
}

export default ModalCrearSubcuenta;
