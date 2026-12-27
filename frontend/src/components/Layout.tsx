/**
 * Main Layout Component
 * Sidebar + top bar + outlet de la página activa
 */

import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { GdmLogo } from './GdmLogo';
import {
  LogOut, PanelLeftClose, PanelLeftOpen, ChevronDown, ChevronRight,
  LayoutDashboard, Calculator, Receipt, ClipboardList, TrendingDown, TrendingUp,
  Banknote, Users, Coins, Scale, Truck, Download, MapPin, Shield, UserCog, Package,
  Factory, BarChart3, Store, BookOpen, BookText, AlertTriangle, AlertCircle,
  FileText, FileDown, FileUp, Wallet, HeartPulse, Settings, BookMarked, Building,
  Building2, Tags, Shuffle, Landmark, PenLine, CalendarClock, Calendar, Droplets,
  FolderDown,
  Search, Microscope, FolderOpen, Satellite, Mail, ScrollText, ArrowUpFromLine,
  ArrowDownToLine, ArrowRightLeft, CircleDot, ShoppingCart,
  Link2, CreditCard, DollarSign, Gift, Lock, Clock, X,
  type LucideIcon,
  Ruler, Warehouse, ChefHat, Wrench, Zap, Globe, Percent, Timer,
} from 'lucide-react';
import { usuarioVe, type ModuleKey } from '@/utils/permissions';
import {
  PANTALLAS, MENU_PRODUCCION, DE_OTROS_MENUS, type ClavePantalla,
} from '@/utils/pantallasProduccion';
import { useState, useCallback, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/store/auth';
import api from '@/services/api';
import { IssuerModal } from './IssuerModal';
import { navegadorSoportaCarpeta, nombreCarpeta, elegirCarpeta, olvidarCarpeta } from '@/utils/carpeta-descargas';
import { ForcePasswordChange } from './ForcePasswordChange';
import { ImpersonationBanner } from './ImpersonationBanner';
import { QueVersionEstoyViendo } from './QueVersionEstoyViendo';

/** Minutos de inactividad tras los cuales se cierra la sesión.
 *  300 (5 horas): sesiones largas de trabajo (captura, descargas del SAT) sin que
 *  se cierre a media jornada. OJO: para que las 5 h surtan efecto, el token de
 *  acceso debe durar al menos ese tiempo (JWT_EXPIRATION del backend ≥ 5 h; el
 *  default ya es 8 h). Si el token expira antes, la siguiente petición da 401 y
 *  cierra la sesión aunque el contador no haya llegado. */
const IDLE_MINUTES = 300;
/** Texto legible del plazo para los avisos (5 horas, no «300 minutos»). */
const IDLE_LABEL = IDLE_MINUTES % 60 === 0 ? `${IDLE_MINUTES / 60} hora${IDLE_MINUTES / 60 === 1 ? '' : 's'}` : `${IDLE_MINUTES} minutos`;

/** Cubre el contenido mientras una empresa nueva/sin operación no ha firmado el
 *  contrato. No es un error: es el SIGUIENTE PASO para continuar. */
function ContratoGate({ esAdmin, onFirmar, vencida = false }: { esAdmin: boolean; onFirmar: () => void; vencida?: boolean }) {
  return (
    <div className="max-w-xl mx-auto mt-10 bg-white rounded-xl shadow-lg border border-slate-200 p-8 text-center">
      <div className="mx-auto mb-4 w-14 h-14 rounded-full bg-sky-50 grid place-items-center">
        <ScrollText className="text-sky-600" size={28} />
      </div>
      <h2 className="text-2xl font-bold text-slate-900">{vencida ? 'Tu prueba terminó' : 'Activa tu empresa'}</h2>
      {esAdmin ? (
        <>
          <p className="text-slate-600 mt-3">
            {vencida
              ? <>Terminaron tus <b>72 horas de prueba</b>. Para seguir usando el sistema, firma el contrato de servicio con la <b>e.firma</b> de la empresa.</>
              : <>El <b>primer paso</b> es firmar el contrato de servicio y el manifiesto con la e.firma de la empresa. Hasta entonces los módulos permanecen bloqueados.</>}
          </p>
          <button
            onClick={onFirmar}
            className="mt-6 inline-flex items-center gap-2 bg-sky-600 hover:bg-sky-700 text-white px-6 py-3 rounded-lg font-semibold"
          >
            <ScrollText size={18} /> Ir a firmar el contrato
          </button>
          <p className="text-xs text-slate-400 mt-4">
            Al firmar se libera el catálogo de cuentas y los módulos de tu grupo de trabajo.
          </p>
        </>
      ) : (
        <p className="text-slate-600 mt-3">
          {vencida ? 'Terminó la prueba de 72 horas. ' : ''}El <b>administrador</b> de la empresa debe firmar el contrato de servicio para
          habilitar el sistema. En cuanto lo firme, podrás operar con tu grupo de trabajo.
        </p>
      )}
    </div>
  );
}

/** Modal para pedir una "demostración en línea" durante la prueba. */
function ModalDemo({ correoInicial, onCerrar }: { correoInicial?: string; onCerrar: () => void }) {
  const [contacto, setContacto] = useState('');
  const [telefono, setTelefono] = useState('');
  const [correo, setCorreo] = useState(correoInicial || '');
  const [mensaje, setMensaje] = useState('');
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(false);
  const [error, setError] = useState('');

  const enviar = async () => {
    setBusy(true); setError('');
    try { await api.solicitarDemo({ contacto, telefono, correo, mensaje }); setOk(true); }
    catch (e: any) { setError(e?.response?.data?.message || 'No se pudo enviar.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onCerrar}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <h3 className="font-semibold text-gray-900">Solicitar demostración en línea</h3>
          <button onClick={onCerrar} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>
        {ok ? (
          <div className="p-6 text-center">
            <p className="text-emerald-700 font-medium">¡Listo! Recibimos tu solicitud.</p>
            <p className="text-sm text-gray-500 mt-1">Te contactaremos para agendar la demostración.</p>
            <button onClick={onCerrar} className="mt-4 bg-primary text-white px-4 py-2 rounded-lg text-sm">Cerrar</button>
          </div>
        ) : (
          <div className="p-5 space-y-3">
            <p className="text-sm text-gray-600">Déjanos tus datos y te mostramos el sistema en una sesión en línea.</p>
            <label className="block"><span className="text-xs text-gray-600">Nombre de contacto</span>
              <input value={contacto} onChange={(e) => setContacto(e.target.value)} className="input w-full" /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block"><span className="text-xs text-gray-600">Teléfono</span>
                <input value={telefono} onChange={(e) => setTelefono(e.target.value)} className="input w-full" /></label>
              <label className="block"><span className="text-xs text-gray-600">Correo</span>
                <input value={correo} onChange={(e) => setCorreo(e.target.value)} className="input w-full" /></label>
            </div>
            <label className="block"><span className="text-xs text-gray-600">Mensaje (opcional)</span>
              <textarea value={mensaje} onChange={(e) => setMensaje(e.target.value)} rows={2} className="input w-full" /></label>
            {error && <p className="text-sm text-rose-700">{error}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button onClick={onCerrar} className="px-3 py-1.5 rounded-lg border text-sm text-gray-600 hover:bg-gray-50">Cancelar</button>
              <button onClick={enviar} disabled={busy} className="bg-primary text-white px-4 py-1.5 rounded-lg text-sm disabled:opacity-50">{busy ? 'Enviando…' : 'Enviar solicitud'}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Bloqueo por vencimiento de CSD/e.firma (≤5 días o vencido): no se trabaja hasta
 *  cargar los nuevos certificados. El CSD va por el modal del Emisor; la e.firma, en
 *  XML del SAT (ruta permitida mientras hay bloqueo). */
function VigenciaGate({ sellos, minDias, esAdmin, onCSD, onEfirma }: { sellos: any[]; minDias: number | null; esAdmin: boolean; onCSD: () => void; onEfirma: () => void }) {
  const vencido = (minDias ?? 0) < 0;
  return (
    <div className="max-w-xl mx-auto mt-10 bg-white rounded-xl shadow-lg border border-rose-200 p-8 text-center">
      <div className="mx-auto mb-4 w-14 h-14 rounded-full bg-rose-50 grid place-items-center"><Shield className="text-rose-600" size={28} /></div>
      <h2 className="text-2xl font-bold text-slate-900">{vencido ? 'Tus certificados vencieron' : 'Tus certificados están por vencer'}</h2>
      <p className="text-slate-600 mt-3">
        {vencido
          ? <>El sello (CSD) o la e.firma de tu empresa <b>ya vencieron</b>. Para seguir trabajando, carga los nuevos certificados.</>
          : <>Faltan <b>{minDias} día(s)</b> para que venza tu sello (CSD) o tu e.firma. Carga los nuevos para no detener tu operación.</>}
      </p>
      <ul className="text-sm text-left mt-4 bg-slate-50 border rounded-lg p-3 space-y-1 inline-block">
        {sellos.map((s: any, i: number) => (
          <li key={i} className="flex items-center gap-2">
            <span className={`w-1.5 h-1.5 rounded-full ${s.dias == null ? 'bg-gray-300' : s.dias <= 5 ? 'bg-rose-500' : s.dias <= 15 ? 'bg-amber-500' : 'bg-emerald-500'}`} />
            <span className="text-slate-700">{s.etiqueta}: {s.cargado ? (s.dias < 0 ? `venció el ${s.vigenciaHasta}` : `vence el ${s.vigenciaHasta} (${s.dias} d)`) : 'no cargado'}</span>
          </li>
        ))}
      </ul>
      {esAdmin ? (
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button onClick={onCSD} className="inline-flex items-center gap-2 bg-rose-600 hover:bg-rose-700 text-white px-5 py-2.5 rounded-lg font-semibold"><Shield size={16} /> Cargar CSD</button>
          <button onClick={onEfirma} className="inline-flex items-center gap-2 border-2 border-rose-300 text-rose-700 px-5 py-2.5 rounded-lg font-semibold">Cargar e.firma</button>
        </div>
      ) : (
        <p className="text-slate-600 mt-5">El <b>administrador</b> debe cargar los nuevos certificados para reactivar el sistema.</p>
      )}
    </div>
  );
}

/** Aviso de vencimiento próximo: AVISO (≤30, 1 vez por sesión) o DIARIO (≤15, 1 vez al día). */
function AvisoVigencias({ nivel, sellos, minDias, onIrCertificados }: { nivel: string; sellos: any[]; minDias: number | null; onIrCertificados: () => void }) {
  const clave = nivel === 'DIARIO' ? `nexo_vig_diario_${new Date().toISOString().slice(0, 10)}` : 'nexo_vig_aviso_sesion';
  const [visible, setVisible] = useState(() => {
    try { return nivel === 'DIARIO' ? localStorage.getItem(clave) !== '1' : sessionStorage.getItem(clave) !== '1'; } catch { return true; }
  });
  if (!visible) return null;
  const cerrar = () => {
    try { (nivel === 'DIARIO' ? localStorage : sessionStorage).setItem(clave, '1'); } catch { /* noop */ }
    setVisible(false);
  };
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md">
        <div className="flex items-center gap-2 px-5 py-3 border-b"><Clock size={18} className="text-amber-600" /><h3 className="font-semibold text-gray-900">Renovación de certificados</h3></div>
        <div className="p-5 space-y-3">
          <p className="text-sm text-gray-700">
            {minDias != null && minDias >= 0
              ? <>Faltan <b>{minDias} día(s)</b> para que venza tu sello (CSD) o tu e.firma. Renuévalos a tiempo para no detener tu facturación.</>
              : <>Tu sello (CSD) o e.firma están por vencer.</>}
          </p>
          <ul className="text-xs bg-gray-50 border rounded p-2 space-y-1">
            {sellos.filter((s: any) => s.cargado).map((s: any, i: number) => (
              <li key={i} className="text-gray-600">{s.etiqueta}: vence el <b>{s.vigenciaHasta}</b> ({s.dias} d)</li>
            ))}
          </ul>
          <div className="flex justify-end gap-2 pt-1">
            <button onClick={cerrar} className="px-3 py-1.5 rounded-lg border text-sm text-gray-600 hover:bg-gray-50">Entendido</button>
            <button onClick={() => { onIrCertificados(); cerrar(); }} className="bg-amber-600 text-white px-4 py-1.5 rounded-lg text-sm">Cargar certificados</button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [showIssuer, setShowIssuer] = useState(false);
  /* Carpeta de reportes: es ajuste DE ESTA MÁQUINA (y de este navegador), no de
   * la empresa ni del usuario — por eso vive aquí y no en «Datos de mi
   * empresa». El nombre se relee al montar porque el permiso puede haberse
   * revocado desde el navegador sin que la app se entere. */
  const [carpeta, setCarpeta] = useState<string | null>(null);
  useEffect(() => { void nombreCarpeta().then(setCarpeta); }, []);
  const { user, logout } = useAuthStore();
  const navigate = useNavigate();
  const location = useLocation();

  /* Mensajes sin leer, para el número del menú.
   *
   * Cada minuto y no en vivo: un recado interno no es una notificación de chat,
   * y abrir un websocket por un número que cambia tres veces al día costaría
   * más de lo que resuelve. `refetchOnWindowFocus` cubre el caso real —vuelves
   * a la pestaña y ahí está. */
  const noLeidos = useQuery({
    queryKey: ['mensajes-no-leidos'],
    queryFn: () => api.getMensajesNoLeidos(),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    enabled: !!user,
  });
  const sinLeer = Number(noLeidos.data?.data?.noLeidos || 0);

  /* El nombre de la empresa activa, para saludar con ella y no con el correo. */
  const empresasQ = useQuery({
    queryKey: ['mis-empresas-header'],
    queryFn: () => api.misEmpresas(),
    enabled: !!user?.companyId,
    staleTime: 5 * 60 * 1000,
  });
  const empresaActivaRow = (empresasQ.data?.data as any[] | undefined)?.find((e) => e.id === user?.companyId);
  const nombreEmpresa: string | undefined = empresaActivaRow?.business_name;
  /* Módulos que la EMPRESA activa tiene habilitados (servicios contratados).
   * null/vacío = sin restricción (todos); el menú oculta los que no estén. */
  const empresaModulos: string[] | null = (empresaActivaRow?.modulos_habilitados?.length)
    ? empresaActivaRow.modulos_habilitados : null;

  /* Inquilino SÓLO de Comercio Electrónico: su usuario entra directo a la tienda
   * y NO ve el ERP fiscal (ni el tablero, ni el XML del SAT, ni las paredes de
   * contrato/vigencias, que no le aplican). Dos señales lo marcan: el grupo de
   * trabajo del usuario es ECOMMERCE, o la empresa tiene habilitado únicamente
   * 'ecommerce'. El SUPER_ADMIN nunca entra aquí: opera toda la plataforma. */
  const soloEcommerce =
    user?.role !== 'SUPER_ADMIN' &&
    ((user as any)?.workGroup === 'ECOMMERCE' ||
      (!!empresaModulos && empresaModulos.length === 1 && empresaModulos[0] === 'ecommerce'));

  /* ¿La empresa ya tiene catálogo contable? Sin él, en Contabilidad sólo se
     ofrece arrancar/importar (catálogo o respaldo); lo demás se desbloquea
     cuando ya hay catálogo. Se refresca al cambiar de empresa. */
  const contabEstadoQ = useQuery({
    queryKey: ['contab-estado', user?.companyId],
    queryFn: () => api.getEstadoContabilidad(),
    enabled: !!user?.companyId && user?.role !== 'SUPER_ADMIN',
    staleTime: 60 * 1000,
  });
  const contabLista = contabEstadoQ.data?.data?.activa !== false;   // undefined (cargando) = no recortar

  /* PASO 1 DEL ALTA: FIRMAR EL CONTRATO. En una empresa NUEVA / sin operación,
     hasta que el ADMIN firme el contrato + manifiesto no se habilita ningún
     módulo (solo se ofrece ir a la firma). Una empresa que YA opera —tiene
     facturas o catálogo contable— NO se bloquea (has_operation del backend).
     Se recorta el menú y se cubre el contenido con <ContratoGate>. */
  const contratoQ = useQuery({
    queryKey: ['contrato-estado', user?.companyId],
    queryFn: () => api.getContract(),
    enabled: !!user?.companyId && user?.role !== 'SUPER_ADMIN',
    staleTime: 60 * 1000,
  });
  const cEstado = contratoQ.data?.data as { signed?: boolean; has_operation?: boolean } | undefined;
  const debeeFirmarContrato =
    user?.role !== 'SUPER_ADMIN' && cEstado != null &&
    cEstado.signed === false && cEstado.has_operation === false;

  /* Onboarding de PRUEBA (72 h). PRUEBA_ACTIVA = explora con banner (NO se bloquea);
     PRUEBA_VENCIDA = se cubre el contenido para que firme. Los RFC exentos y las
     empresas que ya operan/firmaron salen como ACTIVA (sin banner ni bloqueo). */
  const onboardingQ = useQuery({
    queryKey: ['onboarding-estado', user?.companyId],
    queryFn: () => api.getOnboardingEstado(),
    enabled: !!user?.companyId && user?.role !== 'SUPER_ADMIN',
    staleTime: 60 * 1000,
  });
  const ob = onboardingQ.data?.data as { estado?: string; horasRestantes?: number } | undefined;
  const enPruebaActiva = ob?.estado === 'PRUEBA_ACTIVA';
  const pruebaVencida = ob?.estado === 'PRUEBA_VENCIDA';
  const horasRestantes = ob?.horasRestantes ?? null;
  // Se cubre el contenido/menú si venció la prueba o (empresa no-prueba sin firmar),
  // pero NUNCA durante la prueba activa (ahí se explora).
  // El inquilino de sólo-ecommerce no tiene obligaciones fiscales de NEXO
  // (contrato de facturación, prueba 72 h): no se le cubre el contenido.
  const bloquearContenido = !soloEcommerce && (pruebaVencida || (debeeFirmarContrato && !enPruebaActiva));
  const [showDemo, setShowDemo] = useState(false);

  /* Habilita la opción del checador en ESTE equipo sólo si la empresa ya está
     activa (firmada/de pago); en prueba o sin firmar se oculta (la lee Login). */
  useEffect(() => {
    if (!ob?.estado) return;   // super admin / sin dato → no tocar
    try {
      if (ob.estado === 'ACTIVA' && !debeeFirmarContrato) localStorage.setItem('nexo_checador_ok', '1');
      else localStorage.removeItem('nexo_checador_ok');
    } catch { /* noop */ }
  }, [ob?.estado, debeeFirmarContrato]);

  /* Vencimiento de SELLOS (CSD) y e.firma: AVISO ≤30, DIARIO ≤15, BLOQUEO ≤5. */
  const vigQ = useQuery({
    queryKey: ['vigencias-sellos', user?.companyId],
    queryFn: () => api.getVigencias(),
    enabled: !!user?.companyId && user?.role !== 'SUPER_ADMIN',
    staleTime: 10 * 60 * 1000,
  });
  const vig = vigQ.data?.data as { sellos?: any[]; minDias?: number | null; nivel?: string } | undefined;
  const nivelVig = vig?.nivel || 'OK';
  // Bloqueo por vencimiento: cubre el contenido salvo donde se cargan los certificados
  // (XML del SAT para la e.firma; el CSD se carga en el modal del Emisor, que va encima).
  // Igual con el vencimiento de sellos/e.firma: son certificados de facturación,
  // ajenos a una tienda en línea. No bloquean al inquilino de sólo-ecommerce.
  const bloquearVigencia = !soloEcommerce && nivelVig === 'BLOQUEO' && !location.pathname.startsWith('/xml-sat');

  /* Atajo de teclado: F8 abre la Póliza manual (captura contable rápida), como en
     la contabilidad de escritorio. Sólo si el usuario tiene Contabilidad y el
     contenido no está bloqueado (prueba vencida / vigencia). No aplica al
     inquilino de sólo-comercio. */
  useEffect(() => {
    if (soloEcommerce) return;
    const tieneContab = user?.role === 'SUPER_ADMIN'
      || (usuarioVe(user, 'contabilidad')
        && (!empresaModulos || empresaModulos.includes('contabilidad')));
    if (!tieneContab) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F8' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (bloquearContenido || bloquearVigencia) return;
      e.preventDefault();
      navigate('/contabilidad/poliza-manual');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [soloEcommerce, user?.role, user?.workGroup, user?.extraModules, user?.deniedModules, empresaModulos,
    bloquearContenido, bloquearVigencia, navigate]);

  const doLogout = useCallback(async (reason?: 'idle') => {
    try {
      await api.logout();
    } catch (error) {
      console.error('Logout error:', error);
    }
    logout();
    navigate('/login', { replace: true });
    if (reason === 'idle') {
      // Aviso tras redirigir — el usuario entiende por qué salió.
      setTimeout(() => {
        alert(`Tu sesión se cerró por ${IDLE_LABEL} de inactividad. Vuelve a iniciar sesión.`);
      }, 100);
    }
  }, [logout, navigate]);

  const handleLogout = () => doLogout();

  // Cierre automático por inactividad: DESACTIVADO a pedido del usuario
  // (2026-10-21). El sistema NO cierra la sesión solo; sólo se cierra cuando el
  // usuario pulsa «Salir» o cierra la pestaña. Para reactivarlo, restaurar la
  // llamada a useIdleTimeout con el tiempo deseado (ver git).

  return (
    <div className="flex flex-col h-screen bg-gray-100">
      <ImpersonationBanner />
    <div className="flex flex-1 overflow-hidden">
      {/* Sidebar — claro y moderno con acentos de color */}
      <aside
        className={`${
          sidebarOpen ? 'w-64' : 'w-20'
        } bg-white text-slate-700 transition-all duration-300 flex flex-col border-r border-slate-200 shadow-sm`}
      >
        {/* Header del sidebar */}
        <div className="flex items-center justify-between p-4 border-b border-slate-200">
          {sidebarOpen && (
            <div className="flex items-center gap-2.5">
              <GdmLogo size={40} />
              <div className="leading-tight">
                <h1 className="font-semibold text-sm text-slate-800 tracking-tight">{soloEcommerce ? 'Comercio Electrónico' : 'GDM NEXO'}</h1>
              </div>
            </div>
          )}
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            className="p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800 rounded-lg transition-colors"
            title={sidebarOpen ? 'Colapsar' : 'Expandir'}
          >
            {sidebarOpen ? <PanelLeftClose size={20} /> : <PanelLeftOpen size={20} />}
          </button>
        </div>

        {/* Navegación — scroll vertical propio: al abrir submenús largos
            (Contabilidad, Pólizas) las opciones ya no se pierden. */}
        <nav className="flex-1 min-h-0 overflow-y-auto p-3 space-y-1">
          {/* Operación diaria — SOLO para roles de empresa (no SUPER_ADMIN).
              El SUPER_ADMIN es operador de la plataforma; los módulos operativos
              pertenecen a cada empresa usuaria y aparecen cuando impersona. */}
          {user?.role !== 'SUPER_ADMIN' && (() => {
            // Grupo + módulos EXTRA − módulos QUITADOS: lo resuelve `usuarioVe`.
            /* Además del grupo/extra, la EMPRESA debe tener el módulo habilitado
             * (servicios contratados). 'dashboard' nunca se oculta (es la casa). */
            const show = (m: ModuleKey) =>
              // Inquilino de sólo-ecommerce: ÚNICAMENTE la tienda. Ni el tablero ni
              // el XML del SAT (que normalmente van siempre): aquí estorban.
              soloEcommerce ? m === 'ecommerce' :
              // Durante la prueba de 72 h ocultamos Comercio Electrónico: queremos
              // que el prospecto explore las soluciones fiscales/contables de NEXO,
              // no la tienda en línea. (Al inquilino de sólo-ecommerce no le aplica:
              // su rama es la de arriba.)
              !(enPruebaActiva && m === 'ecommerce')
              && usuarioVe(user, m)
              && (!empresaModulos || m === 'dashboard' || m === 'xml_reader' || empresaModulos.includes(m));
            const esAdmin = user?.role === 'ADMIN';   // aquí ya se excluyó SUPER_ADMIN
            // Cada entrada se muestra solo si el grupo de trabajo la permite.
            // El dashboard es común a todos.
            const emoji3D = navIcon;
            // Prueba vencida o empresa sin firmar: el menú muestra SOLO «Contrato»
            // (al ADMIN) o nada. Durante la prueba ACTIVA el menú queda completo.
            if (bloquearContenido) {
              return esAdmin
                ? <NavItem to="/contract" icon={emoji3D('📜')} accent="sky" label="Contrato" open={sidebarOpen} />
                : null;
            }
            return (
              <>
                {/* Orden solicitado (V2): 1 Dashboard, 2 Facturas, 3 Carta Porte,
                    4 Notas de Crédito, 5 Productos, 6 Lector de XML, 7 Reportes,
                    8 Contrato, y al final Datos de la Empresa. Iconos emoji 3D
                    con drop-shadow para look moderno. Usuarios queda oculto en
                    esta versión (V2 se enfoca en facturación + CP). */}
                {/* El dashboard ya no es de todos: el resumen del negocio
                    —ventas, saldos, línea de crédito— es información de la
                    dirección, no de quien captura. */}
                {show('dashboard') && <NavItem to="/dashboard"    icon={emoji3D('🏠')} accent="sky"     label="Dashboard"        open={sidebarOpen} />}
                {/* Punto de Venta va justo debajo del Dashboard: es la pantalla
                    que más veces se abre al día en un mostrador, y estaba hasta
                    abajo de la lista. Para el cajero es además la única. */}
                {show('pos')          && <NavItem to="/pos"          icon={emoji3D('🧮')} accent="rose"    label="Punto de Venta"   open={sidebarOpen} />}
                {/* Comercio Electrónico: módulo contratable aparte. La empresa que lo
                    tiene (modulos_habilitados=['ecommerce']) ve SÓLO esta entrada. */}
                {show('ecommerce')    && (
                  <NavGroup
                    to="/ecommerce"
                    icon={emoji3D('🛒')}
                    label="Comercio Electrónico"
                    accent="emerald"
                    open={sidebarOpen}
                    pathPrefix="/ecommerce"
                    children={[
                      { to: '/ecommerce',              icon: emoji3D('👁️'), label: 'Vista previa' },
                      { to: '/ecommerce/tiendas',      icon: emoji3D('🏪'), label: 'Tiendas' },
                      { to: '/ecommerce/catalogo',     icon: emoji3D('🌐'), label: 'Catálogo web' },
                      { to: '/ecommerce/productos',    icon: emoji3D('📦'), label: 'Productos' },
                      { to: '/ecommerce/inventario',   icon: emoji3D('🗃️'), label: 'Inventario' },
                      { to: '/ecommerce/pedidos',      icon: emoji3D('📋'), label: 'Pedidos' },
                      { to: '/ecommerce/cupones',      icon: emoji3D('🏷️'), label: 'Promociones' },
                      { to: '/ecommerce/compradores',  icon: emoji3D('👥'), label: 'Clientes web' },
                      { to: '/ecommerce/reportes',     icon: emoji3D('📊'), label: 'Reportes' },
                      /* Clientes (receptores del CFDI) y Datos del emisor SOLO
                       * para el inquilino de solo-ecommerce: el usuario de NEXO
                       * completo ya los tiene en Facturas -> Clientes y en el
                       * bloque «Datos de mi empresa» del pie del sidebar, y
                       * repetirlos aqui seria menu duplicado.
                       *
                       * Al de solo-ecommerce no le llegaba ninguno de los dos, y
                       * los necesita: cada pedido web genera un CFDI, con su
                       * receptor y con el CSD del emisor. */
                      ...(soloEcommerce ? [
                        { to: '/ecommerce/clientes', icon: emoji3D('🧾'), label: 'Clientes (facturación)' },
                        { to: '/ecommerce/emisor',   icon: emoji3D('🏛️'), label: 'Datos del emisor' },
                      ] : []),
                    ]}
                  />
                )}
                {/* FACTURAS COMO AGRUPADOR.
                     Facturas, notas de crédito, complementos de pago, clientes y
                     monedas son partes del MISMO ciclo: se factura, se corrige,
                     se cobra, y todo eso ocurre contra un cliente y en una
                     moneda. Sueltos, el menú se leía como una lista de pantallas
                     sin relación y había que recordar en cuál estaba cada cosa.
                     El grupo abre en Facturas, que es a donde se entra casi
                     siempre. */}
                {show('invoices')     && (
                  <NavGroup
                    to="/invoices"
                    icon={emoji3D('🧾')}
                    label="Facturas"
                    accent="amber"
                    open={sidebarOpen}
                    pathPrefix="/invoices"
                    children={[
                      { to: '/invoices',             icon: emoji3D('🧾'), label: 'Facturas' },
                      { to: '/invoices/cotizaciones', icon: emoji3D('📝'), label: 'Cotizaciones' },
                      { to: '/invoices/autofactura', icon: emoji3D('🌾'), label: 'Autofacturación' },
                      { to: '/invoices/cobranza-detallada', icon: emoji3D('📋'), label: 'Cobranza detallada' },
                      ...(show('credit_notes') ? [
                        { to: '/credit-notes',       icon: emoji3D('📉'), label: 'Notas de Crédito' },
                        { to: '/payments',           icon: emoji3D('💵'), label: 'Complementos de Pago' },
                      ] : []),
                      ...(show('customers') ? [
                        { to: '/customers',          icon: emoji3D('👥'), label: 'Clientes' },
                      ] : []),
                      ...(show('suppliers') ? [
                        { to: '/suppliers',          icon: emoji3D('🚚'), label: 'Proveedores' },
                      ] : []),
                      ...(show('exchange_rates') ? [
                        { to: '/tipos-de-cambio',      icon: emoji3D('🪙'), label: 'Tipos de cambio' },
                        { to: '/diferencia-cambiaria', icon: emoji3D('⚖️'), label: 'Diferencia cambiaria' },
                      ] : []),
                    ]}
                  />
                )}
                {/* Contabilidad necesita el catálogo de Clientes —para ligar el
                    tercero a su cuenta— pero NO el resto de Facturas. Cuando el
                    grupo trae 'customers' sin 'invoices', Clientes sale suelto. */}
                {show('customers') && !show('invoices') && (
                  <NavItem to="/customers" icon={emoji3D('👥')} accent="amber" label="Clientes" open={sidebarOpen} />
                )}
                {show('carta_porte') && (
                  <NavGroup
                    to="/carta-porte"
                    icon={emoji3D('🚚')}
                    label="Carta Porte"
                    accent="amber"
                    open={sidebarOpen}
                    pathPrefix="/carta-porte"
                    children={[
                      { to: '/carta-porte/lector-xml',   icon: emoji3D('📥'), label: 'Lector de XML' },
                      { to: '/carta-porte/lugares',      icon: emoji3D('📍'), label: 'Lugares frecuentes' },
                      { to: '/carta-porte/vehiculos',    icon: emoji3D('🚛'), label: 'Vehículos' },
                      { to: '/carta-porte/aseguradoras', icon: emoji3D('🛡️'), label: 'Aseguradoras' },
                      { to: '/carta-porte/operadores',   icon: emoji3D('👨‍✈️'), label: 'Operadores' },
                      { to: '/carta-porte/mercancias',   icon: emoji3D('📦'), label: 'Mercancías' },
                    ]}
                  />
                )}
                {/* Sin módulo de inventario no existe el grupo Almacén, y
                    Productos quedaría inalcanzable. Sólo en ese caso se muestra
                    suelto. */}
                {show('products') && !show('inventory') && (
                  <>
                    <NavItem to="/products" icon={emoji3D('📦')} accent="fuchsia" label="Productos" open={sidebarOpen} />
                    <NavItem to="/products/catalogo-web" icon={emoji3D('🌐')} accent="fuchsia" label="Catálogo web" open={sidebarOpen} />
                  </>
                )}
                {/* «Lector de XML» general se quitó del sidebar: el de Carta Porte
                    vive dentro de su menú, y a la lectura general de XML se llega
                    desde donde se necesita (p. ej. Nómina → Importar de un XML).
                    La ruta /xml-super-import sigue existiendo. */}
                {/* Inventarios, compras y tesorería — fusión ERP */}
                {show('inventory') && (
                  <NavGroup
                    to="/inventory"
                    icon={emoji3D('🏚️')}
                    label="Almacén"
                    accent="amber"
                    open={sidebarOpen}
                    pathPrefix="/inventory"
                    children={[
                      { to: '/inventory',        icon: emoji3D('📊'), label: 'Existencias' },
                      /* Productos vive aquí y no suelto: lo que se vende es lo
                       * que se almacena, y tenerlos separados obligaba a saltar
                       * de módulo para dar de alta algo y luego ver su
                       * existencia. */
                      ...(show('products') ? [
                        { to: '/products',       icon: emoji3D('📦'), label: 'Productos' },
                        /* El catálogo que se reparte por enlace. Cuelga de
                         * Productos porque es el catálogo de productos con
                         * fotos; lo que devuelve son cotizaciones. */
                        { to: '/products/catalogo-web', icon: emoji3D('🌐'), label: 'Catálogo web' },
                        /* Lo que el mostrador capturó de prisa y quedó con la
                         * clave genérica 01010101. Cuelga de Productos porque lo
                         * que se corrige es el producto, no la venta. */
                        { to: '/products/claves-sat', icon: emoji3D('🏷️'), label: 'Claves del SAT' },
                        /* Los cinco escalones de descuento de la casa. Cuelgan
                         * de Productos porque es la escalera del catálogo, pero
                         * quien los usa es la factura: ahí se eligen renglón
                         * por renglón. */
                        { to: '/products/descuentos', icon: emoji3D('🔖'), label: 'Descuentos N1-N5' },
                        /* Cuánto pesa una pieza, qué densidad tiene una resina,
                         * cuántas piezas trae un millar. La pantalla vive en
                         * Producción, pero el dato es DEL PRODUCTO y sirve igual
                         * sin fabricar nada: por eso también se llega desde aquí. */
                        { to: PANTALLAS.unidades.to, icon: emoji3D(PANTALLAS.unidades.icono), label: PANTALLAS.unidades.rotulo },
                      ] : []),
                      { to: '/warehouses',       icon: emoji3D('🏬'), label: 'Almacenes' },
                      { to: '/physical-counts',  icon: emoji3D('📋'), label: 'Inventario físico' },
                      { to: '/kardex',           icon: emoji3D('📒'), label: 'Kardex' },
                    ]}
                  />
                )}
                {/* PRODUCCIÓN.
                    Colgaba de Almacén, y ahí se perdía: son cinco pantallas de un
                    trabajo distinto al de guardar mercancía. Va después de
                    Almacén porque de ahí toma el material, y antes de Compras
                    porque lo que falte se pide.

                    Pide los MISMOS permisos que antes (Productos e Inventario): a
                    quien ya las veía no se le esconde nada por el cambio de lugar.

                    «Relacionado» son las pantallas de otros menús que producción
                    toca. La lista vive en `pantallasProduccion` porque es la misma
                    de la barra de enlaces que trae cada pantalla. */}
                {show('produccion') && (() => {
                  const hoja = (k: ClavePantalla) => ({
                    to: PANTALLAS[k].to, icon: emoji3D(PANTALLAS[k].icono), label: PANTALLAS[k].rotulo,
                  });
                  const relacionadas = DE_OTROS_MENUS.filter(
                    // Sin catálogo de cuentas, Contabilidad tampoco ofrece Activo fijo.
                    (k) => show(PANTALLAS[k].modulo) && (k !== 'activoFijo' || contabLista));
                  return (
                    <NavGroup
                      to={PANTALLAS.ordenes.to}
                      icon={emoji3D('🏭')}
                      label="Producción"
                      accent="amber"
                      open={sidebarOpen}
                      pathPrefix="/produccion"
                      children={[
                        ...MENU_PRODUCCION.map(hoja),
                        { icon: emoji3D('🔗'), label: 'Relacionado', children: relacionadas.map(hoja) },
                      ]}
                    />
                  );
                })()}
                {/* Compras y Proveedores comparten menú pero no grupo: tesorería
                    ve proveedores sin ver órdenes de compra, así que las hijas
                    se filtran una por una y el grupo aparece solo si queda alguna. */}
                {(() => {
                  const hijas = [
                    show('purchasing') && { to: '/faltantes', icon: emoji3D('🚨'), label: 'Faltantes' },
                    show('purchasing') && { to: '/purchase-orders', icon: emoji3D('📝'), label: 'Órdenes de compra' },
                    show('purchasing') && { to: '/compras/xml',     icon: emoji3D('📥'), label: 'Recibir XML' },
                    show('suppliers')  && { to: '/suppliers',       icon: emoji3D('🚚'), label: 'Proveedores' },
                  ].filter(Boolean) as Array<{ to: string; icon: JSX.Element; label: string }>;
                  if (hijas.length === 0) return null;
                  return (
                    <NavGroup
                      to={hijas[0].to}
                      icon={emoji3D('🛒')}
                      label="Compras"
                      accent="emerald"
                      open={sidebarOpen}
                      pathPrefix="/purchase-orders"
                      children={hijas}
                    />
                  );
                })()}
                {/* NÓMINA.
                    Va después de Compras y antes de Tesorería porque la nómina
                    es, en la práctica, el pago más grande del mes: se calcula
                    con la plantilla y termina de verse en el banco. */}
                {show('nomina') && (
                  <NavGroup
                    to="/nomina"
                    icon={emoji3D('👷')}
                    label="Nómina"
                    accent="violet"
                    open={sidebarOpen}
                    pathPrefix="/nomina"
                    children={[
                      { to: '/nomina',            icon: emoji3D('🏠'), label: 'Dashboard' },
                      { to: '/nomina/empleados',  icon: emoji3D('👥'), label: 'Empleados' },
                      /* El checador se contrata APARTE de la nómina. Colgaba de
                       * este grupo sin consultar su propio módulo, así que una
                       * empresa con nómina y sin checador veía la pantalla, la
                       * llenaba y el backend la rechazaba con «Esta empresa no
                       * tiene habilitado este módulo». Si no está contratado, no
                       * se ofrece. */
                      ...(show('checador')
                        ? [{ to: '/checador', icon: emoji3D('🗓️'), label: 'Checador · Asistencia' }]
                        : []),
                      { to: '/nomina/calculo',    icon: emoji3D('🧮'), label: 'Nómina' },
                      { to: '/nomina/cfdi',       icon: emoji3D('🧾'), label: 'CFDI' },
                      { to: '/nomina/revision',   icon: emoji3D('🔎'), label: 'Revisión' },
                      { to: '/nomina/imss',       icon: emoji3D('🏥'), label: 'IMSS · IDSE' },
                      { to: '/nomina/sua',        icon: emoji3D('📤'), label: 'SUA · Importación' },
                      { to: '/nomina/parametros', icon: emoji3D('⚙️'), label: 'Parámetros' },
                      { to: '/nomina/reportes',   icon: emoji3D('📊'), label: 'Reportes' },
                      { to: '/nomina/importar',   icon: emoji3D('📦'), label: 'Importar respaldo' },
                      { to: '/nomina/importar-respaldo', icon: emoji3D('🧾'), label: 'Recuperar XML (respaldo)' },
                    ]}
                  />
                )}
                {/* CONTABILIDAD.
                    Después de Nómina y antes de Tesorería: es donde caen las
                    cifras de todo lo anterior. Por ahora sólo el catálogo —las
                    pólizas y la balanza vienen en las siguientes fases. */}
                {show('contabilidad') && (
                  <NavGroup
                    to="/contabilidad/cuentas"
                    icon={emoji3D('📒')}
                    label="Contabilidad"
                    accent="amber"
                    open={sidebarOpen}
                    pathPrefix="/contabilidad"
                    /* Items ordenados alfabéticamente por etiqueta (petición del
                       usuario). Dos excepciones a propósito: el submenú "Pólizas"
                       conserva "Póliza manual" en primer lugar (petición previa
                       explícita) y "Reportes" conserva la secuencia natural de los
                       estados financieros; alfabetizar esos dos rompería un orden
                       que el usuario pidió o que tiene sentido contable. */
                    /* Empresa nueva sin catálogo: sólo se ofrece arrancar/importar
                       (catálogo o respaldo). Con catálogo, se desbloquea todo. */
                    children={!contabLista ? [
                      { to: '/contabilidad/cuentas',           icon: emoji3D('📚'), label: 'Catálogo de cuentas' },
                      { to: '/contabilidad/importar-contpaqi', icon: emoji3D('📦'), label: 'Importar respaldo' },
                    ] : [
                      { to: '/contabilidad/activo-fijo',   icon: emoji3D('🏗️'), label: 'Activo fijo · Depreciación' },
                      /* Auditoría: revisa lo timbrado contra lo contabilizado. La ruta es /auditoria. */
                      { to: '/auditoria', icon: emoji3D('🛡️'), label: 'Auditoría' },
                      /* Catálogo de cuentas: hub con pestañas (Catálogo, Asignación,
                         Auxiliar, Cambios de cuenta) — antes eran 4 entradas sueltas. */
                      { to: '/contabilidad/catalogo',       icon: emoji3D('📚'), label: 'Catálogo de cuentas' },
                      { to: '/contabilidad/conciliacion',  icon: emoji3D('🏦'), label: 'Conciliación bancaria' },
                      { to: '/contabilidad/indicadores',   icon: emoji3D('📈'), label: 'Indicadores económicos' },
                      /* «Cierre del ejercicio» ahora contiene también «Cuadre contable» (pestañas),
                         por eso se quitó el item aparte y queda visible para todos (el cierre en sí
                         lo protege el backend). Acorta el submenú de Contabilidad. */
                      { to: '/contabilidad/cierre',        icon: emoji3D('🔒'), label: 'Cierre del ejercicio' },
                      /* Antiduplicados: la bitácora de lo que el motor frenó, los
                         duplicados que ya venían asentados y «¿dónde quedó esta
                         factura?». Va pegado a «Importar respaldo» porque importar
                         dos veces es como más se duplica. */
                      { to: '/contabilidad/antiduplicados', icon: emoji3D('🧿'), label: 'Antiduplicados' },
                      { to: '/contabilidad/importar-contpaqi', icon: emoji3D('📦'), label: 'Importar respaldo' },
                      { to: '/contabilidad/cfdi',              icon: emoji3D('🧾'), label: 'CFDI (XML del SAT)' },
                      {
                        icon: emoji3D('📔'), label: 'Pólizas',
                        children: [
                          { to: '/contabilidad/poliza-manual', icon: emoji3D('✍️'), label: 'Póliza manual (F8)' },
                          { to: '/contabilidad/polizas',   icon: emoji3D('📔'), label: 'Todas las pólizas' },
                        ],
                      },
                      {
                        icon: emoji3D('📊'), label: 'Reportes',
                        children: [
                          /* Todo agrupado en 3 pantallas con pestañas (como Tesorería),
                             para no andar de un menú a otro: NIF (estados normados),
                             Estados financieros (contables) y SAT (DIOT / Contab. elec.). */
                          { to: '/contabilidad/periodos',   icon: emoji3D('🗓️'), label: 'Periodos y cierre' },
                          { to: '/contabilidad/nif',        icon: emoji3D('📐'), label: 'NIF' },
                          { to: '/contabilidad/estados-financieros', icon: emoji3D('📋'), label: 'Estados financieros' },
                          { to: '/contabilidad/reportes-fiscales', icon: emoji3D('📤'), label: 'SAT' },
                          { to: '/contabilidad/validar-cfdi',      icon: emoji3D('✅'), label: 'Validar CFDI' },
                          { to: '/contabilidad/cedulas',           icon: emoji3D('📑'), label: 'Cédulas fiscales (ISR/IVA)' },
                          /* Cumplimiento fiscal: todo vive en el Panel fiscal (opiniones +
                             Notificaciones/Declaraciones/Info fiscal/Validar CFDI en modales).
                             El hub separado se retiró. */
                          { to: '/contabilidad/panel-fiscal',            icon: emoji3D('🧭'), label: 'Panel fiscal' },
                        ],
                      },
                    ]}
                  />
                )}
                {show('treasury')     && <NavItem to="/treasury"     icon={emoji3D('🏦')} accent="sky"     label="Tesorería"        open={sidebarOpen} />}
                {/* ── XML del SAT, con menú propio ──
                    Era la segunda pestaña de Auditoría y llegar costaba dos
                    clics. Para una pantalla que se abre varias veces al día
                    —se pide, se espera, se vuelve a ver si ya llegó— eso es
                    fricción diaria.

                    Recibidos y emitidos van separados porque son consultas
                    distintas al SAT —el servicio las pide por separado— y
                    responden preguntas distintas: los recibidos son lo que hay
                    que pagar y deducir; los emitidos, la comprobación de que
                    todo lo timbrado llegó. */}
                {/* Menú XML: la pantalla de descarga ("XML del SAT") y, aparte,
                    las dos vistas de consulta —Emitidos (con representación, que
                    traen XML) y Recibidos (ficha de metadatos, el SAT no da su
                    XML)—. El header cae en la pantalla principal de descarga. */}
                {/* XML: una sola entrada. Descarga, Emitidos, Recibidos y
                    Calendario ya viven como pestañas DENTRO de la pantalla
                    (/xml-sat), no como un menú que se despliega hacia abajo. */}
                {show('auditoria') && (
                  <NavItem to="/xml-sat" icon={emoji3D('🗂️')} accent="emerald" label="XML" open={sidebarOpen} />
                )}
                {/* PLD (antilavado) entre XML y Mensajes. Siempre visible para
                    contabilidad; dentro, el expediente y las alertas se desbloquean
                    sólo cuando el usuario declara su Actividad Vulnerable. */}
                {show('contabilidad') && (
                  <NavItem to="/contabilidad/pld" icon={emoji3D('🚨')} accent="rose" label="PLD" open={sidebarOpen} />
                )}
                {/* Mensajería: el ADMIN de la empresa siempre la ve (recados internos
                    para dar mantenimiento a su gente); además, cualquier grupo que
                    traiga el módulo 'mensajes'. */}
                {(show('mensajes') || (esAdmin && !soloEcommerce)) && <NavItem to="/mensajes"     icon={emoji3D('✉️')} accent="sky"     label="Mensajes"         open={sidebarOpen} contador={sinLeer} />}
                {/* «Reportes» general se oculta a todos: ese mismo reporte ya vive
                    dentro de Facturas. La ruta /reports sigue existiendo por si se
                    necesita, pero no se muestra en el menú. */}
                {/* Monedas sigue existiendo aparte SÓLO para quien no ve
                     facturas —Tesorería, que sí necesita tipos de cambio—. Con
                     facturas, estas dos pantallas ya viven dentro del grupo de
                     arriba; mostrarlas dos veces marcaría dos renglones activos
                     a la vez y duplicaría el camino a la misma página. */}
                {show('exchange_rates') && !show('invoices') && (
                  <NavGroup
                    to="/tipos-de-cambio"
                    icon={emoji3D('💱')}
                    label="Monedas"
                    accent="emerald"
                    open={sidebarOpen}
                    pathPrefix="/tipos-de-cambio"
                    children={[
                      { to: '/tipos-de-cambio',      icon: emoji3D('🪙'), label: 'Tipos de cambio' },
                      { to: '/diferencia-cambiaria', icon: emoji3D('⚖️'), label: 'Diferencia cambiaria' },
                    ]}
                  />
                )}
                {/* ── Equipo ──
                    La pantalla existía desde hace tiempo, con su ruta y su alta
                    de usuarios, pero NADIE podía llegar a ella: no tenía
                    entrada en el menú. Un módulo al que sólo se llega
                    escribiendo la dirección es un módulo que no existe.

                    Con esto, el administrador que crea el super admin da de
                    alta a su propia gente —con su grupo de trabajo— sin
                    depender de nosotros para cada usuario nuevo.

                    Se muestra SIEMPRE al ADMIN de la empresa (antes exigía además
                    el módulo 'dashboard', y un admin acotado a otro grupo perdía
                    el control de sus usuarios). Gestionar al equipo es cuestión de
                    AUTORIDAD, no de grupo de trabajo. */}
                {esAdmin && !soloEcommerce && (
                  <NavItem to="/team"       icon={emoji3D('👥')} accent="violet"  label="Equipo · Usuarios" open={sidebarOpen} />
                )}
                {/* El contrato lo ve el ADMINISTRADOR de la empresa, y sólo
                    él: son las condiciones comerciales con GDM —qué se paga,
                    cuántos timbres, qué plan—. Un administrador puesto en un
                    grupo operativo tampoco lo ve: si se le acotó el trabajo a
                    tesorería o a nómina, el contrato no es parte de él. */}
                {user?.role === 'ADMIN' && show('dashboard') && (
                  <NavItem to="/contract"   icon={emoji3D('📜')} accent="sky"     label="Contrato"         open={sidebarOpen} />
                )}
                {/* "Datos de la empresa" ya vive en el modal del emisor
                    (top bar → botón DATOS DE MI EMPRESA), incluye el
                    ManifestSigner. Se retira del sidebar para no duplicar. */}
              </>
            );
          })()}

          {/* Módulos de plataforma — SOLO SUPER_ADMIN */}
          {user?.role === 'SUPER_ADMIN' && (
            <>
              <div className={`${sidebarOpen ? 'px-3' : 'text-center'} mb-1`}>
                <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                  {sidebarOpen ? 'Plataforma' : '•'}
                </p>
              </div>
              <NavItem to="/admin/companies" icon={navIcon('🏢')} accent="sky"     label="Empresas"              open={sidebarOpen} />
              <NavItem to="/admin/facturacion" icon={navIcon('💰')} accent="emerald" label="Facturación mensual"  open={sidebarOpen} />
              <NavItem to="/admin/emisores" icon={navIcon('🧾')} accent="sky" label="Emisor de facturas"  open={sidebarOpen} />
              <NavItem to="/admin/despachos" icon={navIcon('🏛️')} accent="violet" label="Despachos contables"  open={sidebarOpen} />
              <NavItem to="/admin/demos" icon={navIcon('🖥️')} accent="sky" label="Onboarding (firmas y demos)"  open={sidebarOpen} />
              <NavItem to="/admin/satgo" icon={navIcon('☁️')} accent="sky" label="Conector fiscal"  open={sidebarOpen} />
              {/* Cuándo caduca el certificado de cada cliente. Dentro de cada
                  empresa ya se avisa, pero eso lo ve el cliente, no nosotros. */}
              <NavItem to="/admin/vigencias" icon={navIcon('🔐')} accent="rose" label="Vigencias (e.firma y sellos)"  open={sidebarOpen} />
              {/* Lo que se lee del DOF entra pendiente; aquí se aprueba. */}
              <NavItem to="/admin/estimulos-combustibles" icon={navIcon('⛽')} accent="amber" label="Estímulos a combustibles (DOF)"  open={sidebarOpen} />
              <NavItem to="/admin/users"     icon={navIcon('🛡️')} accent="emerald" label="Usuarios"              open={sidebarOpen} />
              <NavItem to="/admin/rendimiento" icon={navIcon('📈')} accent="rose" label="Rendimiento (Render)"  open={sidebarOpen} />
              {/* "Accesos por empresa" se retiró del sidebar: cada cliente da
                  de alta a sus propios usuarios desde su administración. La ruta
                  /admin/accesos queda sin enlace. */}
              <NavItem to="/admin/packages"  icon={navIcon('📦')} accent="violet"  label="Respaldos"             open={sidebarOpen} />
              {/* Inventario de timbres de la PLATAFORMA: cuándo hay que comprarle
                  más al PAC. Si se acaban, nadie puede timbrar. */}
              <NavItem to="/admin/timbres"   icon={navIcon('🎫')} accent="amber"   label="Timbres (inventario)"  open={sidebarOpen} />
              <NavItem to="/admin/normalizador" icon={navIcon('📏')} accent="sky" label="Normalizador del catalogo" open={sidebarOpen} />
              {/* "Promoción y cobros" (/admin/promocion) e "Importar XML" (/import-xml)
                  se retiraron del sidebar a pedido; las rutas quedan sin enlace.
                  Proveedores ya vive en el grupo Compras, que sí ve el ADMIN de la
                  empresa; aquí duplicaba la entrada. */}
            </>
          )}
        </nav>

        {/* Bloque Emisor + Sesión + Salir */}
        <div className="border-t border-slate-200">
          {/* Emisor (datos de la empresa que factura). El inquilino de sólo-ecommerce
              no factura con CSD: no se le ofrece este bloque. */}
          {!soloEcommerce && (
          <button
            onClick={() => setShowIssuer(true)}
            className="w-full flex items-center gap-3 px-3 py-3 hover:bg-slate-50 transition-colors text-left group"
            title="Datos del emisor"
          >
            <div className="w-9 h-9 bg-indigo-50 rounded-lg flex items-center justify-center flex-shrink-0 ring-1 ring-indigo-100">
              <Building2 size={18} className="text-indigo-600" />
            </div>
            {sidebarOpen && (
              <div className="min-w-0 flex-1">
                <p className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">Emisor</p>
                <p className="text-sm text-slate-700 truncate group-hover:text-indigo-700">
                  Datos de mi empresa
                </p>
              </div>
            )}
          </button>
          )}

          {/* CARPETA DE REPORTES.
              Una página web NO puede cambiar la carpeta de descargas del
              navegador —eso es del navegador, en cada máquina—. Lo que sí
              puede: que la persona elija una carpeta UNA VEZ y de ahí en
              adelante los Excel y PDF se escriban ahí directo. Sólo lo traen
              los navegadores Chromium; en los demás ni se ofrece, para no
              prometer lo que no se va a cumplir. */}
          {navegadorSoportaCarpeta() && (
            <div className="px-3 py-2 border-t border-slate-200">
              <button
                onClick={async () => { const n = await elegirCarpeta(); if (n) setCarpeta(n); }}
                title={carpeta
                  ? `Los Excel y PDF se guardan en «${carpeta}». Clic para cambiarla.`
                  : 'Elige una carpeta y todos los Excel y PDF se guardarán ahí, sin pasar por Descargas.'}
                className="w-full flex items-center gap-3 text-left group"
              >
                <div className="w-9 h-9 bg-amber-50 rounded-lg flex items-center justify-center flex-shrink-0 ring-1 ring-amber-100">
                  <FolderDown size={18} className="text-amber-600" />
                </div>
                {sidebarOpen && (
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">Reportes</p>
                    <p className="text-sm text-slate-700 truncate group-hover:text-amber-700">
                      {carpeta || 'Elegir carpeta…'}
                    </p>
                  </div>
                )}
              </button>
              {sidebarOpen && carpeta && (
                <button
                  onClick={async () => { await olvidarCarpeta(); setCarpeta(null); }}
                  className="mt-1 ml-12 text-[11px] text-slate-400 hover:text-slate-600 underline decoration-dotted"
                >
                  volver a la carpeta de descargas
                </button>
              )}
            </div>
          )}

          {/* Sesión + Salir */}
          <div className="p-3 border-t border-slate-200 bg-slate-50/50">
            {sidebarOpen && (
              <div className="px-3 py-2 mb-1">
                <p className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">Sesión</p>
                <p className="text-sm text-slate-700 truncate">{user?.email}</p>
              </div>
            )}
            <button
              onClick={handleLogout}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-slate-600 hover:bg-rose-50 hover:text-rose-600 transition-colors"
            >
              <LogOut size={20} />
              {sidebarOpen && <span className="text-sm font-medium">Cerrar sesión</span>}
            </button>
          </div>

          {/* Qué código está corriendo. Chico y gris porque es diagnóstico, pero
              siempre visible: sin esto, "pedí un cambio y no lo veo" se
              diagnostica a ciegas. */}
          <QueVersionEstoyViendo abierto={sidebarOpen} />
        </div>
      </aside>

      {/* Contenido principal */}
      <main className="flex-1 flex flex-col overflow-hidden">
        {enPruebaActiva && !soloEcommerce && (
          <div className="bg-amber-50 border-b border-amber-200 px-6 py-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
            <span className="font-medium text-amber-900 flex items-center gap-1.5">
              <Clock size={15} /> Modo prueba{typeof horasRestantes === 'number' ? ` — te quedan ~${horasRestantes} h` : ''}
            </span>
            <span className="text-amber-700 hidden sm:inline">Explora todo; el timbrado real se activa al firmar.</span>
            <span className="flex-1" />
            <button onClick={() => setShowDemo(true)} className="text-amber-800 hover:underline font-medium">Solicitar demostración</button>
            <button onClick={() => navigate('/contract')} className="bg-amber-600 hover:bg-amber-700 text-white px-3 py-1 rounded-lg font-medium">Firmar contrato</button>
          </div>
        )}
        <header className="bg-white border-b border-gray-200 px-8 py-4 flex items-center justify-between">
          <div className="leading-tight">
            <h2 className="text-xl font-semibold text-gray-800">
              Bienvenido, <span className="text-blue-600">{nombreEmpresa || user?.email}</span>
            </h2>
            {nombreEmpresa && <p className="text-xs text-gray-500">{user?.email}</p>}
          </div>
          <div className="flex items-center gap-4">
            <span className="text-xs text-blue-700 bg-blue-100 px-3 py-1 rounded-full font-medium">
              {user?.role}
            </span>
          </div>
        </header>

        <div className="flex-1 overflow-auto">
          <div className="p-8">
            {/* Empresa nueva/sin operación: hasta firmar el contrato el contenido
                se cubre con el siguiente paso. Se deja pasar la propia pantalla
                del contrato para que el ADMIN pueda firmarlo. */}
            {bloquearContenido && location.pathname !== '/contract'
              ? <ContratoGate esAdmin={user?.role === 'ADMIN'} vencida={pruebaVencida} onFirmar={() => navigate('/contract')} />
              : bloquearVigencia
                ? <VigenciaGate sellos={vig?.sellos || []} minDias={vig?.minDias ?? null} esAdmin={user?.role === 'ADMIN'}
                    onCSD={() => setShowIssuer(true)} onEfirma={() => navigate('/xml-sat')} />
                : <Outlet />}
          </div>
        </div>
      </main>

      {showIssuer && user?.companyId && (
        <IssuerModal companyId={user.companyId} onClose={() => setShowIssuer(false)} />
      )}
      {showDemo && <ModalDemo correoInicial={user?.email} onCerrar={() => setShowDemo(false)} />}
      {!soloEcommerce && (nivelVig === 'AVISO' || nivelVig === 'DIARIO') && (
        <AvisoVigencias nivel={nivelVig} sellos={vig?.sellos || []} minDias={vig?.minDias ?? null}
          onIrCertificados={() => { setShowIssuer(true); }} />
      )}

      {/* Modal NO descartable que aparece tras login si la contraseña sigue siendo temporal */}
      {user?.passwordChangeRequired && <ForcePasswordChange />}
    </div>
    </div>
  );
}

type AccentColor = 'sky' | 'amber' | 'rose' | 'emerald' | 'fuchsia' | 'violet';

/* Cada opción del menú se rotula por su emoji histórico; aquí ese emoji se
 * resuelve a un icono de línea (Lucide), para que TODO el sistema use la misma
 * familia de iconos. El color lo pone el contenedor (ver ACCENT_MAP): hoy gris
 * en reposo y azul tenue en la opción activa. */
const NAV_ICON: Record<string, LucideIcon> = {
  '📏': Ruler,
  '🏠': LayoutDashboard, '🧮': Calculator, '🧾': Receipt, '📋': ClipboardList,
  '📉': TrendingDown, '📈': TrendingUp, '💵': Banknote, '👥': Users, '🪙': Coins,
  '⚖️': Scale, '🚚': Truck, '🚛': Truck, '📥': Download, '📍': MapPin, '🛡️': Shield,
  '👨‍✈️': UserCog, '📦': Package, '🏭': Factory, '📊': BarChart3, '🏬': Store,
  '📒': BookOpen, '📔': BookText, '📕': FileDown, '📗': FileUp, '📚': BookMarked,
  '🚨': AlertTriangle, '⚠️': AlertCircle, '📝': FileText, '👷': Wallet, '🏥': HeartPulse,
  '⚙️': Settings, '🏗️': Building2, '🏛️': Building, '🏷️': Tags, '🔀': Shuffle,
  '🏦': Landmark, '✍️': PenLine, '🗓️': CalendarClock, '📅': Calendar, '💧': Droplets,
  '🔍': Search, '🔬': Microscope, '🗂️': FolderOpen, '🛰️': Satellite, '✉️': Mail,
  '📜': ScrollText, '⬆️': ArrowUpFromLine, '⬇️': ArrowDownToLine, '💱': ArrowRightLeft,
  '🛒': ShoppingCart, '🏢': Building2, '🔗': Link2, '💳': CreditCard, '💰': DollarSign,
  '🎁': Gift, '🔒': Lock,
  /* Almacén y Producción. La fábrica se fue con Producción y Almacén se quedó
   * con la bodega: con el mismo dibujo no se distinguían con el menú cerrado. */
  '🏚️': Warehouse, '🍳': ChefHat, '🔧': Wrench, '⚡': Zap, '⏱️': Timer, '🌐': Globe, '🔖': Percent,
};

/** Un icono de línea (Lucide) por su emoji histórico. Se usa en todo el sidebar,
 *  incluidas las opciones de plataforma (SUPER_ADMIN). */
function navIcon(e: string) {
  const I = NAV_ICON[e] || CircleDot;
  return <I size={18} strokeWidth={2} />;
}

/* Esquema NEUTRO ("neutra total", elegido 2026-09-10): los iconos van en gris y
 * el color —azul tenue— solo aparece en la opción ACTIVA; no hay color por
 * módulo. Se conserva el prop `accent` de cada NavItem (hoy sin efecto visual)
 * para poder reactivar el color por módulo cambiando SOLO este mapa. */
const NEUTRAL = {
  activeBg: 'bg-sky-50',
  activeText: 'text-sky-700',
  iconActive: 'text-sky-600',
  iconIdle: 'text-slate-400 group-hover:text-slate-600',
  bar: 'bg-sky-500',
};
const ACCENT_MAP: Record<AccentColor, { activeBg: string; activeText: string; iconActive: string; iconIdle: string; bar: string }> = {
  sky: NEUTRAL, amber: NEUTRAL, rose: NEUTRAL, emerald: NEUTRAL, fuchsia: NEUTRAL, violet: NEUTRAL,
};

interface NavChild {
  to?: string;                 // hoja con ruta; ausente si es un subgrupo
  icon: React.ReactNode;
  label: string;
  children?: NavChild[];       // si viene, el hijo es un subgrupo colapsable
}

/** NavGroup — item con submenú expandible; el header linkea al padre y a la vez
 *  hace toggle. Se autoexpande si la ruta activa cae bajo pathPrefix. */
function NavGroup({
  to, icon, label, open, accent, pathPrefix, children,
}: {
  to: string; icon: React.ReactNode; label: string; open: boolean;
  accent: AccentColor; pathPrefix: string; children: NavChild[];
}) {
  const c = ACCENT_MAP[accent];
  const location = useLocation();
  const isUnderGroup = location.pathname === to || location.pathname.startsWith(pathPrefix + '/');
  const [expanded, setExpanded] = useState<boolean>(isUnderGroup);
  /* useState sólo lee el valor inicial; al NAVEGAR a una ruta de este grupo (sin
   * remontar el sidebar) hay que reabrirlo, o el submenú se queda cerrado y no se
   * llega a sus reportes. */
  useEffect(() => { if (isUnderGroup) setExpanded(true); }, [isUnderGroup]);
  const parentActive = location.pathname === to;

  return (
    <div>
      <div className={`flex items-center rounded-lg transition-all group relative ${
        parentActive ? `${c.activeBg} ${c.activeText} font-medium` : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
      }`}>
        {parentActive && (
          <span className={`absolute left-0 top-1/2 -translate-y-1/2 w-1 h-6 ${c.bar} rounded-r`} />
        )}
        <NavLink to={to} title={!open ? label : undefined} className="flex-1 flex items-center gap-3 px-3 py-2.5">
          <span className={parentActive ? c.iconActive : c.iconIdle}>{icon}</span>
          {open && <span className="text-sm">{label}</span>}
        </NavLink>
        {open && (
          <button
            onClick={() => setExpanded(v => !v)}
            className="p-2 text-slate-400 hover:text-slate-700"
            title={expanded ? 'Colapsar' : 'Expandir'}
          >
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        )}
      </div>
      {open && expanded && (
        <div className="ml-6 mt-0.5 space-y-0.5 border-l border-slate-200 pl-3">
          {children.map(ch => (
            ch.children
              ? <NavSubGroup key={ch.label} label={ch.label} icon={ch.icon} items={ch.children} c={c} />
              : <NavLeaf key={ch.to} to={ch.to!} icon={ch.icon} label={ch.label} c={c}
                  exacta={esInicioDeOtra(ch, children)} />
          ))}
        </div>
      )}
    </div>
  );
}

/** ¿La ruta de esta hoja es el principio de la de una hermana? («/nomina» y
 *  «/nomina/calculo»). Entonces sólo se marca cuando es exactamente la abierta: si
 *  no, «Dashboard» salía encendido en todas las pantallas de Nómina. */
function esInicioDeOtra(hoja: NavChild, hermanas: NavChild[]): boolean {
  return hermanas.some((h) => !!h.to && h.to !== hoja.to && h.to.startsWith(`${hoja.to}/`));
}

/** Una hoja del menú: un enlace con su rótulo, dentro de un grupo o subgrupo. */
function NavLeaf({ to, icon, label, c, exacta = false }: {
  to: string; icon: React.ReactNode; label: string; c: (typeof ACCENT_MAP)[AccentColor]; exacta?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={exacta}
      className={({ isActive }) =>
        `flex items-center gap-2 px-2 py-1.5 rounded text-xs transition-colors ${
          isActive
            ? `${c.activeBg} ${c.activeText} font-medium`
            : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
        }`
      }
    >
      <span className="text-slate-400">{icon}</span>
      <span>{label}</span>
    </NavLink>
  );
}

/**
 * Un subgrupo dentro de un grupo: un segundo nivel colapsable. Existe para que
 * "Contabilidad" pueda tener su propio apartado de "Reportes" sin sacarlos a un
 * menú aparte —siguen colgando de contabilidad, que es de donde son—. Se abre
 * solo si la ruta actual cae dentro de alguno de sus enlaces.
 */
function NavSubGroup({ label, icon, items, c }: {
  label: string; icon: React.ReactNode; items: NavChild[];
  c: (typeof ACCENT_MAP)[AccentColor];
}) {
  const location = useLocation();
  const dentro = items.some(
    it => it.to && (location.pathname === it.to || location.pathname.startsWith(it.to + '/'))
  );
  const [abierto, setAbierto] = useState<boolean>(dentro);
  // Al entrar a una ruta de este subgrupo (p. ej. Reportes → Especiales) se abre solo.
  useEffect(() => { if (dentro) setAbierto(true); }, [dentro]);

  return (
    <div>
      <button
        onClick={() => setAbierto(v => !v)}
        className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-slate-500 hover:bg-slate-50 hover:text-slate-800"
      >
        <span className="text-slate-400">{icon}</span>
        <span className="flex-1 text-left font-medium">{label}</span>
        {abierto ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>
      {abierto && (
        <div className="ml-3 mt-0.5 space-y-0.5 border-l border-slate-200 pl-2">
          {items.map(it => (
            <NavLeaf key={it.to} to={it.to!} icon={it.icon} label={it.label} c={c}
              exacta={esInicioDeOtra(it, items)} />
          ))}
        </div>
      )}
    </div>
  );
}

function NavItem({
  to,
  icon,
  label,
  open,
  accent,
  contador,
}: {
  to: string;
  icon: React.ReactNode;
  label: string;
  open: boolean;
  accent: AccentColor;
  /** Número en rojo — hoy sólo lo usan los mensajes sin leer. */
  contador?: number;
}) {
  const c = ACCENT_MAP[accent];
  return (
    <NavLink
      to={to}
      title={!open ? label : undefined}
      className={({ isActive }) =>
        `flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all group relative ${
          isActive
            ? `${c.activeBg} ${c.activeText} font-medium`
            : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
        }`
      }
    >
      {({ isActive }) => (
        <>
          {isActive && (
            <span className={`absolute left-0 top-1/2 -translate-y-1/2 w-1 h-6 ${c.bar} rounded-r`} />
          )}
          <span className={`relative ${isActive ? c.iconActive : c.iconIdle}`}>
            {icon}
            {!open && !!contador && contador > 0 && (
              <span className="absolute -top-1 -right-1 bg-rose-600 text-white text-[10px] leading-none px-1 py-0.5 rounded-full">
                {contador > 9 ? '9+' : contador}
              </span>
            )}
          </span>
          {open && <span className="text-sm">{label}</span>}
          {open && !!contador && contador > 0 && (
            <span className="ml-auto bg-rose-600 text-white text-[11px] px-1.5 py-0.5 rounded-full">
              {contador > 99 ? '99+' : contador}
            </span>
          )}
        </>
      )}
    </NavLink>
  );
}
