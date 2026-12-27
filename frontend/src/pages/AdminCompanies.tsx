/**
 * Super-Admin → Gestión de Empresas (multi-tenant).
 *   · Crear empresa con plan (iguala / renta), cap_timbres, monthly_fee
 *   · Subir CSD (.cer + .key + password) — cifrado en BD
 *   · Ver consumo del mes + facturación estimada
 */
import { confirmar } from '@/utils/avisos';
import { useState, useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus, FileKey, Trash2, X, ShieldCheck, ScanText, Upload, AlertTriangle, Loader2, Pencil, Save, LogIn, UserPlus, KeyRound, ChevronRight, ChevronDown, Eraser, Calculator, PauseCircle, Play } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import api from '@/services/api';
import { ComboBuscable } from '@/components/ComboBuscable';
import { useAuthStore } from '@/store/auth';
import { MODULE_LABELS } from '@/utils/permissions';

/* Módulos que se activan/desactivan POR EMPRESA (servicios contratados). El tablero
 * y el XML del SAT NO se listan: quedan SIEMPRE disponibles para todas (igual que
 * el contrato y el equipo de trabajo, que no son por módulo). */
const MODS_TOGGLE: Array<{ k: string; label: string }> = [
  { k: 'invoices', label: 'Facturación' }, { k: 'purchasing', label: 'Compras' },
  { k: 'inventory', label: 'Almacén' }, { k: 'pos', label: 'Punto de venta' },
  { k: 'nomina', label: 'Nómina' }, { k: 'contabilidad', label: 'Contabilidad' },
  { k: 'treasury', label: 'Tesorería' }, { k: 'suppliers', label: 'Proveedores' },
  { k: 'customers', label: 'Clientes' }, { k: 'products', label: 'Productos' },
  { k: 'carta_porte', label: 'Carta Porte' }, { k: 'credit_notes', label: 'Notas de crédito' },
  { k: 'exchange_rates', label: 'Tipos de cambio' }, { k: 'auditoria', label: 'Auditoría' },
  { k: 'reports', label: 'Reportes' }, { k: 'mensajes', label: 'Mensajes' },
  { k: 'checador', label: 'Checador · Asistencia' },
  { k: 'ecommerce', label: 'Comercio Electrónico' },
  /* Aparte desde el 28/12/2026: no todos los clientes fabrican. */
  { k: 'produccion', label: 'Producción' },
];
const MODS_TOGGLE_KEYS = MODS_TOGGLE.map((m) => m.k);
import { CampoFecha } from '@/components/CampoFecha';
import { CreateUserModal } from '@/pages/AdminUsers';

