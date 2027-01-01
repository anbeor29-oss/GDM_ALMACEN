/**
 * IssuerModal — datos del EMISOR de las facturas (la empresa del usuario)
 * Conforme a CFF Art. 29-A fracc. I, II, IV (RFC, Régimen, CP del lugar de expedición)
 */

import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { X, Landmark, Save, FileUp, Loader2, KeyRound, Image as ImageIcon } from 'lucide-react';
import api from '@/services/api';
import { ManifestSigner } from './ManifestSigner';

const upper = (v: string) => (v || '').toUpperCase();

interface Props {
  companyId: string;
  onClose: () => void;
}

export function IssuerModal({ companyId, onClose }: Props) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Record<string, any>>({});
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [csfMsg, setCsfMsg] = useState<{ type: 'ok' | 'warn'; text: string } | null>(null);
  const [csfLoading, setCsfLoading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const { data: company, isLoading } = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => api.getCompany(companyId),
  });

  const { data: regimenes } = useQuery({
    queryKey: ['catalog', 'regimenFiscal'],
    queryFn: () => api.getCatalog('regimenFiscal'),
    staleTime: Infinity,
  });
  const { data: estados } = useQuery({
    queryKey: ['catalog', 'estado'],
    queryFn: () => api.getCatalog('estado'),
    staleTime: Infinity,
  });

  // Cuando llega la empresa, llenamos el form
  useEffect(() => {
    if (company?.data) {
      setForm({ ...company.data });
    }
  }, [company]);

  const mutation = useMutation({
    mutationFn: (data: any) => api.updateCompany(companyId, data),
    onSuccess: () => {
      setMsg({ type: 'ok', text: 'Datos del emisor actualizados.' });
      queryClient.invalidateQueries({ queryKey: ['company', companyId] });
    },
    onError: (e: any) =>
      setMsg({ type: 'err', text: e.response?.data?.message || e.message }),
  });

  // Llenar campos del emisor desde una CSF (PDF del SAT)
  const onPickCSF = async (file: File) => {
    setCsfMsg(null);
    setMsg(null);
    setCsfLoading(true);
    try {
      const res = await api.extractCSF(file);
      const d = res.data;
      setForm((prev) => ({
        ...prev,
        business_name: upper(d.businessName || prev.business_name),
        fiscal_regime: d.fiscalRegime || prev.fiscal_regime,
        postal_code: d.postalCode || prev.postal_code,
        state: d.state || prev.state,
        municipality: upper(d.municipality || prev.municipality),
        city: upper(d.city || prev.city),
        neighborhood: upper(d.neighborhood || prev.neighborhood),
        street: upper(d.street || prev.street),
        ext_number: d.extNumber || prev.ext_number,
      }));
      const avisos: string[] = [];
      // Si el RFC de la CSF no coincide con el del emisor registrado, avisar
      if (d.rfc && form.rfc && d.rfc.toUpperCase() !== String(form.rfc).toUpperCase()) {
        avisos.push(`el RFC de la CSF (${d.rfc}) no coincide con el del emisor registrado (${form.rfc})`);
      }
      if (d.unresolvedRegimen) avisos.push(`régimen "${d.raw?.regimen}" no se pudo mapear, selecciónalo a mano`);
      if (d.unresolvedState) avisos.push(`estado "${d.raw?.estado}" no se pudo mapear`);
      setCsfMsg(
        avisos.length
          ? { type: 'warn', text: `CSF leída. Revisa: ${avisos.join('; ')}.` }
          : { type: 'ok', text: 'CSF leída y campos llenados. Verifica antes de guardar.' }
      );
    } catch (e: any) {
      setMsg({ type: 'err', text: e.response?.data?.message || e.message || 'Error al leer la CSF' });
    } finally {
      setCsfLoading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    // El backend acepta snake_case en updateCompany — mapeamos solo lo editable
    mutation.mutate({
      business_name: form.business_name,
      fiscal_regime: form.fiscal_regime,
      // Regímenes además del principal (p. ej. 606 arrendamiento junto a 612).
      regimenes_adicionales: (form.regimenes_adicionales || []).filter((k: string) => k && k !== form.fiscal_regime),
      email: form.email,
      phone: form.phone,
      postal_code: form.postal_code,
      state: form.state,
      municipality: form.municipality,
      city: form.city,
      neighborhood: form.neighborhood,
      street: form.street,
      ext_number: form.ext_number,
      default_invoice_series: form.default_invoice_series,
      next_invoice_folio: form.next_invoice_folio,
      pdf_formato: form.pdf_formato || 'clasico',
      recibo_formato: form.recibo_formato || 'clasico',
    });
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-5xl max-h-[92vh] overflow-y-auto">
        <div className="sticky top-0 bg-white flex items-center justify-between p-6 border-b border-gray-200 z-10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
              <Landmark className="text-blue-600" size={20} />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-gray-900">Datos del Emisor</h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Empresa que emite las facturas — CFF Art. 29-A
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg transition-colors">
            <X size={20} />
          </button>
        </div>

        {isLoading ? (
          <div className="p-12 text-center text-gray-600">Cargando datos del emisor…</div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 space-y-5">
            {/* Carga de CSF */}
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 flex items-center gap-3">
              <FileUp className="text-blue-600 flex-shrink-0" size={22} />
              <div className="flex-1">
                <p className="text-sm font-semibold text-blue-900">Leer Constancia de Situación Fiscal</p>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="application/pdf,.pdf"
                hidden
                onChange={(e) => e.target.files?.[0] && onPickCSF(e.target.files[0])}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={csfLoading}
                className="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-4 py-2 rounded-lg text-sm flex items-center gap-2"
              >
                {csfLoading ? <Loader2 size={16} className="animate-spin" /> : <FileUp size={16} />}
                {csfLoading ? 'Procesando…' : 'Subir PDF'}
              </button>
            </div>

            {csfMsg && (
              <div className={`px-4 py-2 rounded-lg text-sm ${
                csfMsg.type === 'ok'
                  ? 'bg-green-50 border border-green-200 text-green-700'
                  : 'bg-yellow-50 border border-yellow-200 text-yellow-800'
              }`}>
                {csfMsg.text}
              </div>
            )}

            {msg && (
              <div
                className={`px-4 py-3 rounded-lg text-sm ${
                  msg.type === 'ok'
                    ? 'bg-green-50 border border-green-200 text-green-700'
                    : 'bg-red-50 border border-red-200 text-red-700'
                }`}
              >
                {msg.text}
              </div>
            )}

            <Section>Identificación fiscal</Section>
            <div className="grid grid-cols-2 gap-4">
              <FieldRO label="RFC del emisor" value={form.rfc} mono />
              <Field label="Razón Social">
                <input
                  type="text"
                  value={form.business_name || ''}
                  onChange={(e) => setForm({ ...form, business_name: upper(e.target.value) })}
                  className="input uppercase"
                />
              </Field>
              <Field label="Régimen Fiscal">
                <select
                  value={form.fiscal_regime || ''}
                  onChange={(e) => setForm({ ...form, fiscal_regime: e.target.value })}
                  className="input"
                  title={
                    regimenes?.data?.entries?.find((r: any) => r.catalog_key === form.fiscal_regime)?.description || ''
                  }
                >
                  <option value="">— seleccionar —</option>
                  {regimenes?.data?.entries?.map((r: any) => (
                    <option key={r.catalog_key} value={r.catalog_key}
                      title={`${r.catalog_key} — ${r.description}`}>
                      {r.catalog_key} — {r.description}
                    </option>
                  ))}
                </select>
                {form.fiscal_regime && (
                  <p className="text-xs text-gray-500 mt-1 leading-tight">
                    {regimenes?.data?.entries?.find((r: any) => r.catalog_key === form.fiscal_regime)?.description}
                  </p>
                )}
              </Field>
              {/* Una persona física puede tributar en más de un régimen: actividad
                  empresarial (612) y arrendamiento (606), por ejemplo. Cada
                  factura elige con cuál se emite (Nueva factura → Emisor). */}
              <Field label="Régimen fiscal adicional" hint="Sólo si tu Constancia trae otro régimen, p. ej. 606 arrendamiento">
                <div className="space-y-1">
                  {(form.regimenes_adicionales || []).map((k: string) => (
                    <div key={k} className="flex items-center gap-2 text-xs">
                      <span className="px-2 py-1 rounded bg-blue-50 text-blue-800 font-mono">{k}</span>
                      <span className="flex-1 text-gray-600 truncate">
                        {regimenes?.data?.entries?.find((r: any) => r.catalog_key === k)?.description}
                      </span>
                      <button type="button" title="Quitar este régimen"
                        onClick={() => setForm({ ...form, regimenes_adicionales: (form.regimenes_adicionales || []).filter((x: string) => x !== k) })}
                        className="text-rose-600 hover:underline">Quitar</button>
                    </div>
                  ))}
                  <select
                    value=""
                    onChange={(e) => {
                      const k = e.target.value;
                      if (!k) return;
                      const act: string[] = form.regimenes_adicionales || [];
                      if (!act.includes(k)) setForm({ ...form, regimenes_adicionales: [...act, k].sort() });
                    }}
                    className="input"
                  >
                    <option value="">+ agregar otro régimen…</option>
                    {regimenes?.data?.entries
                      ?.filter((r: any) => r.catalog_key !== form.fiscal_regime && !(form.regimenes_adicionales || []).includes(r.catalog_key))
                      .map((r: any) => (
                        <option key={r.catalog_key} value={r.catalog_key}>{r.catalog_key} — {r.description}</option>
                      ))}
                  </select>
                </div>
              </Field>
              <Field label="Serie (prefijo)" hint="Suele cambiarse por año o sucursal">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={form.default_invoice_series || ''}
                    onChange={(e) => setForm({ ...form, default_invoice_series: e.target.value.toUpperCase().slice(0, 25) })}
                    placeholder="F"
                    maxLength={25}
                    className="input uppercase font-mono"
                  />
                  <select
                    value=""
                    onChange={(e) => e.target.value && setForm({ ...form, default_invoice_series: e.target.value })}
                    className="input"
                    title="Sugerencias de serie"
                  >
                    <option value="">— sugerir —</option>
                    <option value="F">F</option>
                    <option value="FAC">FAC</option>
                    <option value="A">A</option>
                    <option value="B">B</option>
                    <option value={`F${new Date().getFullYear()}`}>F{new Date().getFullYear()}</option>
                    <option value={`A${new Date().getFullYear()}`}>A{new Date().getFullYear()}</option>
                    <option value="MTZ">MTZ</option>
                    <option value="CDMX">CDMX</option>
                  </select>
                </div>
              </Field>
              <Field label="Folio siguiente" hint="Próximo número a asignar">
                <input
                  type="number"
                  min={1}
                  value={form.next_invoice_folio || 1}
                  onChange={(e) => setForm({ ...form, next_invoice_folio: parseInt(e.target.value, 10) || 1 })}
                  className="input"
                />
              </Field>
            </div>

            <Section>Domicilio fiscal (lugar de expedición)</Section>
            <div className="grid grid-cols-3 gap-4">
              <Field label="Calle">
                <input
                  type="text"
                  value={form.street || ''}
                  onChange={(e) => setForm({ ...form, street: upper(e.target.value) })}
                  className="input uppercase"
                />
              </Field>
              <Field label="Número">
                <input
                  type="text"
                  value={form.ext_number || ''}
                  onChange={(e) => setForm({ ...form, ext_number: upper(e.target.value) })}
                  className="input uppercase"
                />
              </Field>
              <Field label="Colonia">
                <input
                  type="text"
                  value={form.neighborhood || ''}
                  onChange={(e) => setForm({ ...form, neighborhood: upper(e.target.value) })}
                  className="input uppercase"
                />
              </Field>
              <Field label="Municipio">
                <input
                  type="text"
                  value={form.municipality || ''}
                  onChange={(e) => setForm({ ...form, municipality: upper(e.target.value) })}
                  className="input uppercase"
                />
              </Field>
              <Field label="Estado">
                <select
                  value={form.state || ''}
                  onChange={(e) => setForm({ ...form, state: e.target.value })}
                  className="input"
                >
                  <option value="">— seleccionar —</option>
                  {estados?.data?.entries?.map((s: any) => (
                    <option key={s.catalog_key} value={s.catalog_key}>
                      {s.catalog_key} — {s.description}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Código Postal" hint="5 dígitos">
                <input
                  type="text"
                  value={form.postal_code || ''}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      postal_code: e.target.value.replace(/\D/g, '').slice(0, 5),
                    })
                  }
                  className="input font-mono"
                  maxLength={5}
                />
              </Field>
            </div>

            <Section>Contacto</Section>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Email">
                <input
                  type="email"
                  value={form.email || ''}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="input"
                />
              </Field>
              <Field label="Teléfono">
                <input
                  type="text"
                  value={form.phone || ''}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="input"
                />
              </Field>
            </div>

            {/* Logo + CSD */}
            <Section>Logo de la empresa (3×3 cm en el PDF)</Section>
            <LogoUploader companyId={companyId} />

            <Section>Formato de impresión (PDF) — Factura, Timbre de pago y Nota de crédito</Section>
            {/* OJO: esta lista tiene que coincidir con FORMATOS_PDF del backend
              * (backend/src/modules/cfdi/pdf-temas.ts). Si aquí falta una clave,
              * el formato existe pero NADIE puede elegirlo; si sobra, se guarda
              * una clave que el backend no conoce y el PDF sale con el tema por
              * omisión. Hay una prueba que compara las dos listas. */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {[
                { key: 'esmeralda',  nombre: 'Esmeralda',  sub: 'Verde',             color: '#047857' },
                { key: 'carbon',     nombre: 'Carbón',     sub: 'Gris · rojo',       color: '#b91c1c' },
                { key: 'lineal',     nombre: 'Lineal',     sub: 'Compacto',          color: '#1E3D6E' },
                { key: 'bandas',     nombre: 'Bandas',     sub: 'Etiquetas de color', color: '#0f766e' },
                { key: 'farsystems', nombre: 'FarSystems', sub: 'Réplica',           color: '#1d4ed8' },
                { key: 'gncys',      nombre: 'GNcys',      sub: 'Réplica',           color: '#1e3a8a' },
              ].map((f) => {
                const sel = (form.pdf_formato || 'esmeralda') === f.key;
                return (
                  <button type="button" key={f.key}
                    onClick={() => setForm((p) => ({ ...p, pdf_formato: f.key }))}
                    className={`text-left rounded-lg p-2.5 transition ${sel ? 'border-2 border-blue-500 bg-blue-50' : 'border border-gray-200 hover:bg-gray-50'}`}>
                    <div className="flex items-center gap-2">
                      <span className="w-4 h-4 rounded shrink-0" style={{ backgroundColor: f.color }} />
                      <span className="text-sm font-medium text-gray-800">{f.nombre}</span>
                    </div>
                    <p className="text-[11px] text-gray-500 mt-0.5">{f.sub}</p>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-gray-500">El color elegido se aplica a los tres comprobantes. Pulsa «Guardar» para aplicarlo.</p>

            <Section>Formato del recibo de nómina</Section>
            <div className="grid grid-cols-2 gap-2">
              {[
                { key: 'clasico',   nombre: 'Clásico',   sub: 'Percepciones y deducciones corridas' },
                { key: 'detallado', nombre: 'Detallado', sub: 'Dos tablas, neto destacado y firma' },
              ].map((f) => {
                const sel = (form.recibo_formato || 'clasico') === f.key;
                return (
                  <button type="button" key={f.key}
                    onClick={() => setForm((p) => ({ ...p, recibo_formato: f.key }))}
                    className={`text-left rounded-lg p-2.5 transition ${sel ? 'border-2 border-blue-500 bg-blue-50' : 'border border-gray-200 hover:bg-gray-50'}`}>
                    <div className="text-sm font-medium text-gray-800">{f.nombre}</div>
                    <p className="text-[11px] text-gray-500 mt-0.5">{f.sub}</p>
                  </button>
                );
              })}
            </div>

            <Section>CSD — Certificado de Sello Digital (para timbrar)</Section>
            <CSDUploader companyId={companyId} />

            <Section>Manifiesto PAC — autorización al proveedor de timbrado</Section>
            <ManifestSigner />

            <Section>Servidor de correo (SMTP) — para enviar facturas al cliente</Section>
            <SMTPConfig companyId={companyId} />

            <Section>Texto de los correos — lo que el cliente LEE</Section>
            <MensajeCorreo companyId={companyId} />

            <div className="flex gap-3 pt-4 border-t border-gray-200">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
              >
                Cerrar
              </button>
              <button
                type="submit"
                disabled={mutation.isPending}
                className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
              >
                <Save size={16} />
                {mutation.isPending ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/* ──────────────── Logo ──────────────── */

function LogoUploader({ companyId }: { companyId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  // 3 cm × 3 cm a 96 DPI ≈ 113×113 px (display)
  const logoUrl = api.companyLogoUrl(companyId) + `&v=${version}`;

  const pick = async (f?: File) => {
    if (!f) return;
    setError('');
    setBusy(true);
    try {
      await api.uploadCompanyLogo(companyId, f);
      setVersion((v) => v + 1);
      queryClient.invalidateQueries({ queryKey: ['company', companyId] });
    } catch (e: any) {
      setError(e.response?.data?.message || e.message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="flex items-center gap-4">
      <div className="flex-shrink-0 w-[113px] h-[113px] border-2 border-dashed border-gray-300 rounded-lg bg-gray-50 flex items-center justify-center overflow-hidden">
        <img
          key={version}
          src={logoUrl}
          alt="Logo"
          className="max-w-full max-h-full object-contain"
          onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
        />
      </div>
      <div className="flex-1 space-y-2">
        <p className="text-xs text-gray-600">
          Recomendado: cuadrado 300×300 px (PNG con fondo transparente). Se mostrará en
          una caja de aprox. 3×3 cm en cada factura PDF.
        </p>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/svg+xml,image/webp"
          hidden
          onChange={(e) => pick(e.target.files?.[0])}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-4 py-2 rounded-lg text-sm"
        >
          <ImageIcon size={16} />
          {busy ? 'Subiendo…' : 'Subir logo'}
        </button>
        {error && <p className="text-xs text-red-600">{error}</p>}
      </div>
    </div>
  );
}

/* ──────────────── CSD ──────────────── */

function CSDUploader({ companyId }: { companyId: string }) {
  const [cer, setCer] = useState<File | null>(null);
  const [key, setKey] = useState<File | null>(null);
  const [pwd, setPwd] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [regBusy, setRegBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const status = useQuery({
    queryKey: ['csd-status', companyId],
    queryFn: () => api.getCompanyUploadStatus(companyId),
  });
  const s = status.data?.data || {};

  /* Sube el CSD ya guardado a la bóveda del PAC (SW), para dejarlo listo antes
   * de timbrar y para probar el registro en PRUEBAS. El timbrado también lo hace
   * solo si hace falta; esto es el disparo manual. */
  const registrarEnPac = async () => {
    setMsg(null);
    setRegBusy(true);
    try {
      const r = await api.registrarCsdEnPac();
      setMsg({ type: r.success ? 'ok' : 'err', text: r.message });
    } catch (e: any) {
      setMsg({ type: 'err', text: e.response?.data?.message || e.message });
    } finally {
      setRegBusy(false);
    }
  };

  const submit = async () => {
    if (!cer || !key || !pwd) {
      setMsg({ type: 'err', text: 'Selecciona el .cer, el .key y captura la contraseña.' });
      return;
    }
    setMsg(null);
    setBusy(true);
    try {
      await api.uploadCompanyCSD(companyId, cer, key, pwd);
      setMsg({ type: 'ok', text: 'CSD guardado y contraseña cifrada en el servidor.' });
      setCer(null); setKey(null); setPwd('');
      status.refetch();
    } catch (e: any) {
      setMsg({ type: 'err', text: e.response?.data?.message || e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {s.has_cer && s.has_key && s.has_password && (
        <div className="text-xs bg-green-50 border border-green-200 text-green-800 rounded px-3 py-2">
          ✓ CSD cargado — última actualización: {s.csd_uploaded_at?.slice(0, 19).replace('T',' ')}
        </div>
      )}
      {/* Los dos errores más comunes al cargar el CSD: subir la e.firma en vez del
          sello, y que el navegador autocomplete la contraseña con una guardada. */}
      <div className="text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded px-3 py-2 space-y-0.5">
        <div>⚠️ Sube el <b>CSD (Certificado de Sello Digital)</b>, <b>no</b> la e.firma/FIEL — son archivos y contraseñas distintos.</div>
        <div>🔒 La contraseña es la del <b>CSD</b>. Si el navegador autocompletó el campo, bórralo y escríbela a mano (usa <b>«Ver»</b> para confirmar).</div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <FileBox
          label="Archivo .cer"
          accept=".cer,application/x-x509-ca-cert"
          file={cer}
          onPick={setCer}
        />
        <FileBox
          label="Archivo .key"
          accept=".key"
          file={key}
          onPick={setKey}
        />
      </div>
      <Field label="Contraseña del CSD">
        <div className="flex">
          <input
            type={showPwd ? 'text' : 'password'}
            value={pwd}
            onChange={(e) => setPwd(e.target.value)}
            className="input rounded-r-none"
            placeholder="••••••••"
            autoComplete="new-password"
          />
          <button
            type="button"
            onClick={() => setShowPwd((v) => !v)}
            className="bg-gray-100 hover:bg-gray-200 border border-l-0 border-gray-300 px-3 rounded-r-lg text-gray-600 text-sm"
          >
            {showPwd ? 'Ocultar' : 'Ver'}
          </button>
        </div>
      </Field>
      {msg && (
        <p className={`text-xs rounded px-3 py-2 ${
          msg.type === 'ok'
            ? 'bg-green-50 border border-green-200 text-green-700'
            : 'bg-red-50 border border-red-200 text-red-700'
        }`}>{msg.text}</p>
      )}
      <button
        type="button"
        onClick={submit}
        disabled={busy || !cer || !key || !pwd}
        className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-4 py-2 rounded-lg text-sm"
      >
        <KeyRound size={16} />
        {busy ? 'Guardando…' : 'Guardar CSD'}
      </button>
      {s.has_cer && s.has_key && s.has_password && (
        <div className="pt-1">
          <button
            type="button"
            onClick={registrarEnPac}
            disabled={regBusy}
            className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-4 py-2 rounded-lg text-sm"
          >
            <KeyRound size={16} />
            {regBusy ? 'Registrando en el PAC…' : 'Registrar CSD en el PAC (SW)'}
          </button>
          <p className="text-xs text-gray-500 mt-1">
            Sube el CSD a la bóveda del PAC según el ambiente de la empresa (PRUEBAS o PRODUCCIÓN),
            para que el timbrado no dependa de cargarlo a mano. El timbrado también lo intenta solo si hace falta.
          </p>
        </div>
      )}
      <p className="text-xs text-gray-500">
        La contraseña se almacena cifrada con AES-256-GCM. Sólo se usará al timbrar; nunca se
        regresa al frontend.
      </p>
    </div>
  );
}

function FileBox({
  label,
  accept,
  file,
  onPick,
}: {
  label: string;
  accept: string;
  file: File | null;
  onPick: (f: File | null) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div>
      <span className="text-sm font-medium text-gray-700 block mb-1">{label}</span>
      <input ref={ref} type="file" accept={accept} hidden onChange={(e) => onPick(e.target.files?.[0] || null)} />
      <button
        type="button"
        onClick={() => ref.current?.click()}
        className={`w-full text-left px-3 py-2 border-2 border-dashed rounded-lg text-sm ${
          file ? 'border-green-300 bg-green-50 text-green-800' : 'border-gray-300 bg-gray-50 text-gray-600 hover:bg-gray-100'
        }`}
      >
        {file ? `✓ ${file.name}` : 'Click para seleccionar…'}
      </button>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-gray-700 block mb-1">{label}</span>
      {children}
      {hint && <span className="text-xs text-gray-500 block mt-1">{hint}</span>}
    </label>
  );
}

function FieldRO({ label, value, mono }: { label: string; value?: string; mono?: boolean }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-gray-700 block mb-1">{label}</span>
      <input
        type="text"
        value={value || '—'}
        readOnly
        className={`input bg-gray-50 text-gray-700 ${mono ? 'font-mono' : ''}`}
      />
    </label>
  );
}

function Section({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 border-b border-gray-200 pb-1">
      {children}
    </h3>
  );
}

/**
 * MensajeCorreo — el cuerpo que acompaña a cada factura y a cada recibo.
 *
 * DOS COSAS, LAS DOS OPCIONALES
 *  · El PÁRRAFO DE LA CASA: la factura y el recibo de nómina ya traen su texto;
 *    esto se antepone a la firma y se escribe una sola vez (condiciones,
 *    teléfono de cobranza, lo que haga falta).
 *  · Los DATOS DE DEPÓSITO: antes salían en todo correo de cobro. Para un
 *    cliente nuevo son justo lo que necesita; para uno de años son ruido cada
 *    mes. Por eso nacen APAGADOS y se encienden a propósito.
 */
function MensajeCorreo({ companyId }: { companyId: string }) {
  const [texto, setTexto] = useState('');
  const [incluir, setIncluir] = useState(false);
  const [cargado, setCargado] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let vivo = true;
    api.getCompany(companyId)
      .then((r: any) => {
        if (!vivo) return;
        setTexto(r?.data?.mail_texto_adicional || '');
        setIncluir(r?.data?.mail_incluir_deposito === true);
        setCargado(true);
      })
      .catch(() => { if (vivo) setCargado(true); });
    return () => { vivo = false; };
  }, [companyId]);

  const save = async () => {
    setSaving(true); setMsg(null);
    try {
      await api.updateCompanyMailMensaje(companyId, {
        mail_texto_adicional: texto,
        mail_incluir_deposito: incluir,
      });
      setMsg({ kind: 'ok', text: '✓ Guardado. Así saldrán tus próximos correos.' });
    } catch (e: any) {
      setMsg({ kind: 'err', text: e?.response?.data?.message || e?.message || 'No se pudo guardar' });
    } finally { setSaving(false); }
  };

  return (
    <div className="space-y-3">
      <label className="block">
        <span className="block text-xs text-slate-500 mb-1">Texto adicional (opcional)</span>
        <textarea rows={3} value={texto} onChange={(e) => setTexto(e.target.value)}
          disabled={!cargado} className="input w-full font-sans"
          placeholder="Va entre el mensaje y la firma, en facturas y recibos de nómina. Se escribe una vez." />
      </label>

      <label className={`flex items-start gap-2.5 cursor-pointer rounded-lg border px-3 py-2.5 ${incluir ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-slate-50'}`}>
        <input type="checkbox" checked={incluir} disabled={!cargado}
          onChange={(e) => setIncluir(e.target.checked)} className="w-4 h-4 mt-0.5 accent-emerald-600" />
        <span className="text-sm">
          <b>Incluir los datos de depósito en los correos</b>
          <span className="block text-xs text-slate-600 mt-0.5">
            El bloque «Datos para tu pago» (banco, titular, CLABE y la referencia con el RFC y el folio).
            Apagado, no sale; en cada envío se puede encender para un cliente en particular.
          </span>
        </span>
      </label>

      {msg && (
        <p className={`text-xs ${msg.kind === 'ok' ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>
      )}

      <button type="button" onClick={save} disabled={saving || !cargado}
        className="px-4 py-2 text-sm bg-emerald-600 hover:bg-emerald-700 text-white rounded disabled:opacity-50">
        {saving ? 'Guardando…' : 'Guardar texto del correo'}
      </button>
    </div>
  );
}

/**
 * SMTPConfig — configura la cuenta de correo saliente de la empresa.
 * Los datos se guardan cifrados en `companies.mail_*`; el mailer los usa
 * como remitente en vez del SMTP central. Botón "Enviar prueba" para
 * verificar credenciales sin arriesgar una factura real.
 */
function SMTPConfig({ companyId }: { companyId: string }) {
  const [form, setForm] = useState({ mail_host: '', mail_port: 587, mail_secure: false, mail_user: '', mail_pass: '', mail_from: '' });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  /* LO GUARDADO SE MUESTRA.
   * El formulario arrancaba en blanco aunque la empresa ya tuviera su buzón
   * configurado: nadie podía ver qué estaba realmente grabado, y un remitente
   * mal guardado era invisible hasta que un correo rebotaba delante del cliente.
   * La contraseña NO se trae —vive cifrada y no tiene por qué bajar al navegador—;
   * dejarla vacía conserva la que está. */
  useEffect(() => {
    let vivo = true;
    api.getCompany(companyId).then((r: any) => {
      if (!vivo || !r?.data) return;
      const d = r.data;
      setForm((f) => ({
        ...f,
        mail_host: d.mail_host || '',
        mail_port: Number(d.mail_port) || 587,
        mail_secure: d.mail_secure === true,
        mail_user: d.mail_user || '',
        mail_from: d.mail_from || '',
      }));
    }).catch(() => undefined);
    return () => { vivo = false; };
  }, [companyId]);

  /* El remitente SIGUE al usuario mientras nadie lo escriba a mano. Antes la
   * copia era `mail_from || mail_user`, así que se quedaba con la PRIMERA LETRA
   * tecleada —al segundo carácter ya había valor y dejaba de copiar— y se
   * guardaba un From como «f». El servidor lo rechaza entero:
   * «501 <f>: sender address must contain a domain». */
  const [fromPropio, setFromPropio] = useState(false);
  const esDireccion = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim());
  const remitente = (fromPropio ? form.mail_from : (form.mail_from || form.mail_user)).trim();

  const save = async () => {
    if (!esDireccion(remitente)) {
      setMsg({ kind: 'err', text: 'El remitente tiene que ser una dirección completa, con dominio (p. ej. facturas@tudominio.mx).' });
      return;
    }
    setSaving(true); setMsg(null);
    try {
      await api.updateCompanySMTP(companyId, { ...form, mail_from: remitente });
      setForm((f) => ({ ...f, mail_from: remitente, mail_pass: '' }));
      setMsg({ kind: 'ok', text: `✓ SMTP guardado. Tus correos saldrán desde ${remitente}.` });
    } catch (e: any) {
      setMsg({ kind: 'err', text: e?.response?.data?.message || e?.message || 'Error al guardar SMTP' });
    } finally { setSaving(false); }
  };

  const testIt = async () => {
    setTesting(true); setMsg(null);
    try {
      const r = await api.testCompanySMTP(companyId);
      setMsg({ kind: 'ok', text: r?.message || 'Correo de prueba enviado' });
    } catch (e: any) {
      setMsg({ kind: 'err', text: e?.message || 'Falló envío de prueba' });
    } finally { setTesting(false); }
  };

  const preset = (host: string, port: number, secure: boolean) =>
    setForm({ ...form, mail_host: host, mail_port: port, mail_secure: secure });

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-600">
        Configura tu propio correo para que las facturas salgan desde tu buzón (ej. <b>facturas@tudominio.mx</b>) en lugar del
        buzón central de la plataforma. Se guarda cifrada tu contraseña — nadie más puede leerla.
      </p>

      {/* Presets rápidos de los SMTP más comunes en México.
          Hotmail, Outlook.com y Live comparten el mismo servidor de Microsoft
          (smtp-mail.outlook.com), distinto del de Office 365 empresarial. */}
      <div className="flex flex-wrap gap-2 text-xs">
        <span className="text-slate-500 self-center">Preset:</span>
        <button type="button" onClick={() => preset('smtp.hostinger.com', 465, true)} className="px-2 py-1 border rounded hover:bg-slate-50">Hostinger (465 SSL)</button>
        <button type="button" onClick={() => preset('smtp.gmail.com', 587, false)} className="px-2 py-1 border rounded hover:bg-slate-50">Gmail (587 TLS)</button>
        <button type="button" onClick={() => preset('smtp-mail.outlook.com', 587, false)} className="px-2 py-1 border rounded hover:bg-slate-50">Hotmail / Outlook / Live</button>
        <button type="button" onClick={() => preset('smtp.office365.com', 587, false)} className="px-2 py-1 border rounded hover:bg-slate-50">Office365</button>
        <button type="button" onClick={() => preset('smtp.zoho.com', 587, false)} className="px-2 py-1 border rounded hover:bg-slate-50">Zoho</button>
        <button type="button" onClick={() => preset('127.0.0.1', 1025, false)} className="px-2 py-1 border rounded hover:bg-slate-50">Proton (Bridge)</button>
        <button type="button" onClick={() => preset('smtp.mail.yahoo.com', 465, true)} className="px-2 py-1 border rounded hover:bg-slate-50">Yahoo</button>
        <button type="button" onClick={() => preset('mail.tudominio.com', 465, true)} className="px-2 py-1 border rounded hover:bg-slate-50">cPanel genérico</button>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <label className="block col-span-2">
          <span className="block text-xs text-slate-500 mb-1">Servidor SMTP (host)</span>
          <input value={form.mail_host} onChange={e => setForm({ ...form, mail_host: e.target.value })} placeholder="smtp.tudominio.com" className="input" />
        </label>
        <label className="block">
          <span className="block text-xs text-slate-500 mb-1">Puerto</span>
          <input type="number" value={form.mail_port} onChange={e => setForm({ ...form, mail_port: Number(e.target.value) || 587, mail_secure: Number(e.target.value) === 465 })} className="input" />
        </label>

        <label className="block col-span-2">
          <span className="block text-xs text-slate-500 mb-1">Usuario / correo</span>
          <input value={form.mail_user}
            onChange={e => setForm({ ...form, mail_user: e.target.value, mail_from: fromPropio ? form.mail_from : e.target.value })}
            placeholder="facturas@tudominio.com" className="input" />
        </label>
        <label className="block">
          <span className="block text-xs text-slate-500 mb-1">SSL/TLS</span>
          <select value={String(form.mail_secure)} onChange={e => setForm({ ...form, mail_secure: e.target.value === 'true' })} className="input">
            <option value="false">STARTTLS (587)</option>
            <option value="true">SSL directo (465)</option>
          </select>
        </label>

        <label className="block col-span-2">
          <span className="block text-xs text-slate-500 mb-1">Contraseña / App-password</span>
          <input type="password" value={form.mail_pass} onChange={e => setForm({ ...form, mail_pass: e.target.value })} placeholder="•••••••• (deja vacío para conservar la actual)" className="input" />
        </label>
        <label className="block">
          <span className="block text-xs text-slate-500 mb-1">Remitente (From)</span>
          <input value={form.mail_from}
            onChange={e => { setFromPropio(true); setForm({ ...form, mail_from: e.target.value }); }}
            placeholder="Igual al usuario" className="input" />
        </label>
      </div>

      {/* Qué va a ver el cliente en el «De:». Dicho aquí, un remitente incompleto
          se nota ANTES de guardar y no cuando un correo rebota delante de él. */}
      <p className={`text-xs ${esDireccion(remitente) ? 'text-slate-600' : 'text-rose-700'}`}>
        {remitente
          ? (esDireccion(remitente)
              ? <>Tus correos saldrán desde <b>{remitente}</b>.</>
              : <>«{remitente}» no es una dirección completa: el servidor rechaza todo envío cuyo remitente no traiga dominio.</>)
          : <>Captura el usuario para fijar el remitente. Si dejas esto vacío, los correos salen por el buzón central del despacho.</>}
      </p>

      <div className="text-[11px] text-slate-500 space-y-1">
        <p>💡 <b>Gmail</b> y <b>Yahoo</b> no aceptan tu contraseña normal: activa la verificación en dos pasos y genera una <b>contraseña de aplicación</b> (Gmail: myaccount.google.com/apppasswords).</p>
        <p>💡 <b>Hotmail, Outlook.com y Live</b> comparten servidor (<code>smtp-mail.outlook.com</code>), que es distinto del de Office 365 empresarial. Si tu cuenta trae 2FA, también necesita contraseña de aplicación.</p>
        <p className="text-amber-700">⚠️ <b>Proton no tiene SMTP público.</b> Solo sale correo a través de Proton Mail Bridge, que es una aplicación de paga que corre en tu equipo y escucha en 127.0.0.1. Eso significa que <b>no funciona desde un servidor en la nube</b>: sirve si el sistema corre en tu máquina, no en Render. Si tu correo es Proton, lo práctico es dejar el buzón central de la plataforma o usar otro proveedor para el envío.</p>
      </div>

      <div className="flex gap-2 justify-end pt-2">
        <button type="button" onClick={testIt} disabled={testing || !form.mail_host || !form.mail_user} className="px-4 py-2 text-sm border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-50">
          {testing ? 'Enviando prueba…' : '📧 Enviar correo de prueba'}
        </button>
        <button type="button" onClick={save} disabled={saving || !form.mail_host || !form.mail_user} className="px-4 py-2 text-sm bg-emerald-600 hover:bg-emerald-700 text-white rounded disabled:opacity-50">
          {saving ? 'Guardando…' : 'Guardar SMTP'}
        </button>
      </div>

      {msg && (
        <p className={`text-sm ${msg.kind === 'ok' ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</p>
      )}
    </div>
  );
}
