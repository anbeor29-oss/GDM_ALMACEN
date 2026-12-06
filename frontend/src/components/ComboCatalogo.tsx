/**
 * ComboCatalogo — los tres combos que todo el mundo busca escribiendo:
 * **cliente, proveedor y producto**.
 *
 * Son envolturas delgadas sobre `ComboBuscable`, que ya trae el motor de
 * teclado (↑ ↓, Enter, Tab, Esc), el filtrado y el panel flotante que no recorta
 * la tabla. Aquí sólo vive lo propio de cada catálogo: de dónde sale la lista,
 * por qué campos se busca y cómo se dibuja cada renglón.
 *
 * POR QUÉ EXISTEN. Un `<select>` con 400 clientes obliga a bajar con el ratón
 * hasta encontrarlo, y en una pantalla de captura eso es el cuello de botella:
 * se teclean las tres primeras letras y ya. Se busca por **nombre y por RFC**
 * (el proveedor por su nombre viejo también), y el producto además por **SKU y
 * código de barras**, que es como lo tiene en la mano quien captura.
 *
 * CÓMO SE USA.
 *   <ComboCliente value={customerId} onChange={setCustomerId} />
 *   <ComboProducto modo="descripcion" value={linea.description}
 *                  onElegir={(p) => llenarLinea(p)} libre />
 *
 * `onElegir` recibe el REGISTRO COMPLETO, no el texto: así se llenan precio,
 * unidad SAT o domicilio sin volver a buscarlo por el nombre —que se rompe en
 * cuanto hay dos que se llaman igual—.
 *
 * LA LISTA SE CARGA UNA VEZ y se comparte entre pantallas (react-query con la
 * misma clave y 5 minutos de vigencia). El filtrado es en el navegador: va de
 * sobra hasta unos miles de registros. Si algún día un catálogo pasa de ahí,
 * lo que toca es buscar en el servidor, no subir el tope.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ComboBuscable, type OpcionCombo } from '@/components/ComboBuscable';
import api from '@/services/api';

/** Tope de registros que se traen para buscar en el navegador. */
export const TOPE_CATALOGO = 1000;

const txt = (v: any) => String(v ?? '').trim();

/* ── Normalizadores ────────────────────────────────────────────────────────
 * Cada endpoint llama a las cosas a su manera (`business_name`, `name`,
 * `nombre`…). Se normaliza aquí para que las pantallas no tengan que saberlo. */
export const nombreDe = (x: any): string =>
  txt(x?.business_name) || txt(x?.name) || txt(x?.nombre) || txt(x?.razon_social) || '';

const rfcDe = (x: any): string => {
  const r = txt(x?.rfc);
  return !r || r.toUpperCase().startsWith('SINRFC-') ? '' : r.toUpperCase();
};

/* ── Datos ─────────────────────────────────────────────────────────────── */

export function useClientes(habilitado = true) {
  const q = useQuery({
    queryKey: ['catalogo-clientes', TOPE_CATALOGO],
    queryFn: () => api.getCustomers(1, TOPE_CATALOGO, { sortBy: 'name', sortOrder: 'ASC' }),
    staleTime: 5 * 60 * 1000,
    enabled: habilitado,
  });
  const d: any = q.data;
  return (d?.data?.customers || d?.data || []) as any[];
}

export function useProveedores(habilitado = true) {
  const q = useQuery({
    queryKey: ['catalogo-proveedores', TOPE_CATALOGO],
    queryFn: () => api.listSuppliers({ limit: TOPE_CATALOGO }),
    staleTime: 5 * 60 * 1000,
    enabled: habilitado,
  });
  const d: any = q.data;
  return (d?.data?.suppliers || d?.data || []) as any[];
}

export function useProductos(habilitado = true) {
  const q = useQuery({
    queryKey: ['catalogo-productos', TOPE_CATALOGO],
    queryFn: () => api.getProducts(1, TOPE_CATALOGO),
    staleTime: 5 * 60 * 1000,
    enabled: habilitado,
  });
  const d: any = q.data;
  return (d?.data?.products || d?.data || []) as any[];
}

/* ── Dibujo común ──────────────────────────────────────────────────────── */