export function AdminCompaniesPage() {
  const { user, login: storeLogin } = useAuthStore();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [csdTarget, setCsdTarget] = useState<any>(null);
  const [resetTarget, setResetTarget] = useState<any>(null);
  const [deleteTarget, setDeleteTarget] = useState<any>(null);
  const [contabTarget, setContabTarget] = useState<any>(null);
  const [userTarget, setUserTarget] = useState<any>(null);
  const [editTarget, setEditTarget] = useState<any>(null);
  /* PAUSAR UNA EMPRESA QUE SE FUE. Es lo de ANTES de eliminarla: se paran los
     cobros y los trabajos de fondo, pero los datos quedan enteros por si
     vuelve -y porque el SAT puede preguntar por ellos cinco años-. */
  const [pausaTarget, setPausaTarget] = useState<any>(null);

  const reanudar = async (c: any) => {
    if (!await confirmar(
      `¿Reactivar ${c.rfc}?\n\nVuelve a operar con normalidad: se le factura otra vez `
      + `y vuelven a correr los trabajos de fondo (SAT, auditoría, depreciación, correos).`)) return;
    try {
      const r: any = await api.adminReanudarEmpresa(c.id);
      alert(r?.data?.ok ? `${c.rfc} vuelve a operar.` : (r?.data?.motivo || 'Sin cambios.'));
      qc.invalidateQueries({ queryKey: ['admin-companies'] });
    } catch (e: any) { alert(e?.response?.data?.message || 'No se pudo reactivar.'); }
  };
  const [activandoCump, setActivandoCump] = useState(false);
  const activarCumplimientoTodas = async () => {
    if (!await confirmar('¿Activar el cumplimiento (SAT 32-D, CSF/CIF e IMSS) en automático para TODAS las empresas?\n\nEl barrido de los lunes 5:30 consultará a SatGo por cada RFC. Sólo activa; conserva credenciales. Es repetible.')) return;
    setActivandoCump(true);
    try {
      const r: any = await api.adminActivarCumplimientoTodas();
      alert(r?.message || 'Cumplimiento activado para todas las empresas.');
    } catch (e: any) { alert(e?.response?.data?.message || 'No se pudo activar.'); }
    finally { setActivandoCump(false); }
  };

  /* Pre-crea «Resultado del ejercicio 2025/2026/2027» (agrupador 305.03 «integral») en
   * TODAS las empresas, después de las cuentas de resultado existentes. Idempotente. */
  const [creandoResInt, setCreandoResInt] = useState(false);
  const crearResultadoIntegral = async () => {
    if (!await confirmar('¿Crear la cuenta «Resultado del ejercicio 2025, 2026 y 2027» con agrupador 305.03 («resultado integral», aún sin saber si habrá utilidad o pérdida) en TODAS las empresas?\n\nSe cuelga DESPUÉS de las cuentas de resultado que ya existen. No duplica si ya están y no toca lo contabilizado. Es repetible.')) return;
    setCreandoResInt(true);
    try {
      const r: any = await api.adminCrearResultadoIntegral();
      alert(r?.message || 'Cuentas de resultado del ejercicio creadas.');
    } catch (e: any) { alert(e?.response?.data?.message || 'No se pudo crear.'); }
    finally { setCreandoResInt(false); }
  };

  /* Borrado masivo de contabilidad («borrar el respaldo») — para probar la lectura de un
   * respaldo nuevo. DESHABILITADO por defecto; se ARMA con doble clic + contraseña del
   * superadmin, y se DESHABILITA solo tras ejecutar (petición del usuario). Conserva XML. */
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [armadoBorrado, setArmadoBorrado] = useState(false);
  const [superPass, setSuperPass] = useState('');
  const [pwModal, setPwModal] = useState(false);
  const [pwInput, setPwInput] = useState('');
  const [pwError, setPwError] = useState('');
  const [borrando, setBorrando] = useState(false);
  const [progreso, setProgreso] = useState<{ hecho: number; total: number; actual: string } | null>(null);
  const alternarSel = (id: string) => setSeleccion((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const nombreDeEmpresa = (id: string) => (rows as any[]).find((c) => c.id === id)?.business_name || id;
  const desarmarBorrado = () => { setArmadoBorrado(false); setSuperPass(''); setSeleccion(new Set()); };
  const armarBorrado = async () => {
    setPwError('');
    try {
      await api.adminVerificarPassword(pwInput);
      setSuperPass(pwInput); setArmadoBorrado(true); setPwModal(false); setPwInput('');
    } catch (e: any) { setPwError(e?.response?.data?.message || 'Contraseña incorrecta.'); }
  };
  const ejecutarBorrado = async () => {
    const ids = [...seleccion];
    if (!ids.length) { alert('Marca al menos una empresa.'); return; }
    if (!await confirmar(`¿Reiniciar la contabilidad (borra catálogo, pólizas y saldos; CONSERVA los XML) de ${ids.length} empresa(s)?\n\nIrreversible. Es para importar un respaldo nuevo.`)) return;
    setBorrando(true);
    const problemas: string[] = [];
    let okN = 0;
    try {
      // Una por una para mostrar el AVANCE en %.
      for (let i = 0; i < ids.length; i++) {
        setProgreso({ hecho: i, total: ids.length, actual: nombreDeEmpresa(ids[i]) });
        try { await api.adminReiniciarContabilidadMasivo([ids[i]], superPass); okN++; }
        catch (e: any) { problemas.push(`${nombreDeEmpresa(ids[i])}: ${e?.response?.data?.message || 'error'}`); }
      }
      setProgreso({ hecho: ids.length, total: ids.length, actual: '' });
      await qc.invalidateQueries({ queryKey: ['admin-companies'] });
      alert(`Contabilidad reiniciada en ${okN} de ${ids.length} empresa(s). Los XML se conservaron.` + (problemas.length ? `\n\nCon problema:\n${problemas.join('\n')}` : ''));
    } finally { setBorrando(false); setProgreso(null); desarmarBorrado(); }
  };

  /* Guarda los módulos habilitados de una empresa (null = todos). Refresca la lista. */
  const [guardandoMods, setGuardandoMods] = useState<string>('');
  const guardarMods = async (companyId: string, arr: string[] | null) => {
    setGuardandoMods(companyId);
    try {
      await api.adminUpdateCompany(companyId, { modulosHabilitados: arr });
      await qc.invalidateQueries({ queryKey: ['admin-companies'] });
    } catch (e: any) { alert(e?.response?.data?.message || 'No se pudieron guardar los módulos.'); }
    finally { setGuardandoMods(''); }
  };

  if (user?.role !== 'SUPER_ADMIN') {
    return (
      <div className="bg-amber-50 border border-amber-200 text-amber-900 p-6 rounded-lg">
        <p className="font-semibold mb-1">Acceso restringido</p>
        <p className="text-sm">Esta sección requiere rol <b>SUPER_ADMIN</b>. Tu rol: <b>{user?.role}</b>.</p>
      </div>
    );
  }

  const q = useQuery({ queryKey: ['admin-companies'], queryFn: () => api.adminListCompanies() });
  const rows = q.data?.data?.companies || [];

  /* ÁRBOL POR DESPACHO: la emisora de cobro (es_emisor_cobro) es el PADRE y sus
   * empresas facturadas (empresa_cobro_id = su id) cuelgan de ella, colapsables.
   * Las que no tienen emisora quedan sueltas arriba. */
  const [expandido, setExpandido] = useState<Set<string>>(new Set());
  const alternar = (id: string) => setExpandido((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const { filas, hijosDe } = useMemo(() => {
    const byId = new Map<string, any>(rows.map((c: any) => [c.id, c]));
    // Emisora PREDETERMINADA (p.ej. GRUPO HCGM): las empresas sin «quién factura»
    // cuelgan de ella por defecto, para que el árbol agrupe sin capturar nada.
    const predetId = rows.find((c: any) => c.emisor_predeterminado)?.id;
    const hijos = new Map<string, any[]>();
    const top: any[] = [];
    for (const c of rows) {
      let p = c.empresa_cobro_id;
      if (!p && !c.es_emisor_cobro && predetId && predetId !== c.id) p = predetId;
      if (p && p !== c.id && byId.has(p)) { (hijos.get(p) || hijos.set(p, []).get(p)!).push(c); }
      else top.push(c);
    }
    const out: Array<{ c: any; depth: number; nHijos: number }> = [];
    for (const c of top) {
      const kids = hijos.get(c.id) || [];
      out.push({ c, depth: 0, nHijos: kids.length });
      if (kids.length && expandido.has(c.id)) for (const k of kids) out.push({ c: k, depth: 1, nHijos: 0 });
    }
    return { filas: out, hijosDe: hijos };
  }, [rows, expandido]);
  void hijosDe;

  const delCsd = useMutation({
    mutationFn: (id: string) => api.adminDeleteCSD(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-companies'] }),
  });

  const enterCompany = useMutation({
    mutationFn: (companyId: string) => api.adminEnterCompany(companyId),
    onSuccess: (res) => {
      const newUser = {
        userId: res.data.user.id,
        email:  res.data.user.email,
        role:   res.data.user.role,
        companyId: res.data.user.companyId,
        impersonatedBy: res.data.user.impersonatedBy,
      };
      storeLogin(newUser as any, res.data.token,
        useAuthStore.getState().refreshToken || '');
      navigate('/dashboard');
    },
    onError: (e: any) => alert(e?.response?.data?.message || e.message || 'No se pudo entrar a la empresa'),
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-4xl font-bold text-gray-900 flex items-center gap-3">
            <Building2 className="text-indigo-600" size={36}/> Empresas
          </h1>
          <p className="text-gray-600 mt-1">Empresas registradas en la plataforma SaaS, plan y sellos digitales.</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={activarCumplimientoTodas} disabled={activandoCump}
            title="Activa el cumplimiento (SAT 32-D, CSF/CIF, IMSS) en automático para TODAS las empresas, para que el barrido de los lunes 5:30 las incluya."
            className="flex items-center gap-2 border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 px-4 py-2.5 rounded-lg disabled:opacity-50">
            <ShieldCheck size={16}/> {activandoCump ? 'Activando…' : 'Activar cumplimiento a todas'}
          </button>
          <button onClick={crearResultadoIntegral} disabled={creandoResInt}
            title="Crea «Resultado del ejercicio 2025/2026/2027» con agrupador 305.03 (resultado integral) en TODAS las empresas, después de las cuentas de resultado existentes. No duplica."
            className="flex items-center gap-2 border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-700 px-4 py-2.5 rounded-lg disabled:opacity-50">
            <Calculator size={16}/> {creandoResInt ? 'Creando…' : 'Resultado 25-27 a todas'}
          </button>
          {!armadoBorrado && (
            <button onDoubleClick={() => { setPwInput(''); setPwError(''); setPwModal(true); }}
              title="Reiniciar contabilidad de VARIAS empresas (borra catálogo/pólizas/saldos, conserva XML) para importar un respaldo nuevo. DOBLE CLIC para habilitar; pide tu contraseña de superadmin. Se deshabilita solo al terminar."
              className="flex items-center gap-2 border border-rose-200 bg-white text-rose-400 px-4 py-2.5 rounded-lg cursor-pointer select-none hover:bg-rose-50">
              <Eraser size={16}/> Borrar respaldo (doble clic)
            </button>
          )}
          <button onClick={() => setShowCreate(true)} className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-lg shadow">
            <Plus size={18}/> Nueva empresa
          </button>
        </div>
      </div>

      {armadoBorrado && (
        <div className="bg-rose-50 border border-rose-300 rounded-lg p-3 flex flex-wrap items-center gap-3">
          <AlertTriangle size={18} className="text-rose-600 shrink-0"/>
          <span className="text-sm text-rose-800 flex-1 min-w-[12rem]">
            <b>Borrado de respaldo ARMADO.</b> Marca las empresas a reiniciar (borra catálogo, pólizas y saldos; los XML se conservan) y pulsa Ejecutar. Al terminar se deshabilita solo.
          </span>
          <button onClick={ejecutarBorrado} disabled={borrando || seleccion.size === 0}
            className="flex items-center gap-2 bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 rounded-lg disabled:opacity-50">
            <Eraser size={16}/> {borrando ? 'Reiniciando…' : `Ejecutar reinicio (${seleccion.size})`}
          </button>
          <button onClick={desarmarBorrado} disabled={borrando} className="px-3 py-2 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50">Cancelar</button>
          {progreso && (
            <div className="w-full mt-1">
              <div className="flex justify-between text-xs text-rose-800 mb-0.5">
                <span>{progreso.actual ? `Reiniciando: ${progreso.actual}` : 'Terminando…'}</span>
                <span className="tabular-nums">{progreso.hecho} / {progreso.total} · {Math.round((progreso.hecho / Math.max(1, progreso.total)) * 100)}%</span>
              </div>
              <div className="h-2 w-full bg-rose-100 rounded-full overflow-hidden">
                <div className="h-full bg-rose-600 transition-all duration-200" style={{ width: `${Math.round((progreso.hecho / Math.max(1, progreso.total)) * 100)}%` }} />
              </div>
            </div>
          )}
        </div>
      )}

      <div className="bg-white rounded-lg shadow overflow-hidden">
        <table className="w-full">
          <thead className="bg-gray-50 border-b">
            <tr>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">RFC</th>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Razón social</th>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Módulos contratados <span className="font-normal text-gray-400">(tablero y XML siempre activos)</span></th>
              <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {filas.map(({ c, depth, nHijos }: any) => (
              <tr key={c.id} className={`hover:bg-gray-50 ${depth > 0 ? 'bg-gray-50/40' : ''}`}>
                <td className="px-4 py-2 text-sm font-mono">
                  <div className="flex items-center gap-1" style={{ paddingLeft: depth * 18 }}>
                    {armadoBorrado && (
                      <input type="checkbox" className="mr-1 accent-rose-600" checked={seleccion.has(c.id)}
                        onChange={() => alternarSel(c.id)} title="Marcar para reiniciar su contabilidad" />
                    )}
                    {nHijos > 0 ? (
                      <button onClick={() => alternar(c.id)} className="text-gray-400 hover:text-gray-700 shrink-0" title={expandido.has(c.id) ? 'Contraer' : 'Desplegar'}>
                        {expandido.has(c.id) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </button>
                    ) : depth > 0 ? <span className="w-3.5 shrink-0 text-gray-300">└</span> : <span className="w-3.5 shrink-0" />}
                    <span>{c.rfc}</span>
                  </div>
                </td>
                <td className="px-4 py-2 text-sm font-medium">
                  {c.business_name}
                  {nHijos > 0 && (
                    <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 font-semibold align-middle">despacho · {nHijos}</span>
                  )}
                  {c.timbrado_ambiente === 'PRODUCCION' && (
                    <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-semibold align-middle">EN VIVO</span>
                  )}
                </td>
                <td className="px-4 py-2 align-top">
                  {(() => {
                    // null/vacío = TODOS. Si no, sólo los marcados (filtrados a los toggleables).
                    const actuales = (Array.isArray(c.modulos_habilitados) && c.modulos_habilitados.length)
                      ? MODS_TOGGLE_KEYS.filter((k) => c.modulos_habilitados.includes(k))
                      : [...MODS_TOGGLE_KEYS];
                    /* Claves guardadas que esta lista NO conoce. Se conservan al
                     * guardar: antes se reconstruía el arreglo sólo con
                     * MODS_TOGGLE_KEYS, así que un módulo que faltara aquí se
                     * BORRABA en silencio al tocar cualquier casilla. Fue lo que
                     * pasó con el checador. */
                    const ajenos = (Array.isArray(c.modulos_habilitados) ? c.modulos_habilitados : [])
                      .filter((k: string) => !MODS_TOGGLE_KEYS.includes(k));
                    const todos = !(Array.isArray(c.modulos_habilitados) && c.modulos_habilitados.length);
                    const guardando = guardandoMods === c.id;
                    const toggle = (k: string, on: boolean) => {
                      const s = new Set(actuales);
                      if (on) s.add(k); else s.delete(k);
                      const arr = MODS_TOGGLE_KEYS.filter((x) => s.has(x));
                      // Si quedaron TODOS, se vuelve a «sin restricción» (null).
                      guardarMods(c.id, arr.length === MODS_TOGGLE_KEYS.length ? null : [...arr, ...ajenos]);
                    };
                    return (
                      <div className={`space-y-1 ${guardando ? 'opacity-50 pointer-events-none' : ''}`}>
                        <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-700">
                          <input type="checkbox" checked={todos}
                            onChange={(e) => guardarMods(c.id, e.target.checked ? null : [])} />
                          Todos los módulos
                        </label>
                        <div className="grid grid-cols-2 lg:grid-cols-3 gap-x-3 gap-y-0.5">
                          {MODS_TOGGLE.map((m) => (
                            <label key={m.k} className="flex items-center gap-1 text-[11px] text-gray-600">
                              <input type="checkbox" checked={actuales.includes(m.k)}
                                onChange={(e) => toggle(m.k, e.target.checked)} />
                              {m.label}
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </td>
                <td className="px-4 py-2 align-top">
                  <div className="flex items-center justify-center gap-1">
                    <button title="Entrar a esta empresa como su ADMIN (impersonación)" onClick={() => enterCompany.mutate(c.id)}
                      disabled={enterCompany.isPending}
                      className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded"><LogIn size={16}/></button>
                    <button title="Editar datos generales y domicilio" onClick={() => setEditTarget(c)}
                      className="p-1.5 text-sky-600 hover:bg-sky-50 rounded"><Pencil size={16}/></button>
                    <button title="Resetear claves de acceso (contraseña temporal)" onClick={() => setResetTarget(c)}
                      className="p-1.5 text-amber-600 hover:bg-amber-50 rounded"><KeyRound size={16}/></button>
                    {/* Dar de alta a la gente de ESTA empresa, sin salir del
                        renglón. Antes había que irse a Usuarios y buscar la
                        empresa en un combo de cincuenta: es donde se cuela el
                        usuario dado de alta en la empresa equivocada. */}
                    <button title={`Dar de alta un usuario de ${c.rfc}`}
                      onClick={() => setUserTarget(c)}
                      className="p-1.5 text-violet-600 hover:bg-violet-50 rounded">
                      <UserPlus size={16}/>
                    </button>
                    {c.has_csd && (
                      <button title="Revocar CSD" onClick={async () => { if (await confirmar(`Revocar el CSD de ${c.rfc}?`)) delCsd.mutate(c.id); }}
                        className="p-1.5 text-red-600 hover:bg-red-50 rounded"><Trash2 size={16}/></button>
                    )}
                    <button
                      title="Reiniciar contabilidad (borra catálogo y pólizas, conserva los XML)"
                      onClick={() => setContabTarget(c)}
                      className="p-1.5 text-amber-700 hover:bg-amber-100 rounded border border-transparent hover:border-amber-300"
                    >
                      <Eraser size={16}/>
                    </button>
                    {/* PAUSA / REANUDAR. Va JUNTO al de eliminar y antes que
                        el, porque es la alternativa a el: cuando un cliente se
                        va, lo que casi siempre se quiere es esto y no borrarlo.
                        Tenerlo a mano evita que alguien pulse el triangulo
                        rojo por no tener otra cosa. */}
                    {c.pausada_at ? (
                      <button
                        title={`EN PAUSA desde ${c.pausada_at_fmt || ''}${c.pausada_motivo ? ` · ${c.pausada_motivo}` : ''} — clic para reactivarla`}
                        onClick={() => reanudar(c)}
                        className="p-1.5 text-emerald-700 hover:bg-emerald-100 rounded border border-emerald-300 bg-emerald-50"
                      >
                        <Play size={16}/>
                      </button>
                    ) : (
                      <button
                        title="Pausar: detiene cobros y trabajos de fondo (SAT, auditoría, depreciación, correos). Conserva TODOS los datos."
                        onClick={() => setPausaTarget(c)}
                        className="p-1.5 text-slate-600 hover:bg-slate-100 rounded border border-transparent hover:border-slate-300"
                      >
                        <PauseCircle size={16}/>
                      </button>
                    )}
                    <button
                      title="Eliminar empresa completa (2 pasos)"
                      onClick={() => setDeleteTarget(c)}
                      className="p-1.5 text-rose-700 hover:bg-rose-100 rounded border border-transparent hover:border-rose-300"
                    >
                      <AlertTriangle size={16}/>
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!q.isLoading && rows.length === 0 && (
              <tr><td colSpan={4} className="px-4 py-8 text-center text-gray-500 italic">Sin empresas</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {pwModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setPwModal(false)}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-gray-900 flex items-center gap-2 mb-1"><KeyRound size={18} className="text-rose-600"/> Habilitar borrado de respaldo</h3>
            <p className="text-sm text-gray-600 mb-3">Escribe tu contraseña de <b>superadmin</b> para armar el reinicio de contabilidad de las empresas que marques. Se deshabilita solo al terminar.</p>
            <input type="password" autoFocus value={pwInput} onChange={(e) => setPwInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && pwInput) armarBorrado(); }}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 mb-2" placeholder="Contraseña de superadmin" />
            {pwError && <p className="text-sm text-rose-700 mb-2">{pwError}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setPwModal(false)} className="px-3 py-1.5 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50">Cancelar</button>
              <button onClick={armarBorrado} disabled={!pwInput} className="px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50">Habilitar</button>
            </div>
          </div>
        </div>
      )}
      {showCreate && (
        <CreateCompanyModal onClose={()=>setShowCreate(false)}
          onDone={()=>{ setShowCreate(false); qc.invalidateQueries({ queryKey: ['admin-companies'] }); }}/>
      )}
      {csdTarget && (
        <CSDUploadModal company={csdTarget} onClose={()=>setCsdTarget(null)}
          onDone={()=>{ setCsdTarget(null); qc.invalidateQueries({ queryKey: ['admin-companies'] }); }}/>
      )}
      {resetTarget && (
        <ResetAccessModal company={resetTarget} onClose={()=>setResetTarget(null)}/>
      )}
      {userTarget && (
        <CreateUserModal
          companies={rows}
          companyFija={userTarget.id}
          onClose={() => setUserTarget(null)}
          onDone={() => { setUserTarget(null); qc.invalidateQueries({ queryKey: ['admin-companies'] }); }}
        />
      )}

      {pausaTarget && (
        <PausarModal
          company={pausaTarget}
          onClose={()=>setPausaTarget(null)}
          onDone={()=>{ setPausaTarget(null); qc.invalidateQueries({ queryKey: ['admin-companies'] }); }}
        />
      )}
      {deleteTarget && (
        <DangerDeleteModal
          company={deleteTarget}
          onClose={()=>setDeleteTarget(null)}
          onDone={()=>{ setDeleteTarget(null); qc.invalidateQueries({ queryKey: ['admin-companies'] }); }}
        />
      )}
      {contabTarget && (
        <ResetContabModal
          company={contabTarget}
          onClose={()=>setContabTarget(null)}
          onDone={()=>{ setContabTarget(null); qc.invalidateQueries({ queryKey: ['admin-companies'] }); }}
        />
      )}
      {editTarget && (
        <EditCompanyModal
          company={editTarget}
          onClose={()=>setEditTarget(null)}
          onDone={()=>{ setEditTarget(null); qc.invalidateQueries({ queryKey: ['admin-companies'] }); }}
          onOpenCsd={()=>{ const c = editTarget; setEditTarget(null); setCsdTarget(c); }}
        />
      )}
    </div>
  );
}

/* ─────────────── Modal: editar empresa (datos + domicilio + contacto) ─────────────── */

/**
 * Un campo del alta de empresa.
 *
 * Vive AQUÍ, fuera del modal, y no dentro como estaba. Definido adentro, cada
 * render creaba un tipo de componente nuevo: React desmontaba el <input> y lo
 * volvía a montar, y un input recién montado no tiene el foco. Se escribía una
 * letra y el cursor se salía del campo.
 *
 * Es el mismo defecto que tenía el alta de trabajador. Por eso hay un guardián
 * —`scripts/revisar-componentes-anidados.mjs`— que lo detecta: no rompe la
 * compilación ni avisa en consola, y sólo se descubre escribiendo.
 */
function F({ label, k, ph, span2 = false, form, set }: {
  label: string; k: string; ph?: string; span2?: boolean;
  form: any; set: (k: any) => (e: any) => void;
}) {
  return (
    <label className={`block ${span2 ? 'col-span-2' : ''}`}>
      <span className="text-xs font-medium text-gray-600 block mb-1">{label}</span>
      <input
        value={form[k]}
        onChange={set(k)}
        placeholder={ph}
        className="w-full border border-slate-300 rounded px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500 focus:border-sky-500"
      />
    </label>
  );
}


function EditCompanyModal({
  company, onClose, onDone, onOpenCsd,
}: {
  company: any;
  onClose: () => void;
  onDone: () => void;
  onOpenCsd: () => void;
}) {
  const [form, setForm] = useState({
    businessName: company.business_name || '',
    fiscalRegime: company.fiscal_regime || '601',
    producto:     company.producto || 'NEXO',
    postalCode:   company.postal_code || '',
    street:       company.street || '',
    extNumber:    company.ext_number || '',
    neighborhood: company.neighborhood || '',
    city:         company.city || '',
    municipality: company.municipality || '',
    state:        company.state || '',
    contactEmail: company.contact_email || '',
    phone:        company.phone || '',
    website:      company.website || '',
    timbradoAmbiente: company.timbrado_ambiente || 'PRUEBAS',
    esEmisorCobro: company.es_emisor_cobro === true,
    empresaCobroId: company.empresa_cobro_id || '',
    despachoId: company.despacho_id || '',
    // Módulos habilitados (servicios contratados). null = sin restricción (todos).
    modulosHabilitados: (Array.isArray(company.modulos_habilitados) && company.modulos_habilitados.length)
      ? (company.modulos_habilitados as string[]) : (null as string[] | null),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Emisores del cobro (para "esta empresa es emisor" / "quién le factura").
  const { data: emisoresData } = useQuery({ queryKey: ['admin-emisores'], queryFn: () => api.adminListEmisores() });
  const emisores: any[] = ((emisoresData as any)?.data?.emisores || []).filter((e: any) => e.id !== company.id);
  // Despachos contables (para asignar la empresa a uno). Donde se fijan los precios.
  const { data: despachosData } = useQuery({ queryKey: ['admin-despachos'], queryFn: () => api.listDespachos() });
  const despachos: any[] = ((despachosData as any)?.data?.despachos || []);

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!form.businessName.trim()) { setError('La razón social es obligatoria'); return; }
    if (form.postalCode && !/^\d{5}$/.test(form.postalCode)) {
      setError('El CP debe ser de 5 dígitos'); return;
    }
    setBusy(true);
    try {
      await api.adminUpdateCompany(company.id, form);
      onDone();
    } catch (err: any) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setBusy(false);
    }
  };


  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <form onSubmit={submit} className="bg-white rounded-lg shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b border-gray-200 sticky top-0 bg-white z-10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-sky-100 rounded-lg flex items-center justify-center">
              <Pencil className="text-sky-700" size={20}/>
            </div>
            <div>
              <h2 className="font-bold text-gray-900">Editar empresa</h2>
              <p className="text-xs text-slate-500 font-mono">{company.rfc}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg"><X size={20}/></button>
        </div>

        <div className="p-5 space-y-5">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded text-sm">
              {error}
            </div>
          )}

          {/* Datos generales */}
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-sky-700 mb-2">Datos generales</p>
            <div className="grid grid-cols-2 gap-3">
              <F form={form} set={set} label="Razón social *" k="businessName" span2 />
              <F form={form} set={set} label="Régimen fiscal (c_RegimenFiscal)" k="fiscalRegime" ph="601" />
              <F form={form} set={set} label="Código postal fiscal" k="postalCode" ph="20000" />
              <label className="block col-span-2">
                <span className="text-xs font-medium text-gray-600 block mb-1">Producto contratado <span className="font-normal text-gray-400">(separa los paneles NEXO / IVA / E-COMMERCE en Facturación)</span></span>
                <select value={form.producto} onChange={(e) => setForm({ ...form, producto: e.target.value })}
                  className="w-full border border-slate-300 rounded px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500 focus:border-sky-500">
                  <option value="NEXO">NEXO (ERP)</option>
                  <option value="IVA">IVA (servicio IVA.HTML)</option>
                  <option value="AMBOS">Ambos</option>
                  <option value="ECOMMERCE">E-COMMERCE (tienda en línea)</option>
                </select>
              </label>
            </div>
          </div>

          {/* Módulos habilitados (servicios contratados por el cliente) */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs font-bold uppercase tracking-wide text-sky-700">Módulos habilitados (servicios contratados)</p>
              <label className="flex items-center gap-1.5 text-xs text-gray-600">
                <input type="checkbox" checked={form.modulosHabilitados !== null}
                  onChange={(e) => setForm({ ...form, modulosHabilitados: e.target.checked ? ['invoices', 'contabilidad'] : null })} />
                Restringir a lo contratado
              </label>
            </div>
            {form.modulosHabilitados === null ? (
              <p className="text-xs text-gray-500 bg-gray-50 border rounded p-2">
                Sin restricción: la empresa ve <b>todos</b> los módulos que permita el grupo de trabajo de cada usuario.
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 bg-sky-50 border border-sky-200 rounded p-2">
                {Object.entries(MODULE_LABELS).filter(([k]) => k !== 'dashboard').map(([k, label]) => {
                  const on = form.modulosHabilitados!.includes(k);
                  return (
                    <label key={k} className="flex items-center gap-1.5 text-xs text-gray-700">
                      <input type="checkbox" checked={on}
                        onChange={(e) => {
                          const s = new Set(form.modulosHabilitados!);
                          if (e.target.checked) s.add(k); else s.delete(k);
                          setForm({ ...form, modulosHabilitados: [...s] });
                        }} />
                      {label}
                    </label>
                  );
                })}
              </div>
            )}
            <p className="text-[11px] text-gray-400 mt-1">
              Oculta a TODOS los usuarios de esta empresa los módulos no contratados (p. ej. Nómina, Compras, Almacén). El tablero siempre queda disponible.
            </p>
          </div>

          {/* Domicilio */}
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-sky-700 mb-2">Domicilio</p>
            <div className="grid grid-cols-2 gap-3">
              <F form={form} set={set} label="Calle" k="street" />
              <F form={form} set={set} label="Número exterior" k="extNumber" />
              <F form={form} set={set} label="Colonia" k="neighborhood" />
              <F form={form} set={set} label="Ciudad / Localidad" k="city" />
              <F form={form} set={set} label="Municipio" k="municipality" />
              <F form={form} set={set} label="Estado" k="state" />
            </div>
          </div>

          {/* Contacto */}
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-sky-700 mb-2">Contacto</p>
            <div className="grid grid-cols-2 gap-3">
              <F form={form} set={set} label="Email de contacto (correos del sistema)" k="contactEmail" ph="facturas@empresa.mx" />
              <F form={form} set={set} label="Teléfono" k="phone" />
              <F form={form} set={set} label="Sitio web" k="website" ph="https://…" span2 />
            </div>
          </div>

          {/* Sellos */}
          <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-3 flex items-center justify-between">
            <div className="text-xs text-indigo-900">
              <p className="font-semibold">Sellos digitales (CSD)</p>
              <p>
                {company.has_csd
                  ? `Cargado — cert ${company.csd_no_certificado || 's/n'} · vence ${company.csd_valid_to ? String(company.csd_valid_to).slice(0, 10) : '—'}`
                  : 'Sin CSD cargado'}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenCsd}
              className="flex items-center gap-1 text-xs bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded"
            >
              <FileKey size={14}/> {company.has_csd ? 'Actualizar CSD' : 'Cargar CSD'}
            </button>
          </div>

          {/* Despacho contable: a qué despacho pertenece (ahí se fijan los precios). */}
          <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-3 space-y-2">
            <p className="text-xs font-semibold text-indigo-900">Despacho contable</p>
            <label className="block">
              <span className="text-xs text-indigo-900 block mb-0.5">Despacho al que pertenece esta empresa <span className="font-normal text-indigo-700">(agrupa y fija el precio)</span></span>
              <select value={form.despachoId} onChange={(e) => setForm({ ...form, despachoId: e.target.value })}
                className="w-full border border-indigo-300 rounded px-3 py-2 text-sm bg-white">
                <option value="">— sin despacho —</option>
                {despachos.map((d) => <option key={d.id} value={d.id}>{d.nombre}{d.precio_usuario_mxn != null ? ` · $${Number(d.precio_usuario_mxn).toLocaleString('es-MX')}/usuario` : ' · precio global'}</option>)}
              </select>
            </label>
            <p className="text-[11px] text-indigo-700">
              ¿Falta un despacho? Créalo en <b>Plataforma → Despachos contables</b>.
            </p>
          </div>

          {/* Cobro del servicio: emisor y a quién factura */}
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
            <p className="text-xs font-semibold text-amber-900">Cobro del servicio (facturación a clientes)</p>
            <label className="flex items-center gap-2 text-xs text-amber-900">
              <input type="checkbox" checked={form.esEmisorCobro}
                onChange={(e) => setForm({ ...form, esEmisorCobro: e.target.checked })} />
              Esta empresa <b>emite</b> las facturas del cobro (requiere su CSD cargado).
            </label>
            <label className="block">
              <span className="text-xs text-amber-900 block mb-0.5">Empresa que factura el cobro a este cliente</span>
              <select value={form.empresaCobroId} onChange={(e) => setForm({ ...form, empresaCobroId: e.target.value })}
                className="w-full border border-amber-300 rounded px-3 py-2 text-sm bg-white">
                <option value="">— ninguna —</option>
                {emisores.map((em) => <option key={em.id} value={em.id}>{em.rfc} · {em.business_name}{em.has_csd ? '' : ' (sin CSD)'}</option>)}
              </select>
            </label>
          </div>

          {/* Ambiente de timbrado — PRODUCCIÓN emite CFDI reales ante el SAT. */}
          <div className={`rounded-lg p-3 border ${form.timbradoAmbiente === 'PRODUCCION' ? 'bg-rose-50 border-rose-200' : 'bg-amber-50 border-amber-200'}`}>
            <div className="flex items-center justify-between gap-3">
              <div className="text-xs">
                <p className="font-semibold text-gray-800">Ambiente de timbrado</p>
                <p className="text-gray-600">
                  {form.timbradoAmbiente === 'PRODUCCION'
                    ? 'EN VIVO — emite CFDI REALES ante el SAT. Necesita el CSD real cargado y el token de producción del PAC en el servidor.'
                    : 'Pruebas (sandbox) — no emite CFDI reales.'}
                </p>
              </div>
              <select value={form.timbradoAmbiente}
                onChange={(e) => setForm({ ...form, timbradoAmbiente: e.target.value })}
                className="border rounded-lg px-3 py-1.5 text-sm shrink-0">
                <option value="PRUEBAS">Pruebas</option>
                <option value="PRODUCCION">Producción (en vivo)</option>
              </select>
            </div>
            {form.timbradoAmbiente === 'PRODUCCION' && company.timbrado_ambiente !== 'PRODUCCION' && (
              <p className="text-[11px] text-rose-700 mt-1.5 flex items-center gap-1">
                <AlertTriangle size={12} /> Al guardar, esta empresa emitirá comprobantes fiscales REALES. Confirma que su CSD real está cargado.
              </p>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 p-5 border-t border-gray-200 bg-slate-50 sticky bottom-0">
          <button type="button" onClick={onClose} disabled={busy}
            className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-white disabled:opacity-50">
            Cancelar
          </button>
          <button type="submit" disabled={busy}
            className="flex items-center gap-2 px-5 py-2 rounded-lg text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 font-semibold">
            {busy ? <Loader2 size={16} className="animate-spin"/> : <Save size={16}/>}
            {busy ? 'Guardando…' : 'Guardar cambios'}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ─────────────── Modal: reiniciar contabilidad (conserva XML) ─────────────── */

function ResetContabModal({ company, onClose, onDone }: {
  company: any; onClose: () => void; onDone: () => void;
}) {
  const [rfcInput, setRfcInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resultado, setResultado] = useState('');
  const rfcOk = rfcInput.trim().toUpperCase() === String(company.rfc).toUpperCase();

  const ejecutar = async () => {
    setError('');
    if (!rfcOk) { setError(`El RFC no coincide. Debe ser exactamente "${company.rfc}".`); return; }
    setBusy(true);
    try {
      const r: any = await api.adminReiniciarContabilidad(company.id, company.rfc);
      setResultado(r.message || 'Contabilidad reiniciada.');
    } catch (e: any) { setError(e.response?.data?.message || e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-lg">
        <div className="flex items-center justify-between p-5 border-b bg-amber-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-amber-200 rounded-lg flex items-center justify-center"><Eraser className="text-amber-700" size={20}/></div>
            <div>
              <h2 className="font-bold text-amber-900">Reiniciar contabilidad</h2>
              <p className="text-xs text-amber-700">{company.business_name} — {company.rfc}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-amber-100 rounded"><X size={20}/></button>
        </div>
        <div className="p-5 space-y-3">
          {resultado ? (
            <>
              <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded p-3">{resultado}</p>
              <p className="text-sm text-gray-600">
                Ya puedes importar el <b>catálogo</b> y luego el <b>libro diario</b> en
                Contabilidad → Importar respaldo.
              </p>
              <div className="flex justify-end"><button onClick={onDone} className="bg-primary text-white px-4 py-2 rounded-lg">Cerrar</button></div>
            </>
          ) : (
            <>
              <p className="text-sm text-gray-700">
                Esto <b>borra</b> el catálogo de cuentas, las pólizas y los saldos de esta empresa, pero
                <b> conserva los XML</b> (el respaldo del SAT) y las asignaciones por ClaveProdServ. Sirve para
                re-importar un catálogo y un libro diario limpios cuando los saldos no cuadran.
              </p>
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
                Es <b>irreversible</b>. Ten a la mano tus respaldos de catálogo y libro diario.
              </p>
              <label className="block text-sm">
                <span className="text-gray-600">Escribe el RFC <b className="font-mono">{company.rfc}</b> para confirmar:</span>
                <input value={rfcInput} onChange={(e)=>setRfcInput(e.target.value.toUpperCase())}
                  className="input mt-1 font-mono" placeholder={company.rfc} />
              </label>
              {error && <p className="text-sm text-rose-700">{error}</p>}
              <div className="flex justify-end gap-2">
                <button onClick={onClose} className="px-4 py-2 rounded-lg border text-gray-600">Cancelar</button>
                <button onClick={ejecutar} disabled={!rfcOk || busy}
                  className="bg-amber-600 text-white px-4 py-2 rounded-lg hover:bg-amber-700 disabled:opacity-50 flex items-center gap-1.5">
                  {busy ? <Loader2 size={15} className="animate-spin"/> : <Eraser size={15}/>} {busy ? 'Reiniciando…' : 'Reiniciar contabilidad'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─────────────── Modal: eliminar empresa completa (2 pasos) ─────────────── */

function DangerDeleteModal({
  company, onClose, onDone,
}: {
  company: any;
  onClose: () => void;
  onDone: () => void;
}) {
  // Paso 1: preview + escribir RFC. Paso 2: escribir "ELIMINAR".
  const [step, setStep] = useState<1 | 2>(1);
  const [rfcInput, setRfcInput] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [preview, setPreview] = useState<Record<string, number> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const rfcOk = rfcInput.trim().toUpperCase() === String(company.rfc).toUpperCase();
  const eliminarOk = confirmText.trim().toUpperCase() === 'ELIMINAR';

  // Al abrir el modal, dispara un dryRun para mostrar qué se va a borrar.
  useEffect(() => {
    (async () => {
      try {
        const r = await api.adminFullDeleteCompanyDryRun(company.id, company.rfc);
        setPreview(r.data?.would_delete || null);
      } catch (e: any) {
        // Si el dryRun falla es porque el confirmRfc que le mandé es incorrecto;
        // dejamos el preview vacío pero el usuario aún puede continuar (el
        // borrado real vuelve a validar server-side).
        setError(e.response?.data?.message || e.message);
      }
    })();
  }, [company.id, company.rfc]);

  const goToStep2 = () => {
    setError('');
    if (!rfcOk) {
      setError(`El RFC no coincide. Debe ser exactamente "${company.rfc}".`);
      return;
    }
    setStep(2);
  };

  const executeDelete = async () => {
    setError('');
    if (!eliminarOk) {
      setError('Escribe la palabra "ELIMINAR" (en mayúsculas) para confirmar.');
      return;
    }
    setBusy(true);
    try {
      await api.adminFullDeleteCompany(company.id, {
        confirmRfc: company.rfc,
        confirmText: 'ELIMINAR',
      });
      alert(
        `Empresa ${company.rfc} eliminada por completo.\n\n` +
        `Los usuarios, CSD, facturas, pagos, NC, clientes y productos ` +
        `fueron borrados. El RFC queda libre para re-registrarse.`
      );
      onDone();
    } catch (e: any) {
      setError(e.response?.data?.message || e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-lg">
        <div className="flex items-center justify-between p-5 border-b border-gray-200 bg-rose-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-rose-200 rounded-lg flex items-center justify-center">
              <AlertTriangle className="text-rose-700" size={20}/>
            </div>
            <div>
              <h2 className="font-bold text-rose-900">Eliminar empresa completa</h2>
              <p className="text-xs text-rose-700">
                {company.business_name} — {company.rfc}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-rose-100 rounded"><X size={20}/></button>
        </div>

        <div className="p-5 space-y-4">
          {/* Indicador de paso */}
          <div className="flex items-center justify-center gap-3 text-xs">
            <span className={`px-3 py-1 rounded-full font-semibold ${step === 1 ? 'bg-rose-600 text-white' : 'bg-emerald-100 text-emerald-800 border border-emerald-300'}`}>
              {step === 1 ? '1' : '✓'} Identificar
            </span>
            <span className="w-8 h-px bg-gray-300"></span>
            <span className={`px-3 py-1 rounded-full font-semibold ${step === 2 ? 'bg-rose-600 text-white' : 'bg-gray-100 text-gray-500'}`}>
              2 Confirmar
            </span>
          </div>

          {/* Preview de lo que se borrará */}
          {preview && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
              <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-2">
                Se eliminarán
              </p>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                <span className="text-slate-600">Facturas</span>            <span className="text-right font-mono font-semibold">{preview.invoices}</span>
                <span className="text-slate-600">Items de factura</span>    <span className="text-right font-mono font-semibold">{preview.invoice_items}</span>
                <span className="text-slate-600">Pagos</span>               <span className="text-right font-mono font-semibold">{preview.payments}</span>
                <span className="text-slate-600">Notas de crédito</span>    <span className="text-right font-mono font-semibold">{preview.credit_notes}</span>
                <span className="text-slate-600">Clientes</span>            <span className="text-right font-mono font-semibold">{preview.customers}</span>
                <span className="text-slate-600">Productos</span>           <span className="text-right font-mono font-semibold">{preview.products}</span>
                <span className="text-slate-600">Usuarios</span>            <span className="text-right font-mono font-semibold">{preview.users}</span>
                <span className="text-slate-900 font-semibold pt-1 border-t border-slate-200">Empresa (registro)</span>
                <span className="text-right font-mono font-bold pt-1 border-t border-slate-200">1</span>
              </div>
              <p className="text-[11px] text-slate-500 italic mt-3">
                Incluye CSD (.cer + .key cifrados), logo, config de plan y bitácora asociada.
              </p>
            </div>
          )}

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded text-sm">
              {error}
            </div>
          )}

          {step === 1 && (
            <>
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
                <p className="text-xs text-amber-900">
                  <b>Esta operación es irreversible.</b> Escribe el RFC exacto de la empresa
                  para pasar al segundo paso de confirmación.
                </p>
              </div>
              <label className="block">
                <span className="text-sm font-medium text-gray-700 block mb-1">
                  RFC de la empresa
                </span>
                <input
                  value={rfcInput}
                  onChange={(e) => setRfcInput(e.target.value.toUpperCase())}
                  placeholder={company.rfc}
                  className="w-full border border-slate-300 rounded px-3 py-2 font-mono text-sm uppercase focus:ring-2 focus:ring-rose-500 focus:border-rose-500"
                />
                <p className={`text-xs mt-1 ${rfcOk ? 'text-emerald-600' : 'text-slate-400'}`}>
                  {rfcOk ? '✓ RFC correcto' : `Debe ser exactamente ${company.rfc}`}
                </p>
              </label>
            </>
          )}

          {step === 2 && (
            <>
              <div className="bg-rose-50 border-2 border-rose-300 rounded-lg p-4">
                <p className="text-sm text-rose-900 font-semibold mb-1">
                  Último paso — confirmación final
                </p>
                <p className="text-xs text-rose-800">
                  Escribe la palabra <b className="font-mono">ELIMINAR</b> (en mayúsculas)
                  para ejecutar el borrado definitivo. No hay Papelera; los datos NO se
                  pueden recuperar después.
                </p>
              </div>
              <label className="block">
                <span className="text-sm font-medium text-gray-700 block mb-1">
                  Escribe: ELIMINAR
                </span>
                <input
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value.toUpperCase())}
                  placeholder="ELIMINAR"
                  className="w-full border border-slate-300 rounded px-3 py-2 font-mono text-sm uppercase focus:ring-2 focus:ring-rose-500 focus:border-rose-500"
                />
              </label>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 p-5 border-t border-gray-200 bg-slate-50">
          {step === 2 && (
            <button
              onClick={() => setStep(1)}
              disabled={busy}
              className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-white disabled:opacity-50"
            >
              ← Atrás
            </button>
          )}
          <button
            onClick={onClose}
            disabled={busy}
            className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-white disabled:opacity-50"
          >
            Cancelar
          </button>
          {step === 1 ? (
            <button
              onClick={goToStep2}
              disabled={!rfcOk}
              className="px-5 py-2 rounded-lg text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed font-semibold"
            >
              Continuar →
            </button>
          ) : (
            <button
              onClick={executeDelete}
              disabled={busy || !eliminarOk}
              className="flex items-center gap-2 px-5 py-2 rounded-lg text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 disabled:cursor-not-allowed font-semibold"
            >
              {busy ? <Loader2 size={16} className="animate-spin"/> : <AlertTriangle size={16}/>}
              {busy ? 'Eliminando…' : 'Eliminar definitivamente'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─────────────── Modal: Resetear claves de acceso ───────────────
   Reemplaza en el renglón al antiguo botón de "Cargar CSD" (la carga del CSD
   sigue disponible desde Editar empresa → Cargar CSD). Lista los usuarios de la
   empresa y resetea la contraseña de quien elijas: genera una temporal y fuerza
   el cambio en el próximo login (POST /admin/users/:id/reset-password). Útil
   cuando un responsable deja el puesto o se le olvidó la clave. */
function ResetAccessModal({ company, onClose }: { company: any; onClose: () => void }) {
  const usersQ = useQuery({
    queryKey: ['admin-company-users', company.id],
    queryFn: () => api.adminListUsers({ companyId: company.id }),
  });
  const users: any[] = (usersQ.data as any)?.data?.users || [];
  const [busyId, setBusyId] = useState<string | null>(null);
  const [result, setResult] = useState<{ email: string; temp: string } | null>(null);
  const [error, setError] = useState('');

  const resetear = async (u: any) => {
    if (!await confirmar(`¿Resetear la contraseña de ${u.email}?\n\nSe genera una contraseña temporal y se le pedirá cambiarla al iniciar sesión.`)) return;
    setBusyId(u.id); setError(''); setResult(null);
    try {
      const r: any = await api.adminResetPassword(u.id);
      const d = r?.data ?? r;
      setResult({ email: d.email || u.email, temp: d.temporary_password });
    } catch (e: any) {
      setError(e?.response?.data?.message || e.message);
    } finally { setBusyId(null); }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b sticky top-0 bg-white z-10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-amber-100 rounded-lg flex items-center justify-center">
              <KeyRound className="text-amber-700" size={20}/>
            </div>
            <div>
              <h2 className="font-bold text-gray-900">Resetear claves de acceso</h2>
              <p className="text-xs text-gray-500 font-mono">{company.rfc} · {company.business_name}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded"><X size={20}/></button>
        </div>

        <div className="p-5 space-y-3">
          {error && <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded text-sm">{error}</div>}

          {result && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3">
              <p className="text-sm font-semibold text-emerald-900">Contraseña temporal generada</p>
              <p className="text-xs text-emerald-800 mt-1 font-mono">{result.email}</p>
              <p className="font-mono text-lg font-bold text-emerald-900 bg-white border border-emerald-200 rounded px-3 py-1.5 mt-1 select-all">{result.temp}</p>
              <p className="text-[11px] text-emerald-700 mt-1">Compártela al usuario. Al iniciar sesión se le pedirá cambiarla.</p>
            </div>
          )}

          <p className="text-xs text-gray-500">
            Elige a quién resetearle la contraseña. Se genera una temporal y se fuerza el cambio en el primer login.
          </p>

          {usersQ.isLoading ? (
            <p className="text-sm text-gray-500">Cargando usuarios…</p>
          ) : users.length === 0 ? (
            <p className="text-sm text-gray-400 italic">Esta empresa no tiene usuarios.</p>
          ) : (
            <ul className="divide-y border rounded-lg">
              {users.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-900 truncate">{u.first_name} {u.last_name}</p>
                    <p className="text-xs text-gray-500 font-mono truncate">{u.email} · {u.role}</p>
                  </div>
                  <button onClick={() => resetear(u)} disabled={busyId === u.id}
                    className="inline-flex items-center gap-1.5 text-xs bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded disabled:opacity-50 shrink-0">
                    {busyId === u.id ? <Loader2 size={13} className="animate-spin"/> : <KeyRound size={13}/>} Resetear
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex justify-end gap-2 p-5 border-t">
          <button onClick={onClose} className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-gray-50">Cerrar</button>
        </div>
      </div>
    </div>
  );
}

/* ─────────────── Modal Nueva Empresa ─────────────── */

function CreateCompanyModal({ onClose, onDone }: any) {
  const [form, setForm] = useState({
    rfc:'', businessName:'', fiscalRegime:'', postalCode:'',
    street:'', extNumber:'', neighborhood:'', city:'', municipality:'', state:'',
    empresaCobroId:'',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [csfLoading, setCsfLoading] = useState(false);

  // Catálogo SAT de régimen fiscal para el combo (mismo que usan Clientes/Emisor).
  const { data: regimenes } = useQuery({ queryKey: ['catalog', 'regimenFiscal'], queryFn: () => api.getCatalog('regimenFiscal') });
  // Empresas emisoras del cobro (para asignar quién factura a este cliente nuevo).
  const { data: emisoresData } = useQuery({ queryKey: ['admin-emisores'], queryFn: () => api.adminListEmisores() });
  const emisores: any[] = (emisoresData as any)?.data?.emisores || [];

  /* Autollenado por código postal: reusa el resolvedor del catálogo SAT ya cargado
   * (el mismo de Carta Porte). Rellena estado, y ofrece colonias y municipios del CP
   * en combos (datalist) para dejar el domicilio 80-90% listo antes de pasar al usuario. */
  const [colonias, setColonias] = useState<Array<{ clave: string; descripcion: string }>>([]);
  const [municipios, setMunicipios] = useState<Array<{ clave: string; descripcion: string }>>([]);
  const [cpLoading, setCpLoading] = useState(false);
  const resolverCp = async (cpRaw: string) => {
    const cp = (cpRaw || '').trim();
    if (!/^\d{5}$/.test(cp)) { setColonias([]); setMunicipios([]); return; }
    setCpLoading(true);
    try {
      const d: any = await api.resolveCP(cp);
      setColonias(d.colonias || []);
      setMunicipios(d.municipios || []);
      setForm((f) => ({
        ...f,
        state: d.estadoDescripcion || f.state,
        // Una sola colonia → se elige sola; si hay varias, el combo las ofrece.
        neighborhood: (d.colonias?.length === 1 ? d.colonias[0].descripcion : f.neighborhood),
      }));
    } catch { /* CP fuera del catálogo: se deja la captura manual */ }
    finally { setCpLoading(false); }
  };

  // Aplica al formulario los datos de una CSF (venga de un PDF o de la e.firma).
  const aplicarCsf = (d: any) => {
    const cp = d.postalCode || d.cp || form.postalCode;
    setForm((f) => ({
      ...f,
      rfc: (d.rfc || f.rfc).toUpperCase(),
      businessName: (d.businessName || d.razonSocial || f.businessName).toUpperCase(),
      fiscalRegime: d.fiscalRegime || d.regimenFiscal || f.fiscalRegime,
      postalCode: cp,
    }));
    if (cp) resolverCp(cp);
  };

  // Lector de CIF por PDF: autollena RFC + razón + régimen + CP, y dispara el autollenado por CP.
  const handleReadCIF = async (file: File) => {
    setError(''); setCsfLoading(true);
    try {
      const r = await api.extractCSF(file);
      aplicarCsf(r.data || {});
    } catch (e: any) {
      setError(e.response?.data?.message || 'No se pudo leer el CIF. Verifica que sea un PDF de Constancia de Situación Fiscal SAT.');
    } finally { setCsfLoading(false); }
  };

  // Alta por e.firma: NEXO baja la CIF del SAT (vía SatGo) con la e.firma del cliente y autollena.
  const [efCer, setEfCer] = useState<File | null>(null);
  const [efKey, setEfKey] = useState<File | null>(null);
  const [efPwd, setEfPwd] = useState('');
  const [efLoading, setEfLoading] = useState(false);
  const handleCifPorEfirma = async () => {
    if (!efCer || !efKey || !efPwd) {
      setError('Para bajar la CIF con e.firma sube el .cer, el .key y la contraseña.');
      return;
    }
    setError(''); setEfLoading(true);
    try {
      const r = await api.adminCifPorEfirma(efCer, efKey, efPwd);
      aplicarCsf(r.data || {});
    } catch (e: any) {
      setError(e.response?.data?.message || 'No se pudo bajar la CIF con la e.firma. Revisa los archivos y la contraseña, y que SatGo esté configurado.');
    } finally { setEfLoading(false); }
  };

  /* Queda en true cuando la empresa SÍ se creó pero hay algo que decir: el
   * formulario deja de ofrecer "Crear" —reenviar daría RFC duplicado— y sólo
   * queda cerrar. */
  const [creada, setCreada] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      // Ya no hay paquetes: se manda solo la identidad fiscal + domicilio; el
      // cobro es por usuario (super admin → Facturación). El backend aplica sus
      // defaults de plan por compatibilidad.
      const r: any = await api.adminCreateCompany({
        rfc: form.rfc,
        businessName: form.businessName,
        fiscalRegime: form.fiscalRegime,
        postalCode: form.postalCode || undefined,
        street: form.street || undefined,
        extNumber: form.extNumber || undefined,
        neighborhood: form.neighborhood || undefined,
        city: form.city || undefined,
        municipality: form.municipality || undefined,
        state: form.state || undefined,
        empresaCobroId: form.empresaCobroId || undefined,
      });
      const aviso = (r?.data ?? r)?.aviso;
      if (aviso) { setError(aviso); setCreada(true); return; }
      onDone();
    } catch (e: any) {
      setError(e.response?.data?.message || e.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <form onSubmit={submit} className="bg-white rounded-lg shadow-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b">
          <h2 className="font-bold">Nueva empresa</h2>
          <button type="button" onClick={onClose} className="p-2 hover:bg-gray-100 rounded"><X size={20}/></button>
        </div>
        <div className="p-5 space-y-4">
          {error && <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded text-sm">{error}</div>}

          {/* ─── Lector de CIF: por PDF o bajándola del SAT con la e.firma ─── */}
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 space-y-3">
            <div>
              <p className="text-sm font-semibold text-blue-900 mb-1 flex items-center gap-2">
                <ScanText size={16}/> Leer Constancia de Situación Fiscal (CIF)
              </p>
              <p className="text-xs text-blue-700 mb-2">
                Sube el PDF de la CSF del SAT y autollenamos RFC, razón social, régimen, CP y domicilio.
              </p>
              <label className="inline-flex items-center gap-2 cursor-pointer bg-white border border-blue-300 rounded px-3 py-1.5 hover:bg-blue-100 text-sm">
                <Upload size={14}/> {csfLoading ? 'Leyendo PDF…' : 'Seleccionar PDF'}
                <input type="file" accept="application/pdf,.pdf" className="hidden"
                  disabled={csfLoading}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) handleReadCIF(f); }}/>
              </label>
            </div>

            {/* …o que NEXO baje la CIF del SAT con la e.firma del cliente (vía SatGo) */}
            <div className="border-t border-blue-200 pt-3">
              <p className="text-sm font-semibold text-blue-900 mb-1 flex items-center gap-2">
                <KeyRound size={16}/> …o bájala del SAT con la e.firma
              </p>
              <p className="text-xs text-blue-700 mb-2">
                Sube la e.firma del cliente y NEXO descarga su CIF del SAT y autollena. La e.firma sólo se usa para esta consulta; <b>no se guarda</b>.
              </p>
              <div className="grid grid-cols-2 gap-2 mb-2">
                <label className="inline-flex items-center gap-2 cursor-pointer bg-white border border-blue-300 rounded px-3 py-1.5 hover:bg-blue-100 text-xs overflow-hidden">
                  <Upload size={13} className="shrink-0"/> <span className="truncate">{efCer ? `✓ ${efCer.name}` : 'Archivo .cer'}</span>
                  <input type="file" accept=".cer" className="hidden"
                    onChange={(e) => setEfCer(e.target.files?.[0] || null)}/>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer bg-white border border-blue-300 rounded px-3 py-1.5 hover:bg-blue-100 text-xs overflow-hidden">
                  <Upload size={13} className="shrink-0"/> <span className="truncate">{efKey ? `✓ ${efKey.name}` : 'Archivo .key'}</span>
                  <input type="file" accept=".key" className="hidden"
                    onChange={(e) => setEfKey(e.target.files?.[0] || null)}/>
                </label>
              </div>
              <input type="password" placeholder="Contraseña de la e.firma" value={efPwd}
                onChange={(e) => setEfPwd(e.target.value)} autoComplete="off"
                className="w-full border border-blue-300 rounded px-3 py-1.5 text-sm mb-2"/>
              <button type="button" onClick={handleCifPorEfirma} disabled={efLoading}
                className="inline-flex items-center gap-2 bg-blue-600 text-white rounded px-3 py-1.5 text-sm hover:bg-blue-700 disabled:opacity-50">
                <KeyRound size={14}/> {efLoading ? 'Bajando CIF del SAT…' : 'Bajar CIF con e.firma'}
              </button>
            </div>
          </div>

          {/* ─── Datos fiscales (llenados a mano o por CIF) ─── */}
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="text-sm font-medium block mb-1">RFC *</span>
              <input required className="input w-full font-mono uppercase" maxLength={13}
                value={form.rfc} onChange={(e)=>setForm({...form,rfc:e.target.value.toUpperCase()})}/></label>
            <label className="block"><span className="text-sm font-medium block mb-1">Régimen fiscal *</span>
              <select required className="input w-full" value={form.fiscalRegime}
                onChange={(e)=>setForm({...form,fiscalRegime:e.target.value})}>
                <option value="">— seleccionar —</option>
                {regimenes?.data?.entries?.map((rg: any) => (
                  <option key={rg.catalog_key} value={rg.catalog_key}>{rg.catalog_key} — {rg.description}</option>
                ))}
              </select></label>
          </div>
          <label className="block"><span className="text-sm font-medium block mb-1">Razón social *</span>
            <input required className="input w-full uppercase" value={form.businessName}
              onChange={(e)=>setForm({...form,businessName:e.target.value.toUpperCase()})}/></label>

          {/* ─── Domicilio fiscal (autollenado por CP) ─── */}
          <div className="border-t pt-3">
            <p className="text-sm font-semibold text-gray-700 mb-2">Domicilio fiscal</p>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-sm font-medium block mb-1">Código postal</span>
                <div className="relative">
                  <input className="input w-full" maxLength={5} value={form.postalCode}
                    onChange={(e)=>{ const v=e.target.value.replace(/\D/g,'').slice(0,5); setForm({...form,postalCode:v}); if (v.length===5) resolverCp(v); }}
                    placeholder="20000"/>
                  {cpLoading && <Loader2 size={14} className="animate-spin absolute right-2 top-1/2 -translate-y-1/2 text-gray-400"/>}
                </div>
                <span className="text-[11px] text-gray-500">Al teclear 5 dígitos se rellena estado, municipio y colonia.</span>
              </label>
              <label className="block"><span className="text-sm font-medium block mb-1">Estado</span>
                <input className="input w-full" value={form.state}
                  onChange={(e)=>setForm({...form,state:e.target.value})}/></label>
              <label className="block"><span className="text-sm font-medium block mb-1">Municipio / Alcaldía</span>
                <ComboBuscable libre textoElegido={(v) => v} placeholder="Municipio / alcaldía"
                  opciones={municipios.map((m: any) => ({ valor: m.descripcion, etiqueta: m.descripcion }))}
                  value={form.municipality}
                  onChange={(v)=>setForm({...form,municipality:v})}/></label>
              <label className="block"><span className="text-sm font-medium block mb-1">Colonia</span>
                <ComboBuscable libre textoElegido={(v) => v} placeholder="Colonia"
                  opciones={colonias.map((c: any) => ({ valor: c.descripcion, etiqueta: c.descripcion }))}
                  value={form.neighborhood}
                  onChange={(v)=>setForm({...form,neighborhood:v})}/></label>
              <label className="block"><span className="text-sm font-medium block mb-1">Calle</span>
                <input className="input w-full" value={form.street}
                  onChange={(e)=>setForm({...form,street:e.target.value})}/></label>
              <label className="block"><span className="text-sm font-medium block mb-1">Número exterior</span>
                <input className="input w-full" value={form.extNumber}
                  onChange={(e)=>setForm({...form,extNumber:e.target.value})}/></label>
            </div>
          </div>

          {/* ─── Empresa que factura el cobro (emisor del servicio) ─── */}
          {emisores.length > 0 && (
            <div className="border-t pt-3">
              <label className="block">
                <span className="text-sm font-medium block mb-1">Empresa que factura el cobro <span className="font-normal text-gray-400">(quién le factura el servicio a este cliente)</span></span>
                <select className="input w-full" value={form.empresaCobroId}
                  onChange={(e)=>setForm({...form,empresaCobroId:e.target.value})}>
                  <option value="">— elegir emisor —</option>
                  {emisores.map((em) => <option key={em.id} value={em.id}>{em.rfc} · {em.business_name}{em.has_csd ? '' : ' (sin CSD)'}</option>)}
                </select>
              </label>
            </div>
          )}
        </div>
        <div className="flex gap-3 p-5 border-t">
          <button type="button" onClick={creada ? onDone : onClose} className="flex-1 px-4 py-2 border rounded-lg hover:bg-gray-50">
            {creada ? 'Cerrar' : 'Cancelar'}
          </button>
          {/* Con la empresa ya creada no se ofrece crear de nuevo: el segundo
              intento chocaría contra el RFC duplicado y el mensaje real —el de
              la cortesía— se perdería detrás de ese error. */}
          <button type="submit" disabled={busy || creada}
            className={`flex-1 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50 ${creada ? 'hidden' : ''}`}>
            {busy?'Creando…':'Crear empresa'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Renglón de la ficha del certificado. `bad` lo pinta en rojo con su motivo. */
function CertRow({ label, value, mono, bad, note }: {
  label: string; value: string; mono?: boolean; bad?: boolean; note?: string;
}) {
  return (
    <div className="px-3 py-2 flex items-start justify-between gap-3">
      <span className="text-gray-500 shrink-0">{label}</span>
      <span className="text-right">
        <span className={`${mono ? 'font-mono' : ''} ${bad ? 'text-red-600 font-semibold' : 'text-gray-800'}`}>
          {value}
        </span>
        {note && <span className="block text-[11px] text-red-600 mt-0.5">{note}</span>}
      </span>
    </div>
  );
}

/**
 * Modal de carga de CSD con LECTURA AUTOMÁTICA del certificado.
 *
 * Al elegir el .cer se llama a /csd/inspect y se llenan solos el No. de
 * certificado y la vigencia. Motivo: son 20 dígitos y dos fechas que estaban
 * a mano; un dígito mal no se nota hasta que el SAT rechaza el timbrado.
 *
 * Aclaración que conviene tener escrita porque se pregunta seguido: la
 * vigencia NO viene en el .key. El .key es solo la llave privada cifrada, sin
 * metadatos. Número, vigencia, RFC y razón social viven todos en el .cer; el
 * .key sirve para comprobar que hace juego con el .cer y que la contraseña es
 * la correcta ANTES de guardar.
 */
function CSDUploadModal({ company, onClose, onDone }: any) {
  const [form, setForm] = useState({ noCertificado:'', keyPassword:'', validFrom:'', validTo:'' });
  const [cerFile, setCerFile] = useState<File|null>(null);
  const [keyFile, setKeyFile] = useState<File|null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [cert, setCert] = useState<any|null>(null);      // resultado de /inspect
  const [reading, setReading] = useState(false);

  async function fileToB64(f: File): Promise<string> {
    const buf = new Uint8Array(await f.arrayBuffer());
    let s = ''; for (let i=0;i<buf.length;i++) s += String.fromCharCode(buf[i]);
    return btoa(s);
  }

  /** Lee el .cer (y valida el .key si ya hay archivo + password). */
  async function inspect(cer: File|null, key: File|null, pwd: string) {
    if (!cer) { setCert(null); return; }
    setReading(true); setError('');
    try {
      const r = await api.adminInspectCSD(company.id, {
        cerBase64: await fileToB64(cer),
        keyBase64: key && pwd ? await fileToB64(key) : undefined,
        keyPassword: key && pwd ? pwd : undefined,
      });
      const d: any = r.data;
      setCert(d);
      setForm(f => ({
        ...f,
        noCertificado: d.no_certificado || f.noCertificado,
        validFrom: (d.valid_from || '').slice(0, 10),
        validTo:   (d.valid_to   || '').slice(0, 10),
      }));
    } catch (e: any) {
      setCert(null);
      setError(e.response?.data?.message || e.message);
    } finally { setReading(false); }
  }

  const onCer = (f: File|null) => { setCerFile(f); inspect(f, keyFile, form.keyPassword); };
  const onKey = (f: File|null) => { setKeyFile(f); inspect(cerFile, f, form.keyPassword); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!cerFile || !keyFile) return setError('Selecciona los archivos .cer y .key');
    setBusy(true);
    try {
      await api.adminUploadCSD(company.id, {
        noCertificado: form.noCertificado,
        cerBase64: await fileToB64(cerFile),
        keyBase64: await fileToB64(keyFile),
        keyPassword: form.keyPassword,
        validFrom: form.validFrom || undefined,
        validTo:   form.validTo   || undefined,
      });
      onDone();
    } catch (e: any) { setError(e.response?.data?.message || e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <form onSubmit={submit} className="bg-white rounded-lg shadow-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b sticky top-0 bg-white">
          <div>
            <h2 className="font-bold">Cargar CSD</h2>
            <p className="text-xs text-gray-500">{company.rfc} · {company.business_name}</p>
          </div>
          <button type="button" onClick={onClose} className="p-2 hover:bg-gray-100 rounded"><X size={20}/></button>
        </div>
        <div className="p-5 space-y-3">
          {error && <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded text-sm">{error}</div>}
          <label className="block"><span className="text-sm font-medium block mb-1">Archivo .cer (público) *</span>
            <input required type="file" accept=".cer" onChange={(e)=>onCer(e.target.files?.[0]||null)}/>
            <span className="text-[11px] text-gray-500 block mt-1">
              Al elegirlo se leen solos el número de certificado y la vigencia.
            </span></label>
          <label className="block"><span className="text-sm font-medium block mb-1">Archivo .key (privado) *</span>
            <input required type="file" accept=".key" onChange={(e)=>onKey(e.target.files?.[0]||null)}/></label>
          <label className="block"><span className="text-sm font-medium block mb-1">Password del .key *</span>
            <input required type="password" className="input w-full"
              value={form.keyPassword}
              onChange={(e)=>setForm({...form,keyPassword:e.target.value})}
              onBlur={()=>inspect(cerFile, keyFile, form.keyPassword)}/>
            <span className="text-[11px] text-gray-500 block mt-1">
              Al salir del campo se comprueba que la .key corresponda al .cer.
            </span></label>

          {reading && (
            <div className="text-sm text-gray-500 border rounded px-3 py-2">Leyendo certificado…</div>
          )}

          {/* Lo que dice el certificado — el operador confirma leyendo, no tecleando */}
          {cert && (
            <div className="border rounded-lg divide-y text-sm">
              <div className="px-3 py-2 bg-slate-50 font-medium text-slate-700">
                Datos leídos del .cer
              </div>
              <CertRow label="Titular" value={cert.razon_social || '—'} />
              <CertRow
                label="RFC"
                value={cert.rfc || '—'}
                bad={!cert.rfc_matches}
                note={!cert.rfc_matches
                  ? `No coincide con la empresa (${cert.company_rfc}). El SAT rechazará el timbrado.`
                  : undefined}
              />
              <CertRow label="No. Certificado" value={cert.no_certificado} mono />
              <CertRow
                label="Vigencia"
                value={`${(cert.valid_from||'').slice(0,10)} → ${(cert.valid_to||'').slice(0,10)}`}
                bad={cert.expired || cert.not_yet_valid}
                note={cert.expired ? 'El certificado ya venció.'
                     : cert.not_yet_valid ? 'El certificado aún no entra en vigor.'
                     : undefined}
              />
              {cert.key_matches !== null && (
                <CertRow
                  label="Llave privada"
                  value={cert.key_matches ? 'Corresponde al .cer' : 'NO corresponde'}
                  bad={!cert.key_matches}
                  note={cert.key_error || undefined}
                />
              )}
            </div>
          )}

          <label className="block"><span className="text-sm font-medium block mb-1">No. Certificado (20 dígitos) *</span>
            <input required className="input w-full font-mono bg-slate-50" maxLength={20} pattern="\d{20}"
              value={form.noCertificado} onChange={(e)=>setForm({...form,noCertificado:e.target.value})}/></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="text-sm block mb-1">Vigente desde</span>
              <CampoFecha value={form.validFrom}
                onChange={(v)=>setForm({...form,validFrom:v})} /></label>
            <label className="block"><span className="text-sm block mb-1">Vigente hasta</span>
              <CampoFecha value={form.validTo}
                onChange={(v)=>setForm({...form,validTo:v})} /></label>
          </div>
          <p className="text-[11px] text-gray-500">
            Estos tres campos se llenan solos al leer el .cer. Se dejan editables por si
            alguna vez hay que corregirlos a mano.
          </p>

          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 px-3 py-2 rounded">
            El .key y su password se cifran con pgcrypto antes de almacenarse. Nunca se devuelven por API.
          </p>
        </div>
        <div className="flex gap-3 p-5 border-t">
          <button type="button" onClick={onClose} className="flex-1 px-4 py-2 border rounded-lg hover:bg-gray-50">Cancelar</button>
          <button type="submit" disabled={busy} className="flex-1 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50">
            {busy?'Subiendo…':'Cargar CSD'}
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * PAUSAR UNA EMPRESA QUE SE FUE.
 *
 * Pide el motivo, y no por formalismo: dentro de dos años, cuando toque
 * decidir si se borra, «pausada» a secas no dice si el cliente se fue, si
 * quebró o si fue un error de alguien.
 *
 * Dice en voz alta lo que va a pasar. Es una decisión reversible —por eso el
 * cuadro no es rojo— pero con consecuencias que se notan: deja de facturarse y
 * se paran las consultas al SAT.
 */
function PausarModal({ company, onClose, onDone }: { company: any; onClose: () => void; onDone: () => void }) {
  const [motivo, setMotivo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const guardar = async () => {
    if (motivo.trim().length < 3) { setError('Escribe por qué se pausa.'); return; }
    setBusy(true); setError('');
    try {
      const r: any = await api.adminPausarEmpresa(company.id, motivo.trim());
      if (r?.data?.ok === false) { setError(r.data.motivo || 'No se pudo pausar.'); return; }
      onDone();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo pausar.');
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-5">
        <div className="flex items-start gap-3 mb-3">
          <div className="w-10 h-10 bg-slate-200 rounded-lg flex items-center justify-center shrink-0">
            <PauseCircle className="text-slate-700" size={20}/>
          </div>
          <div>
            <h3 className="font-semibold text-gray-900">Pausar {company.rfc}</h3>
            <p className="text-xs text-gray-500">{company.business_name}</p>
          </div>
          <button onClick={onClose} className="ml-auto text-gray-400 hover:text-gray-700"><X size={18}/></button>
        </div>

        {/* QUE PASA Y QUE NO. Lo segundo importa tanto como lo primero: quien
            pausa necesita saber que NO esta borrando nada. */}
        <div className="rounded-lg border bg-slate-50 px-3 py-2 text-xs text-gray-700 mb-3">
          <p className="font-medium mb-1">Qué pasa al pausarla:</p>
          <ul className="list-disc ml-4 space-y-0.5">
            <li>Deja de facturársele.</li>
            <li>Se detienen los trabajos de fondo: SAT, auditoría, depreciación, correos.</li>
            <li>Su gente ya no puede entrar.</li>
          </ul>
          <p className="font-medium mt-2 mb-1">Qué NO pasa:</p>
          <ul className="list-disc ml-4 space-y-0.5">
            <li><strong>No se borra nada.</strong> Sus XML, pólizas y nóminas quedan enteros.</li>
            <li>Se puede reactivar de un clic si vuelve.</li>
            <li>A los dos años aparecerá en la lista de candidatas a baja definitiva,
                que <strong>no se ejecuta sola</strong>.</li>
          </ul>
        </div>

        <label className="block text-xs font-medium text-gray-700 mb-1">
          ¿Por qué se pausa? <span className="text-gray-400">(se lee dentro de dos años)</span>
        </label>
        <input
          value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter') guardar(); }}
          placeholder="Se cambió de despacho / dejó de operar / no renovó…"
          className="w-full rounded border border-gray-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none" />

        {error && <p className="mt-2 text-xs text-rose-600">{error}</p>}

        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 text-sm rounded border border-gray-300 hover:bg-gray-50">
            Cancelar
          </button>
          <button onClick={guardar} disabled={busy || motivo.trim().length < 3}
            className="px-3 py-1.5 text-sm rounded bg-slate-700 text-white hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5">
            {busy ? <Loader2 size={14} className="animate-spin"/> : <PauseCircle size={14}/>}
            {busy ? 'Pausando…' : 'Pausar esta empresa'}
          </button>
        </div>
      </div>
    </div>
  );
}