function Renglon({ titulo, nota }: { titulo: string; nota?: string }) {
  return (
    <span className="flex flex-col min-w-0">
      <span className="truncate">{titulo}</span>
      {nota ? <span className="text-[11px] text-gray-500 truncate">{nota}</span> : null}
    </span>
  );
}

const renderDosRenglones = (o: OpcionCombo) => <Renglon titulo={o.etiqueta} nota={o.nota} />;

/* ── Cliente ───────────────────────────────────────────────────────────── */

export function ComboCliente({
  value, onChange, onElegir, items, placeholder = 'Buscar cliente por nombre o RFC…',
  className = '', inputClassName = '', autoFocus = false, anchoMinimo = 360, vacio,
}: {
  /** Id del cliente. */
  value: string | null | undefined;
  onChange: (id: string) => void;
  /** El registro completo, para llenar domicilio, régimen, etc. */
  onElegir?: (cliente: any) => void;
  /** Lista ya cargada por la pantalla (evita pedirla otra vez). */
  items?: any[];
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  autoFocus?: boolean;
  anchoMinimo?: number;
  /** Renglon de «todos» para los filtros (deja volver a vaciarlo). */
  vacio?: string;
}) {
  const propios = useClientes(!items);
  const lista = items || propios;

  const opciones = useMemo<OpcionCombo[]>(() => lista.map((c: any) => {
    const rfc = rfcDe(c);
    return {
      valor: String(c.id),
      etiqueta: nombreDe(c) || rfc || '(sin nombre)',
      nota: [rfc, txt(c.postal_code) && `CP ${txt(c.postal_code)}`].filter(Boolean).join(' · ') || undefined,
      dato: c,
    };
  }), [lista]);

  const conVacio = useMemo<OpcionCombo[]>(
    () => (vacio ? [{ valor: '', etiqueta: vacio }, ...opciones] : opciones), [opciones, vacio]);

  return (
    <ComboBuscable
      opciones={conVacio}
      value={value || ''}
      onChange={onChange}
      onElegirOpcion={(o) => onElegir?.(o.dato)}
      placeholder={placeholder}
      className={className}
      inputClassName={inputClassName}
      autoFocus={autoFocus}
      anchoMinimo={anchoMinimo}
      renderOpcion={renderDosRenglones}
    />
  );
}

/* ── Proveedor ─────────────────────────────────────────────────────────── */

export function ComboProveedor({
  value, onChange, onElegir, items, placeholder = 'Buscar proveedor por nombre o RFC…',
  className = '', inputClassName = '', autoFocus = false, anchoMinimo = 360, vacio,
}: {
  value: string | null | undefined;
  onChange: (id: string) => void;
  onElegir?: (proveedor: any) => void;
  items?: any[];
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  autoFocus?: boolean;
  anchoMinimo?: number;
  /** Renglon de «todos» para los filtros (deja volver a vaciarlo). */
  vacio?: string;
}) {
  const propios = useProveedores(!items);
  const lista = items || propios;

  const opciones = useMemo<OpcionCombo[]>(() => lista.map((s: any) => {
    const rfc = rfcDe(s);
    return {
      valor: String(s.id),
      etiqueta: nombreDe(s) || rfc || '(sin nombre)',
      nota: rfc || 'sin RFC',
      dato: s,
    };
  }), [lista]);

  const conVacio = useMemo<OpcionCombo[]>(
    () => (vacio ? [{ valor: '', etiqueta: vacio }, ...opciones] : opciones), [opciones, vacio]);

  return (
    <ComboBuscable
      opciones={conVacio}
      value={value || ''}
      onChange={onChange}
      onElegirOpcion={(o) => onElegir?.(o.dato)}
      placeholder={placeholder}
      className={className}
      inputClassName={inputClassName}
      autoFocus={autoFocus}
      anchoMinimo={anchoMinimo}
      renderOpcion={renderDosRenglones}
    />
  );
}

/* ── Producto ──────────────────────────────────────────────────────────── */

/**
 * `modo` dice qué queda ESCRITO en la caja al elegir, porque no es lo mismo la
 * columna «Clave» de una cotización que la «Descripción» de una factura:
 *   · 'sku'         → la clave interna.
 *   · 'descripcion' → el nombre del producto.
 *
 * Con `libre` (el normal en captura) se admite texto que no está en el catálogo:
 * no todo lo que se factura es una pieza dada de alta.
 */
export function ComboProducto({
  value, onChange, onElegir, items, modo = 'descripcion', libre = true,
  placeholder, className = '', inputClassName = '', autoFocus = false,
  mayusculas = false, anchoMinimo = 420,
}: {
  /** El TEXTO del campo (clave o descripción, según `modo`). */
  value: string | null | undefined;
  onChange: (texto: string) => void;
  onElegir?: (producto: any) => void;
  items?: any[];
  modo?: 'sku' | 'descripcion';
  libre?: boolean;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  autoFocus?: boolean;
  /** Guarda en MAYÚSCULAS lo que se teclee (las descripciones del CFDI van así). */
  mayusculas?: boolean;
  anchoMinimo?: number;
}) {
  const propios = useProductos(!items);
  const lista = items || propios;

  const opciones = useMemo<OpcionCombo[]>(() => lista.map((p: any) => {
    const sku = txt(p.sku);
    const nombre = txt(p.name) || txt(p.nombre);
    const precio = p.base_price != null && Number(p.base_price) > 0
      ? `$ ${Number(p.base_price).toLocaleString('es-MX', { minimumFractionDigits: 2 })}` : '';
    return {
      valor: modo === 'sku' ? (sku || nombre) : (nombre || sku),
      etiqueta: modo === 'sku'
        ? [sku, nombre].filter(Boolean).join(' — ')
        : [nombre, sku && `(${sku})`].filter(Boolean).join(' '),
      nota: [txt(p.clave_sat) && `SAT ${txt(p.clave_sat)}`, txt(p.unit_code), txt(p.barcode), precio]
        .filter(Boolean).join(' · ') || undefined,
      dato: p,
    };
  }), [lista, modo]);

  return (
    <ComboBuscable
      opciones={opciones}
      value={value || ''}
      onChange={(t) => onChange(mayusculas ? t.toUpperCase() : t)}
      onElegirOpcion={(o) => onElegir?.(o.dato)}
      placeholder={placeholder ?? (modo === 'sku' ? 'Clave…' : 'Descripción o clave…')}
      className={className}
      inputClassName={inputClassName}
      autoFocus={autoFocus}
      libre={libre}
      anchoMinimo={anchoMinimo}
      renderOpcion={renderDosRenglones}
    />
  );
}

/**
 * Igual que `ComboProducto` pero guardando el **id**, que es lo que esperan los
 * filtros (Kárdex, reportes): ahí no se captura texto, se señala una pieza.
 */
export function ComboProductoId({
  value, onChange, onElegir, items, placeholder = 'Buscar producto por nombre, clave o código…',
  className = '', inputClassName = '', vacio, anchoMinimo = 420,
}: {
  value: string | null | undefined;
  onChange: (id: string) => void;
  onElegir?: (producto: any) => void;
  items?: any[];
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  vacio?: string;
  anchoMinimo?: number;
}) {
  const propios = useProductos(!items);
  const lista = items || propios;

  const opciones = useMemo<OpcionCombo[]>(() => {
    const base = lista.map((p: any) => ({
      valor: String(p.id),
      etiqueta: [txt(p.sku), txt(p.name) || txt(p.nombre)].filter(Boolean).join(' · '),
      nota: [txt(p.clave_sat) && `SAT ${txt(p.clave_sat)}`, txt(p.unit_code), txt(p.barcode)]
        .filter(Boolean).join(' · ') || undefined,
      dato: p,
    }));
    return vacio ? [{ valor: '', etiqueta: vacio }, ...base] : base;
  }, [lista, vacio]);

  return (
    <ComboBuscable
      opciones={opciones}
      value={value || ''}
      onChange={onChange}
      onElegirOpcion={(o) => onElegir?.(o.dato)}
      placeholder={placeholder}
      className={className}
      inputClassName={inputClassName}
      anchoMinimo={anchoMinimo}
      renderOpcion={renderDosRenglones}
    />
  );
}

export default { ComboCliente, ComboProveedor, ComboProducto, ComboProductoId };
