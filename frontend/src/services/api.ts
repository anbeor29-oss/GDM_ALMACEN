/**
 * API Service
 * Centralized API client for all backend calls
 */

import { guardarEnCarpeta } from '@/utils/carpeta-descargas';
import axios, { AxiosInstance, AxiosError } from 'axios';
import { APIResponse, Invoice, Customer, Product } from '@/types';
import type { IsnConfig } from '@/types/isn';
import { getToken, getRefreshToken, setToken, clearSession } from '@/utils/authStorage';
import { conBase } from '@/utils/ruta-base';

// En dev, Vite hace proxy de /api → localhost:3000 (ver vite.config.ts).
// En prod (Render), VITE_API_BASE apunta al servicio backend.
// Fallback a '/api' cuando la env no está definida (comportamiento local histórico).
const API_BASE_URL = import.meta.env.VITE_API_BASE
  ? `${String(import.meta.env.VITE_API_BASE).replace(/\/+$/, '')}/api/v1`
  : '/api/v1';

/** `?origen=contabilidad` en las cédulas: alimentarlas de las pólizas en vez de
 *  los CFDI. Sin valor, o 'cfdi', no se manda nada y el backend usa CFDI. */
const qOrigen = (origen?: string) =>
  origen && origen !== 'cfdi' ? `?origen=${encodeURIComponent(origen)}` : '';

class APIClient {
  private client: AxiosInstance;

  constructor() {
    this.client = axios.create({
      baseURL: API_BASE_URL,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    // Add token to requests (sessionStorage es la única fuente de verdad del token).
    this.client.interceptors.request.use((config) => {
      const token = getToken();
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
      return config;
    });

    // Handle response errors — normaliza CUALQUIER respuesta de error a un
    // mensaje legible en error.message + error.response.data.message para que
    // los alerts del UI nunca muestren "Unexpected token 'n', 'null' is not
    // valid JSON" ni "Request failed with status code 400" sin contexto.
    this.client.interceptors.response.use(
      (response) => response,
      async (error: AxiosError) => {
        // 401: antes CUALQUIER 401 mandaba directo a /login — al expirar el access
        // token, sacaba al usuario a media jornada. Ahora se intenta REFRESCAR el
        // token una vez y reintentar la petición; sólo si no se puede (sin refresh
        // token, el refresh falló, o ya se reintentó) se cierra la sesión.
        const original: any = error.config || {};
        const status0 = error.response?.status || 0;
        const url0 = String(original.url || '');
        const esLlamadaAuth = url0.includes('/auth/login') || url0.includes('/auth/refresh');
        if (status0 === 401 && !esLlamadaAuth) {
          const rt = getRefreshToken();
          if (!original._retry && rt) {
            original._retry = true;
            try {
              const resp = await this.client.post<APIResponse<any>>('/auth/refresh', { refreshToken: rt });
              const nuevo = (resp.data as any)?.data?.token;
              if (nuevo) {
                setToken(nuevo);
                original.headers = { ...(original.headers || {}), Authorization: `Bearer ${nuevo}` };
                return this.client(original);   // reintenta con el token nuevo
              }
            } catch { /* el refresh falló → se cierra sesión abajo */ }
          }
          clearSession();
          // conBase: en hcgm.com.mx la app vive en /erp/, así que el login es
          // /erp/login. Sin la base, se iba a la raíz (/login → 404) y además la
          // comparación con '/login' nunca casaba (el pathname real trae /erp/).
          const rutaLogin = conBase('/login');
          if (typeof window !== 'undefined' && window.location.pathname !== rutaLogin) {
            window.location.href = rutaLogin;
          }
        }
        const r: any = error.response;
        const status = r?.status || 0;
        const friendly = (msg: string): string =>
          (msg || '').trim() || `Error HTTP ${status}` || 'Error desconocido';

        try {
          if (r?.data instanceof Blob) {
            const txt = await r.data.text().catch(() => '');
            let parsed: any = null;
            try { parsed = JSON.parse(txt); } catch { /* no era JSON */ }

            if (parsed && typeof parsed === 'object' && parsed.message) {
              r.data = parsed;
              (error as any).message = friendly(parsed.message);
            } else {
              const msg = friendly(txt);
              r.data = { message: msg };
              (error as any).message = msg;
            }
          } else if (r?.data && typeof r.data === 'object' && r.data.message) {
            (error as any).message = friendly(r.data.message);
          } else if (typeof r?.data === 'string') {
            const msg = friendly(r.data);
            r.data = { message: msg };
            (error as any).message = msg;
          } else if (status) {
            // No hay body usable — al menos ponemos el status
            (error as any).message = `Error HTTP ${status}`;
            if (r) r.data = { message: (error as any).message };
          }
        } catch (e) {
          // El interceptor JAMÁS debe lanzar un error que reemplace al original
          // con un mensaje de "Unexpected token..." al usuario.
          (error as any).message = friendly((error as any).message);
        }
        return Promise.reject(error);
      }
    );
  }

  /**
   * Auth endpoints
   */
  async login(email: string, password: string) {
    const response = await this.client.post<APIResponse<any>>('/auth/login', {
      email,
      password,
    });
    return response.data;
  }

  /* ── Alta pública de prueba (self-service, 72 h) ── */
  async registrarPrueba(payload: { rfc: string; razonSocial: string; cp: string; regimen: string; correo: string; nombre?: string; telefono?: string }) {
    const r = await this.client.post<APIResponse<any>>('/onboarding/registro', payload);
    return r.data; // { success, message, data: { correo, passwordTemporal } }
  }
  async getOnboardingEstado() {
    const r = await this.client.get<APIResponse<any>>('/onboarding/estado');
    return r.data; // { success, data: { estado, firmado, horasRestantes, ... } }
  }
  /** Vencimiento del sello (CSD) y la e.firma: { sellos, minDias, nivel }. */
  async getVigencias() {
    const r = await this.client.get<APIResponse<any>>('/vigencias');
    return r.data;
  }
  async solicitarDemo(payload: { contacto?: string; correo?: string; telefono?: string; mensaje?: string }) {
    const r = await this.client.post<APIResponse<any>>('/onboarding/demo', payload);
    return r.data;
  }
  /* Bandeja de demos (súper admin). */
  async getDemos(pendientes = false) {
    const r = await this.client.get<APIResponse<any>>('/onboarding/demos', { params: pendientes ? { pendientes: 'true' } : {} });
    return r.data;
  }
  async atenderDemoAdmin(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/onboarding/demos/${id}/atender`, {});
    return r.data;
  }
  async getFirmas(pendientes = false) {
    const r = await this.client.get<APIResponse<any>>('/onboarding/firmas', { params: pendientes ? { pendientes: 'true' } : {} });
    return r.data;
  }
  async atenderFirma(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/onboarding/firmas/${id}/atender`, {});
    return r.data;
  }

  /** Empresas a las que este usuario tiene acceso (multi-empresa). */
  async misEmpresas() {
    const r = await this.client.get<APIResponse<Array<{
      id: string; rfc: string; business_name: string;
      work_group: string | null; is_default: boolean;
      opinion_negativa?: number;
    }>>>('/auth/companies');
    return r.data;
  }

  /** Resumen de DESPACHO para el Dashboard: cartera agregada (físicas/morales y
   *  opiniones 32-D SAT e IMSS) cuando las empresas pertenecen a un despacho. */
  async getDespachoResumen() {
    const r = await this.client.get<APIResponse<{
      despacho: null | {
        nombre: string; total: number; morales: number; fisicas: number; otras: number;
        sat: { positiva: number; negativa: number; sinOpinion: number };
        imss: { positiva: number; negativa: number; sinOpinion: number };
      };
    }>>('/auth/despacho-resumen');
    return r.data;
  }

  /** Cambia la empresa activa. Devuelve un token NUEVO que hay que guardar. */
  async cambiarEmpresa(companyId: string) {
    const r = await this.client.post<APIResponse<{
      token: string;
      company: { id: string; rfc: string; business_name: string };
      workGroup: string;
    }>>('/auth/switch-company', { companyId });
    return r.data;
  }

  async logout() {
    return this.client.post('/auth/logout');
  }

  async changePassword(oldPassword: string, newPassword: string) {
    const r = await this.client.post('/auth/change-password', { oldPassword, newPassword });
    return r.data;
  }

  async refreshToken(refreshToken: string) {
    const response = await this.client.post<APIResponse<any>>('/auth/refresh', {
      refreshToken,
    });
    return response.data;
  }

  /**
   * Invoices endpoints
   */
  async getInvoices(page: number = 1, limit: number = 10, filters?: any) {
    const response = await this.client.get<APIResponse<any>>('/invoices', {
      params: { page, limit, ...filters },
    });
    return response.data;
  }

  async getInvoice(invoiceId: string) {
    const response = await this.client.get<APIResponse<Invoice>>(`/invoices/${invoiceId}`);
    return response.data;
  }

  async createInvoice(data: any) {
    const response = await this.client.post<APIResponse<Invoice>>('/invoices', data);
    return response.data;
  }

  async updateInvoice(invoiceId: string, data: any) {
    const response = await this.client.put<APIResponse<Invoice>>(`/invoices/${invoiceId}`, data);
    return response.data;
  }

  async deleteInvoice(invoiceId: string) {
    const response = await this.client.delete(`/invoices/${invoiceId}`);
    return response.data;
  }

  async changeInvoiceStatus(invoiceId: string, status: string) {
    const response = await this.client.put<APIResponse<Invoice>>(
      `/invoices/${invoiceId}/status`,
      { status }
    );
    return response.data;
  }

  /**
   * Customers endpoints
   */
  async getCustomers(page: number = 1, limit: number = 10, opts?: { sortBy?: string; sortOrder?: 'ASC' | 'DESC' }) {
    const response = await this.client.get<APIResponse<any>>('/customers', {
      params: { page, limit, sortBy: opts?.sortBy, sortOrder: opts?.sortOrder },
    });
    return response.data;
  }

  /**
   * Sube un PDF de Constancia de Situación Fiscal y devuelve campos extraídos.
   */
  async extractCSF(pdfFile: File) {
    const fd = new FormData();
    fd.append('pdf', pdfFile);
    const response = await this.client.post<APIResponse<any>>('/csf/extract', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  }

  async getCustomer(customerId: string) {
    const response = await this.client.get<APIResponse<Customer>>(`/customers/${customerId}`);
    return response.data;
  }

  async createCustomer(data: any) {
    const response = await this.client.post<APIResponse<Customer>>('/customers', data);
    return response.data;
  }

  async updateCustomer(customerId: string, data: any) {
    const response = await this.client.put<APIResponse<any>>(
      `/customers/${customerId}`,
      data
    );
    return response.data;
  }

  async deleteCustomer(customerId: string) {
    return this.client.delete(`/customers/${customerId}`);
  }

  async deleteProduct(productId: string) {
    return this.client.delete(`/products/${productId}`);
  }

  /**
   * Warehouses endpoints (módulo ALMACEN §7)
   */
  async getWarehouses(includeInactive = false) {
    /* El tipo va escrito, no `any`: la lista viene DENTRO de `warehouses`, y con
     * `any` una pantalla podia tratar la respuesta como si fuera la lista sin
     * que el compilador dijera nada. Reventaba al abrirla. */
    const r = await this.client.get<APIResponse<{ warehouses: any[] }>>('/warehouses', {
      params: { includeInactive },
    });
    return r.data;
  }

  async createWarehouse(data: {
    code: string; name: string; address?: string;
    postalCode?: string; street?: string; extNumber?: string; intNumber?: string;
    colonia?: string; municipio?: string; estado?: string;
    /** Nombre legible del estado. Solo para armar el domicilio que se muestra;
     *  lo que se guarda como estado es la clave SAT. */
    estadoNombre?: string;
  }) {
    const r = await this.client.post<APIResponse<any>>('/warehouses', data);
    return r.data;
  }

  async updateWarehouse(
    id: string,
    data: {
      name?: string; address?: string; isActive?: boolean; isDefault?: boolean;
      postalCode?: string; street?: string; extNumber?: string; intNumber?: string;
      colonia?: string; municipio?: string; estado?: string; estadoNombre?: string;
    }
  ) {
    const r = await this.client.put<APIResponse<any>>(`/warehouses/${id}`, data);
    return r.data;
  }

  /* ─── Promoción: prueba de cortesía y cobro prepago prorrateado ─── */
  async promoEstadoPrueba() {
    const r = await this.client.get('/admin/promocion/prueba');
    return r.data;
  }
  async promoActivarPrueba(companyId: string) {
    const r = await this.client.post(`/admin/promocion/prueba/${companyId}`);
    return r.data;
  }
  /** Catálogo de paquetes con los precios que de verdad cobra el cierre. */
  async promoPaquetes() {
    const r = await this.client.get('/admin/promocion/paquetes');
    return r.data;
  }
  async promoCotizar(packageCode: string, desde?: string) {
    const q = new URLSearchParams({ packageCode });
    if (desde) q.set('desde', desde);
    const r = await this.client.get(`/admin/promocion/cotizar?${q}`);
    return r.data;
  }
  async promoCobros(status = 'PENDING') {
    const r = await this.client.get(`/admin/promocion/cobros?status=${status}`);
    return r.data;
  }
  async promoGenerarCobro(companyId: string, packageCode: string, desde?: string) {
    const r = await this.client.post('/admin/promocion/cobros', { companyId, packageCode, desde });
    return r.data;
  }
  async promoRegistrarPago(chargeId: string, nota?: string) {
    const r = await this.client.post(`/admin/promocion/cobros/${chargeId}/pagado`, { nota });
    return r.data;
  }
  async promoReavisar(chargeId: string) {
    const r = await this.client.post(`/admin/promocion/cobros/${chargeId}/avisar`);
    return r.data;
  }
  async promoFacturar(chargeId: string) {
    const r = await this.client.post(`/admin/promocion/cobros/${chargeId}/facturar`);
    return r.data;
  }

  async deleteWarehouse(id: string) {
    return this.client.delete(`/warehouses/${id}`);
  }

  /**
   * Inventory endpoints (módulo ALMACEN §1, §2, §7, §10)
   */
  async getInventoryStock(params?: {
    warehouseId?: string;
    search?: string;
    belowMin?: boolean;
    limit?: number;
    offset?: number;
  }) {
    const r = await this.client.get<APIResponse<any>>('/inventory/stock', { params });
    return r.data;
  }

  async getKardex(params?: {
    productId?: string;
    warehouseId?: string;
    type?: string;
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
  }) {
    const r = await this.client.get<APIResponse<any>>('/inventory/kardex', { params });
    return r.data;
  }

  async adjustInventory(data: {
    productId: string;
    warehouseId: string;
    direction?: 'IN' | 'OUT';
    movementType?: 'SHRINKAGE' | 'THEFT' | 'DAMAGED' | 'CUSTOMER_RETURN' | 'SUPPLIER_RETURN';
    quantity: number;
    unitCost?: number;
    reason: string;
  }) {
    const r = await this.client.post<APIResponse<any>>('/inventory/adjust', data);
    return r.data;
  }

  async transferInventory(data: {
    productId: string;
    warehouseFromId: string;
    warehouseToId: string;
    quantity: number;
    reason?: string;
  }) {
    const r = await this.client.post<APIResponse<any>>('/inventory/transfer', data);
    return r.data;
  }

  /** Plantilla de mínimos y máximos (llena con lo actual). */
  async descargarPlantillaMinMax() {
    const r = await this.client.get('/inventory/stock-limits/plantilla', { responseType: 'blob' });
    const blob = new Blob([r.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    await this.downloadFile(blob, 'Plantilla_minimos_maximos.xlsx');
  }
  /** Sube el Excel: `aplicar=false` enseña cambios y errores; `true` guarda (todo o nada). */
  async importarMinMax(archivo: File, aplicar: boolean) {
    const fd = new FormData();
    fd.append('archivo', archivo);
    const r = await this.client.post<APIResponse<any>>(`/inventory/stock-limits/importar?aplicar=${aplicar ? 1 : 0}`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: 300000,
    });
    return r.data;
  }

  async setStockLimits(data: {
    productId: string;
    warehouseId: string;
    stockMinimum: number;
    stockMaximum: number;
  }) {
    const r = await this.client.put<APIResponse<any>>('/inventory/stock-limits', data);
    return r.data;
  }

  /**
   * Inventory reports endpoints (§12 + dashboard)
   */
  /** Kardex MENSUAL: la historia de un producto en un mes, con saldo corrido.
   *
   *  No confundir con `getKardex`, que ya existía y devuelve el listado crudo
   *  de movimientos filtrable por fechas. Éste responde a la pregunta del
   *  reporte —de cuánto partí, qué entró, qué salió, con qué cerré— y por eso
   *  lleva otro nombre en vez de sobrecargar el que ya estaba. */
  async getKardexMensual(p: { productId: string; anio: number; mes: number; warehouseId?: string }) {
    const q = new URLSearchParams({ productId: p.productId, anio: String(p.anio), mes: String(p.mes) });
    if (p.warehouseId) q.set('warehouseId', p.warehouseId);
    const r = await this.client.get<APIResponse<any>>(`/inventory/reports/kardex?${q}`);
    return r.data;
  }

  async getInventoryValue() {
    const r = await this.client.get<APIResponse<any>>('/inventory/reports/value');
    return r.data;
  }

  async getInventoryValueHistory(months = 12, warehouseId?: string) {
    const r = await this.client.get<APIResponse<any>>('/inventory/reports/value-history', {
      params: { months, warehouseId },
    });
    return r.data;
  }

  async takeInventorySnapshot() {
    const r = await this.client.post<APIResponse<any>>('/inventory/reports/snapshot');
    return r.data;
  }

  async getInventoryRotation(order: 'rotation' | 'no-movement' = 'rotation', limit = 100) {
    const r = await this.client.get<APIResponse<any>>('/inventory/reports/rotation', {
      params: { order, limit },
    });
    return r.data;
  }

  async getInventoryCountDue(all = false) {
    const r = await this.client.get<APIResponse<any>>('/inventory/reports/count-due', {
      params: { all },
    });
    return r.data;
  }

  /** Catálogo de reportes exportables (§12). */
  async getReportCatalog() {
    const r = await this.client.get<APIResponse<any>>('/inventory/reports/catalog');
    return r.data;
  }

  /**
   * Descarga un reporte de inventario en Excel o PDF. Usa axios (blob) para
   * que viaje el header de autenticación, y dispara la descarga en el navegador.
   */
  async downloadInventoryReport(
    report: string,
    format: 'xlsx' | 'pdf',
    params?: { from?: string; to?: string; warehouseId?: string }
  ) {
    const r = await this.client.get('/inventory/reports/export', {
      params: { report, format, ...params },
      responseType: 'blob',
    });
    const blob = new Blob([r.data], {
      type: format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    // Por el helper: así respeta la carpeta de reportes como todo lo demás.
    await this.downloadFile(blob, `${report}-${new Date().toISOString().slice(0, 10)}.${format}`);
  }

  /**
   * Purchase orders endpoints (§3 ALMACEN — Fase 4)
   */
  async getPurchaseOrders(params?: {
    status?: string; warehouseId?: string; limit?: number;
    /** Sin esto la lista trae sólo las órdenes vivas (ni surtidas ni canceladas). */
    includeClosed?: boolean;
  }) {
    const r = await this.client.get<APIResponse<any>>('/purchase-orders', { params });
    return r.data;
  }

  async getPurchaseOrder(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/purchase-orders/${id}`);
    return r.data;
  }

  async runReorderCheck() {
    const r = await this.client.post<APIResponse<any>>('/purchase-orders/reorder-check');
    return r.data;
  }

  /** Faltantes: qué comprar, SIN generar nada todavía. */
  async getFaltantes() {
    const r = await this.client.get<APIResponse<any>>('/purchase-orders/faltantes');
    return r.data;
  }

  /* ── Suministros del centro de trabajo (no pasan por almacén) ── */
  async getSuministros() {
    const r = await this.client.get<APIResponse<any>>('/suministros');
    return r.data;
  }
  async crearSuministro(data: any) {
    const r = await this.client.post<APIResponse<any>>('/suministros', data);
    return r.data;
  }
  async editarSuministro(id: string, data: any) {
    const r = await this.client.put<APIResponse<any>>(`/suministros/${id}`, data);
    return r.data;
  }
  async archivarSuministro(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/suministros/${id}`);
    return r.data;
  }
  async getPedidosSuministros(incluirCerrados = false) {
    const r = await this.client.get<APIResponse<any>>('/suministros/pedidos', { params: { incluirCerrados } });
    return r.data;
  }
  async crearPedidosSuministros(items: Array<{ suministroId: string; cantidad: number }>, notas?: string) {
    const r = await this.client.post<APIResponse<any>>('/suministros/pedidos', { items, notas });
    return r.data;
  }
  async estadoPedidoSuministros(id: string, estado: string) {
    const r = await this.client.put<APIResponse<any>>(`/suministros/pedidos/${id}/estado`, { estado });
    return r.data;
  }

  /** Días de descanso obligatorio del año (LFT art. 74). */
  async getDiasDescanso(anio: number) {
    const r = await this.client.get<APIResponse<any>>('/nomina/dias-descanso', { params: { anio } });
    return r.data;
  }

  async createPurchaseOrder(data: {
    warehouseId: string;
    supplierId?: string;
    neededByDate?: string;
    notes?: string;
    items: Array<{ productId: string; quantity: number }>;
  }) {
    const r = await this.client.post<APIResponse<any>>('/purchase-orders', data);
    return r.data;
  }

  async setPurchaseOrderStatus(id: string, status: string) {
    const r = await this.client.put<APIResponse<any>>(`/purchase-orders/${id}/status`, { status });
    return r.data;
  }

  /**
   * Registra la factura que llegó DESPUÉS de haber recibido la mercancía.
   * Genera la deuda en tesorería; no vuelve a mover existencias.
   */
  /** Da de alta un proveedor con lo mínimo: nombre y días de crédito. */
  async preregistrarProveedor(nombre: string, creditDays?: number) {
    const r = await this.client.post<APIResponse<any>>(
      '/purchase-orders/proveedor-preregistro', { nombre, creditDays });
    return r.data;
  }

  /** Los proveedores capturados al vuelo que siguen sin RFC. */
  async getProveedoresAMedias() {
    const r = await this.client.get<APIResponse<any>>('/purchase-orders/proveedores-a-medias');
    return r.data;
  }

  async registrarFacturaDeOrden(id: string, datos: {
    invoiceNumber: string; subtotal?: number; taxRate?: number;
    invoiceDate?: string; supplierId?: string;
  }) {
    const r = await this.client.post<APIResponse<any>>(
      `/purchase-orders/${id}/invoice`, datos
    );
    return r.data;
  }

  /** Cambia el proveedor al que se le compra — el sugerido es sólo una propuesta. */
  async setPurchaseOrderSupplier(id: string, supplierId: string | null) {
    const r = await this.client.put<APIResponse<any>>(
      `/purchase-orders/${id}/supplier`, { supplierId }
    );
    return r.data;
  }

  async receivePurchaseOrder(
    id: string,
    receipts: Array<{ itemId: string; quantity: number; unitCost?: number }>,
    costingMethod?: 'PROMEDIO' | 'ULTIMO' | 'CAPAS',
    /** Factura del proveedor: con ella la recepción genera la deuda en tesorería. */
    factura?: {
      invoiceNumber?: string; subtotal?: number; taxRate?: number; invoiceDate?: string;
    }
  ) {
    const r = await this.client.post<APIResponse<any>>(`/purchase-orders/${id}/receive`, {
      receipts,
      costingMethod,
      ...factura,
    });
    return r.data;
  }

  /**
   * POS endpoints (Fase 5 ALMACEN)
   */
  async createPosSale(data: {
    warehouseId?: string;
    paymentForm?: string;
    items: Array<{ productId: string; quantity: number; unitPrice?: number }>;
  }) {
    const r = await this.client.post<APIResponse<any>>('/pos/sales', data);
    return r.data;
  }

  async getPosSales(date?: string) {
    const r = await this.client.get<APIResponse<any>>('/pos/sales', { params: { date } });
    return r.data;
  }
  /** Lector del POS: un producto por código de barras (o SKU) EXACTO. */
  async scanPos(code: string) {
    const r = await this.client.get<APIResponse<any>>('/pos/scan', { params: { code } });
    return r.data;
  }

  /** El cliente pidió su factura de una venta de mostrador. */
  async facturarVentaPos(saleId: string, customerId: string, cfdiUse?: string) {
    const r = await this.client.post(`/pos/sales/${saleId}/facturar`, { customerId, cfdiUse });
    return r.data;
  }

  async cancelPosSale(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/pos/sales/${id}/cancel`);
    return r.data;
  }

  async closePosDay(date?: string) {
    const r = await this.client.post<APIResponse<any>>('/pos/close-day', { date });
    return r.data;
  }

  /* ── Cambios y devoluciones de mostrador ───────────────────────────────── */

  /** El ticket, lo que aún puede regresar y POR DÓNDE va (directo o con NC). */
  async getCambioVenta(saleId: string) {
    const r = await this.client.get<APIResponse<any>>(`/pos/sales/${saleId}/cambio`);
    return r.data;
  }

  /**
   * Hace el cambio o la devolución. `entrega` vacío = el cliente quiere su
   * dinero. El camino lo decide el servidor con el estado real de la venta.
   */
  async hacerCambioPos(saleId: string, body: {
    devuelve: Array<{ productId: string; quantity: number }>;
    entrega?: Array<{ productId: string; quantity: number; unitPrice?: number }>;
    motivo?: string;
  }) {
    const r = await this.client.post<APIResponse<any>>(`/pos/sales/${saleId}/cambio`, body);
    return r.data;
  }

  /** Los cambios y devoluciones de un día. */
  async getCambiosPos(date?: string) {
    const r = await this.client.get<APIResponse<any>>('/pos/cambios', { params: { date } });
    return r.data;
  }

  /** Ventas de los últimos días: para encontrar el ticket que trae el cliente. */
  async getVentasRecientesPos(dias = 7, q = '') {
    const r = await this.client.get<APIResponse<any>>('/pos/ventas-recientes', { params: { dias, q } });
    return r.data;
  }

  /**
   * Envía por correo los archivos seleccionados (PDF y XML de factura, NCs y pagos).
   * El backend usa el `contact_email` de la empresa emisora como remitente si está
   * configurado; si no, cae al MAIL_FROM del env.
   */
  async sendInvoiceMail(invoiceId: string, body: {
    to: string;
    cc?: string;
    subject: string;
    message: string;
    attachments: Array<{ kind: string; id: string }>;
    /** Párrafo de la casa. Si no va, se usa el guardado de la empresa. */
    textoAdicional?: string;
    /** Bloque «Datos para tu pago». Si no va, manda la bandera de la empresa (apagada por omisión). */
    incluirDeposito?: boolean;
  }) {
    const r = await this.client.post(`/invoices/${invoiceId}/send-email`, body);
    return r.data;
  }

  /**
   * Products endpoints
   */
  async getProducts(page: number = 1, limit: number = 10, search?: string) {
    // El tipo va escrito por lo mismo que en getWarehouses().
    const response = await this.client.get<APIResponse<{
      products: any[];
      pagination: { page: number; limit: number; total: number; totalPages: number;
                    hasNext: boolean; hasPrev: boolean };
    }>>('/products', {
      params: { page, limit, search },
    });
    return response.data;
  }

  async getProduct(productId: string) {
    const response = await this.client.get<APIResponse<Product>>(`/products/${productId}`);
    return response.data;
  }

  async createProduct(data: any) {
    const response = await this.client.post<APIResponse<Product>>('/products', data);
    return response.data;
  }

  async updateProduct(productId: string, data: any) {
    const response = await this.client.put<APIResponse<Product>>(`/products/${productId}`, data);
    return response.data;
  }

  /* ─── Niveles de precio (mayoreo del 1 al 5) ─────────────────────────────── */

  /** Los por cientos de la empresa, que son los de arranque de cada producto. */
  async getNivelesPrecioEmpresa() {
    const r = await this.client.get<APIResponse<any>>('/products/niveles-precio');
    return r.data;
  }

  async guardarNivelesPrecioEmpresa(niveles: any[]) {
    const r = await this.client.put<APIResponse<any>>('/products/niveles-precio', { niveles });
    return r.data;
  }

  /** Los cinco escalones de un producto, ya con su precio calculado. */
  async getNivelesProducto(productId: string) {
    const r = await this.client.get<APIResponse<any>>(`/products/${productId}/niveles`);
    return r.data;
  }

  /** Guarda los escalones y cuál de ellos es EL precio de mayoreo. */
  async guardarNivelesProducto(
    productId: string, body: { niveles?: any[]; nivelMayoreo?: number | null }
  ) {
    const r = await this.client.put<APIResponse<any>>(`/products/${productId}/niveles`, body);
    return r.data;
  }

  /* ─── Venta rápida ───────────────────────────────────────────────────────── */

  /**
   * Da de alta lo que no está en el catálogo para poder venderlo ya.
   *
   * `desde` dice por qué puerta entra: el mostrador usa la del punto de venta
   * —el cajero tiene 'pos:sell' pero no administra el catálogo— y la factura la
   * de productos. Es la misma alta; lo que cambia es el permiso que se pide.
   */
  async crearVentaRapida(
    data: { descripcion: string; claveSat?: string; unidadSat?: string; costo?: number; precio: number },
    desde: 'pos' | 'factura' = 'pos'
  ) {
    const url = desde === 'pos' ? '/pos/venta-rapida' : '/products/venta-rapida';
    const r = await this.client.post<APIResponse<any>>(url, data);
    return r.data;
  }

  async getVentasRapidas(limite = 100, soloPendientes = false) {
    const r = await this.client.get<APIResponse<any>>('/products/venta-rapida', {
      params: { limite, pendientes: soloPendientes ? 1 : undefined },
    });
    return r.data;
  }
  /**
   * Le cambia la clave genérica 01010101 por la de verdad. El servidor valida
   * la clave contra el catálogo del SAT y se niega si el producto se volvería
   * gemelo de otro, que es lo que partiría las existencias en dos.
   */
  async asignarClaveSatVentaRapida(
    id: string,
    d: { claveSat: string; unidadSat?: string; nombre?: string },
  ) {
    const r = await this.client.put<APIResponse<any>>(
      `/products/venta-rapida/${id}/clave-sat`, d);
    return r.data;
  }

  /**
   * CFDI endpoints
   */
  async generateCFDI(invoiceId: string) {
    const response = await this.client.post(`/cfdi/${invoiceId}/generate`);
    return response.data;
  }

  async getCFDIStatus(invoiceId: string) {
    const response = await this.client.get(`/cfdi/${invoiceId}/status`);
    return response.data;
  }

  async getCFDIXML(invoiceId: string) {
    const response = await this.client.get(`/cfdi/${invoiceId}/xml`, {
      responseType: 'blob',
    });
    return response.data;
  }

  async generatePDF(invoiceId: string) {
    // GET evita el body 'null' que axios serializa en POSTs sin data y que
    // express.json() rechaza con "Unexpected token 'n', 'null' is not valid JSON".
    const response = await this.client.get(`/cfdi/${invoiceId}/pdf`, {
      responseType: 'blob',
    });
    return response.data;
  }

  async previewPDF(invoiceId: string) {
    const response = await this.client.get(`/cfdi/${invoiceId}/pdf/preview`, {
      responseType: 'blob',
    });
    return response.data;
  }

  /**
   * SAT Validator endpoints
   */
  async validateWithSAT(invoiceId: string) {
    const response = await this.client.post(`/sat-validator/validate/${invoiceId}`);
    return response.data;
  }

  async getSATValidationStatus(invoiceId: string) {
    const response = await this.client.get(`/sat-validator/status/${invoiceId}`);
    return response.data;
  }

  async getSATValidationStats() {
    const response = await this.client.get('/sat-validator/stats');
    return response.data;
  }

  /**
   * Reports endpoints
   */
  async getCollectionsReport() {
    const response = await this.client.get('/reports/collections');
    return response.data;
  }

  /** Reporte de cobranza detallado — facturas por cliente con saldo > 0.20. */
  async getReceivablesReport(customerId?: string) {
    const response = await this.client.get('/reports/receivables', {
      params: customerId ? { customerId } : {},
    });
    return response.data;
  }

  /** PDF del reporte de cobranza (misma URL, filtro opcional por cliente). */
  receivablesPDFUrl(customerId?: string): string {
    const base = `${this.client.defaults.baseURL}/reports/receivables/pdf`;
    return customerId ? `${base}?customerId=${customerId}` : base;
  }

  /** PDF del reporte de cobranza como BLOB, vía axios (añade el token de sesión solo
   *  — antes un fetch crudo leía el token de localStorage, pero vive en sessionStorage,
   *  así que iba sin auth → 401 → PDF roto). */
  async getReceivablesPDF(customerId?: string): Promise<Blob> {
    const r = await this.client.get('/reports/receivables/pdf', {
      params: customerId ? { customerId } : {},
      responseType: 'blob',
    });
    return r.data as Blob;
  }

  /** Historial de facturas EMITIDAS (por cliente/fecha) con estado de pago + pronóstico. */
  async getInvoicesHistory(filtros: { desde?: string; hasta?: string; customerId?: string } = {}) {
    const r = await this.client.get('/reports/invoices-history', { params: filtros });
    return r.data;
  }
  /** El historial en Excel (pestaña verde). */
  async getInvoicesHistoryExcel(filtros: { desde?: string; hasta?: string; customerId?: string } = {}): Promise<Blob> {
    const r = await this.client.get('/reports/invoices-history.xlsx', { params: filtros, responseType: 'blob' });
    return r.data as Blob;
  }

  async getSalesReport(dateFrom?: string, dateTo?: string) {
    const response = await this.client.get('/reports/sales', {
      params: { dateFrom, dateTo },
    });
    return response.data;
  }

  async getTaxReport(dateFrom?: string, dateTo?: string) {
    const response = await this.client.get('/reports/tax', {
      params: { dateFrom, dateTo },
    });
    return response.data;
  }

  async getStatusReport() {
    const response = await this.client.get('/reports/status');
    return response.data;
  }

  async getDashboardMetrics() {
    const response = await this.client.get('/reports/dashboard');
    return response.data;
  }

  /**
   * PAC endpoints (timbrado - MODO MOCK)
   */
  async stampInvoice(invoiceId: string) {
    const response = await this.client.post(`/pac/stamp/${invoiceId}`);
    return response.data;
  }

  /** Qué dice el SAT de esta factura: vigente, cancelable, cancelación en curso. */
  async estatusSat(invoiceId: string) {
    const r = await this.client.get<APIResponse<{
      encontrado: boolean; estado: string; esCancelable: string;
      estatusCancelacion: string; codigoEstatus: string;
      validacionEfos: string; resumen: string; error?: string;
    }>>(`/pac/estatus-sat/${invoiceId}`);
    return r.data;
  }

  async cancelInvoice(
    invoiceId: string,
    motivo: string,
    folioSustitucion?: string,
    forceLocal?: boolean
  ) {
    const response = await this.client.post(`/pac/cancel/${invoiceId}`, {
      motivo,
      folioSustitucion,
      forceLocal,
    });
    return response.data;
  }

  /** Cancela el complemento ante el SAT. motivoSat es la clave del Anexo 20. */
  async cancelPayment(paymentId: string, motivo?: string, motivoSat?: string, folioSustitucion?: string, soloLocal?: boolean) {
    const r = await this.client.post<APIResponse<any>>(`/payments/${paymentId}/cancel`, {
      motivo, motivoSat, folioSustitucion, soloLocal,
    });
    return r.data;
  }

  /** Cancela la NC ante el SAT. motivoSat es la clave del Anexo 20. */
  async cancelCreditNote(creditNoteId: string, motivo?: string, motivoSat?: string, folioSustitucion?: string, soloLocal?: boolean) {
    const r = await this.client.post<APIResponse<any>>(`/credit-notes/${creditNoteId}/cancel`, {
      motivo, motivoSat, folioSustitucion, soloLocal,
    });
    return r.data;
  }

  async getPACAccountStatus() {
    const response = await this.client.get('/pac/account-status');
    return response.data;
  }

  async getPACProviders() {
    const response = await this.client.get('/pac/providers');
    return response.data;
  }

  /** Sube el CSD de la empresa a la bóveda del PAC (SW) a propósito. Para dejarlo
   *  listo antes de timbrar y para probar el registro en PRUEBAS. */
  async registrarCsdEnPac() {
    const response = await this.client.post('/pac/registrar-csd');
    return response.data;
  }

  /**
   * Catálogos SAT (regimenFiscal | usoCfdi | estado | formaPago | ...)
   */
  async getCatalog(name: string) {
    const response = await this.client.get(`/catalogs/${name}`);
    return response.data;
  }

  /** Próximo SKU automático "P-N" */
  async getNextProductSku() {
    const r = await this.client.get(`/products/next-sku`);
    return r.data;
  }

  /** Búsqueda SAT para autocompletar combos (type=prodserv|unidad) */
  async searchSAT(type: 'prodserv' | 'unidad', q: string, limit = 20) {
    const r = await this.client.get(`/products/sat-search`, { params: { type, q, limit } });
    return r.data;
  }

  /** Sube uno o varios XMLs de CFDI para alimentar el catálogo de productos */
  async importProductsFromXML(files: File[]) {
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    const r = await this.client.post(`/products/import-xml`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return r.data;
  }

  /** Descarga los productos actuales en una plantilla Excel (editable y re-cargable). */
  async descargarPlantillaProductos() {
    const r = await this.client.get('/products/plantilla.xlsx', { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, 'Plantilla_productos.xlsx');
  }
  /** Carga productos en lote desde la plantilla Excel. Devuelve { creados, actualizados, errores }. */
  async importarPlantillaProductos(file: File) {
    const fd = new FormData();
    fd.append('file', file);
    const r = await this.client.post('/products/importar-plantilla', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
    return r.data;
  }

  /** Memoria cliente↔productos (qué productos compra cada cliente) */
  async getCustomerProducts(customerId: string) {
    const r = await this.client.get(`/customers/${customerId}/products`);
    return r.data;
  }

  /**
   * Empresa emisora — leer y actualizar datos del emisor
   */
  async getCompany(id: string) {
    const response = await this.client.get(`/companies/${id}`);
    return response.data;
  }

  /** Qué cuerpo llevan los correos de la empresa: el párrafo de la casa y si
   *  sale el bloque «Datos para tu pago» (apagado por omisión). */
  async updateCompanyMailMensaje(id: string, data: { mail_texto_adicional?: string; mail_incluir_deposito?: boolean }) {
    const r = await this.client.patch<any>(`/companies/${id}/mail-mensaje`, data);
    return r.data;
  }

  async updateCompanySMTP(id: string, data: { mail_host: string; mail_port: number; mail_secure: boolean; mail_user: string; mail_pass?: string; mail_from?: string }) {
    const r = await this.client.patch<any>(`/companies/${id}/smtp`, data);
    return r.data;
  }
  async testCompanySMTP(id: string) {
    const r = await this.client.post<any>(`/companies/${id}/smtp/test`, {});
    return r.data;
  }
  async updateCompany(id: string, data: any) {
    const response = await this.client.put(`/companies/${id}`, data);
    return response.data;
  }

  /** Sube logo de la empresa (multipart) */
  async uploadCompanyLogo(id: string, file: File) {
    const fd = new FormData();
    fd.append('logo', file);
    const r = await this.client.post(`/companies/${id}/logo`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return r.data;
  }

  /** Sube CSD (.cer + .key + contraseña) para timbrar */
  async uploadCompanyCSD(id: string, cer: File, key: File, password: string) {
    const fd = new FormData();
    fd.append('cer', cer);
    fd.append('key', key);
    fd.append('password', password);
    const r = await this.client.post(`/companies/${id}/csd`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return r.data;
  }

  /** Estatus de subidas (qué tiene el emisor cargado) */
  async getCompanyUploadStatus(id: string) {
    const r = await this.client.get(`/companies/${id}/csd-status`);
    return r.data;
  }

  /**
   * URL pública del logo — para usar directo en `<img src>`.
   * Usa el mismo baseURL configurado en el cliente axios, así funciona:
   *   · Dev: proxy Vite → localhost:3000
   *   · Prod: apunta al backend en Render (VITE_API_BASE)
   */
  companyLogoUrl(id: string) {
    const base = this.client.defaults.baseURL || '/api/v1';
    return `${base}/public/companies/${id}/logo?t=${Date.now()}`;
  }

  /* ───────────── Complemento de Pago ───────────── */

  async createPayment(data: {
    /* Forma antigua, una factura. Se conserva para las llamadas que ya existen. */
    invoiceId?: string;
    paymentAmount?: number;
    /* Forma nueva: varias facturas del mismo cliente en un solo comprobante. */
    documentos?: Array<{ invoiceId: string; monto: number }>;
    paymentDate?: string;
    paymentForm: string;
    paymentMethod?: string;
    currency?: string;
    /** Moneda en que se PAGA (MonedaP). Por omisión = la de la factura. Ej.: factura
     *  en USD cobrada en MXN → 'MXN'. */
    monedaP?: string;
    /** Tipo de cambio del día del pago (pesos por 1 unidad de la moneda de la factura).
     *  Alimenta la diferencia cambiaria y la EquivalenciaDR del complemento. */
    tipoCambio?: number;
    notes?: string;
  }) {
    const r = await this.client.post('/payments', data);
    return r.data;
  }

  /**
   * La remesa en una hoja. `inline` la abre en el navegador para imprimirla;
   * sin él, se descarga. Los dos usan el MISMO PDF: si fueran dos, tarde o
   * temprano dirían cosas distintas.
   */
  async abrirRemesaPdf(runId: string, inline = true) {
    const r = await this.client.get(
      `/treasury/payment-runs/${runId}/pdf`,
      { params: { inline: inline ? 1 : 0 }, responseType: 'blob' }
    );
    /* Siempre se descarga; con `inline` además se abre para imprimirla. Antes
     * sólo se descargaba cuando el navegador bloqueaba la ventana, así que la
     * remesa que se imprimía no quedaba archivada en ningún lado. */
    await this.verYDescargar(
      new Blob([r.data as Blob], { type: 'application/pdf' }),
      `Remesa_${runId.slice(0, 8)}.pdf`,
      inline,
    );
  }

  /** Qué puede HACER el usuario actual: rol + grupo + otorgamientos. */
  async getMisCapacidades() {
    const r = await this.client.get<APIResponse<any>>('/auth/mis-capacidades');
    return r.data;
  }

  /* ── Bancos ── */
  async getCuentasBancarias() {
    const r = await this.client.get<APIResponse<any>>('/treasury/bancos/cuentas');
    return r.data;
  }
  async crearCuentaBancaria(datos: any) {
    const r = await this.client.post<APIResponse<any>>('/treasury/bancos/cuentas', datos);
    return r.data;
  }
  async borrarCuentaBancaria(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/treasury/bancos/cuentas/${id}`);
    return r.data;
  }
  /**
   * Carga un estado de cuenta: archivo o texto pegado.
   *
   * Va como multipart aunque sólo se mande texto, para tener UN camino: dos
   * rutas para lo mismo garantizan que una se quede atrás.
   */
  /* ── Conciliación bancaria V1.2: comisiones asistidas, alta de cuenta, historial, duda BBVA ── */
  async getPatronesComision() {
    const r = await this.client.get<APIResponse<any>>('/treasury/bancos/comisiones/patrones');
    return r.data;
  }
  async setPatronesComision(patrones: string[] | null) {
    const r = await this.client.put<APIResponse<any>>('/treasury/bancos/comisiones/patrones', { patrones });
    return r.data;
  }
  async getComisionAsistida(movId: string) {
    const r = await this.client.get<APIResponse<any>>(`/treasury/bancos/movimientos/${movId}/comision`);
    return r.data;
  }
  async previaComision(movId: string, body: any) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/bancos/movimientos/${movId}/comision/previa`, body);
    return r.data;
  }
  async registrarComision(movId: string, body: any) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/bancos/movimientos/${movId}/comision/registrar`, body);
    return r.data;
  }
  async getHistorialMovimiento(movId: string) {
    const r = await this.client.get<APIResponse<any>>(`/treasury/bancos/movimientos/${movId}/historial`);
    return r.data;
  }
  async getApoyoAltaCuenta() {
    const r = await this.client.get<APIResponse<any>>('/treasury/bancos/alta-cuenta/apoyo');
    return r.data;
  }
  async getAgrupadorSugerido(parentId: string) {
    const r = await this.client.get<APIResponse<any>>(`/treasury/bancos/alta-cuenta/agrupador/${parentId}`);
    return r.data;
  }
  async altaCuentaBancaria(body: any) {
    const r = await this.client.post<APIResponse<any>>('/treasury/bancos/alta-cuenta', body);
    return r.data;
  }
  async getMovimientosEnDuda(estadoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/treasury/bancos/estados/${estadoId}/duda`);
    return r.data;
  }
  async resolverDudaMovimiento(movId: string, voltear: boolean) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/bancos/movimientos/${movId}/duda`, { voltear });
    return r.data;
  }

  async cargarEstadoDeCuenta(d: {
    cuentaId: string; anio: number; mes: number; texto?: string; archivo?: File;
    /** Reconocer con OCR un PDF escaneado. Tarda segundos por página. */
    ocr?: boolean;
    /** Contraseña de apertura del PDF (Banorte). Se usa y se tira: no se guarda. */
    clavePdf?: string;
  }) {
    const fd = new FormData();
    fd.append('cuentaId', d.cuentaId);
    fd.append('anio', String(d.anio));
    fd.append('mes', String(d.mes));
    if (d.texto) fd.append('texto', d.texto);
    if (d.archivo) fd.append('archivo', d.archivo);
    if (d.ocr) fd.append('ocr', 'true');
    if (d.clavePdf) fd.append('clavePdf', d.clavePdf);
    const r = await this.client.post<APIResponse<any>>('/treasury/bancos/estados', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
      /* El OCR puede tardar minutos en un estado de varias hojas; con el timeout
       * normal el navegador corta la petición mientras el servidor sigue
       * trabajando, y el usuario ve un error en una carga que sí funcionó. */
      timeout: d.ocr ? 600000 : undefined,
    });
    return r.data;
  }
  /** Plantilla de Excel para capturar un estado de cuenta (cuando sólo hay resumen). */
  async descargarPlantillaEstado() {
    const r = await this.client.get('/treasury/bancos/estados/plantilla', { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, 'Plantilla_estado_de_cuenta.xlsx');
  }
  async actualizarCuentaBancaria(id: string, datos: any) {
    const r = await this.client.put<APIResponse<any>>(`/treasury/bancos/cuentas/${id}`, datos);
    return r.data;
  }
  async getEstadosBancarios(cuentaId: string) {
    const r = await this.client.get<APIResponse<any>>(`/treasury/bancos/cuentas/${cuentaId}/estados`);
    return r.data;
  }
  /* ── Conciliación banco → contabilidad ── */
  async getBancosConfig() {
    const r = await this.client.get<APIResponse<any>>('/treasury/bancos/config');
    return r.data;
  }
  async setCuentasComisiones(comisionesId: string | null, ivaId: string | null, interesesId?: string | null) {
    const r = await this.client.put<APIResponse<any>>('/treasury/bancos/config/comisiones', { comisionesId, ivaId, interesesId });
    return r.data;
  }
  /** Cuentas de las pólizas automáticas de inversiones; al guardar se arman las pendientes. */
  async setCuentasInversion(c: { interesesGanadosId: string | null; isrRetenidoId: string | null; noDeduciblesId: string | null }) {
    const r = await this.client.put<APIResponse<any>>('/treasury/bancos/config/inversion', c);
    return r.data;
  }
  /** Volver a intentar las pólizas automáticas de un estado de cuenta. */
  async polizasAutomaticas(estadoId: string) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/bancos/estados/${estadoId}/polizas-automaticas`);
    return r.data;
  }
  async getConciliacion(estadoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/treasury/bancos/estados/${estadoId}/conciliacion`);
    return r.data;
  }
  async sugerirConciliacion(estadoId: string) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/bancos/estados/${estadoId}/sugerir`, {});
    return r.data;
  }
  async contabilizarEstado(estadoId: string) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/bancos/estados/${estadoId}/contabilizar`, {});
    return r.data;
  }
  /** Cateja los movimientos del banco contra la contabilidad ya asentada (102). */
  async cotejarConLibro(estadoId: string) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/bancos/estados/${estadoId}/cotejar`, {});
    return r.data;
  }
  /** Movimientos de la cuenta 102 del banco en el periodo (el "libro"). */
  async getLibroBanco(estadoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/treasury/bancos/estados/${estadoId}/libro`);
    return r.data;
  }
  /** El documento formal de conciliación bancaria (PDF imprimible). */
  async descargarConciliacionBancaria(estadoId: string) {
    const r = await this.client.get(`/treasury/bancos/estados/${estadoId}/conciliacion/pdf`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, this.nombreDeHeader(r, `Conciliacion_${estadoId.slice(0, 8)}.pdf`));
  }
  /** PDF con la cobertura de bancos: los que procesamos y los pendientes. */
  async descargarBancosSoportados() {
    const r = await this.client.get('/treasury/bancos/soportados/pdf', { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, 'Cobertura_bancos.pdf');
  }
  async marcarMovimiento(id: string, data: any) {
    const r = await this.client.put<APIResponse<any>>(`/treasury/bancos/movimientos/${id}/marcar`, data);
    return r.data;
  }
  /** Contabiliza un movimiento: TODO contra una cuenta (`contraCuentaId`) o
   *  repartido entre varias (`desglose`, un renglón por cuenta). */
  async contabilizarMovimiento(
    id: string,
    contraCuentaId?: string,
    extra?: {
      desglose?: Array<{ accountId: string; cargo?: number; abono?: number; concepto?: string }>;
      fecha?: string; concepto?: string;
    },
  ) {
    const r = await this.client.post<APIResponse<any>>(
      `/treasury/bancos/movimientos/${id}/contabilizar`, { contraCuentaId, ...(extra || {}) });
    return r.data;
  }
  /** Recibos de nómina timbrados por pagar (modo "Nómina" de la conciliación). */
  async getNominaPorPagar() {
    const r = await this.client.get<APIResponse<any[]>>('/treasury/bancos/nomina-por-pagar');
    return r.data;
  }
  /** Contabiliza un retiro como pago de nómina contra los recibos elegidos. */
  async contabilizarNominaMovimiento(id: string, reciboIds: string[]) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/bancos/movimientos/${id}/contabilizar-nomina`, { reciboIds });
    return r.data;
  }
  /** Facturas recibidas (compras) por pagar — modo "Proveedor" de la conciliación. */
  async getFacturasRecibidasPorPagar() {
    const r = await this.client.get<APIResponse<any[]>>('/treasury/bancos/facturas-por-pagar');
    return r.data;
  }
  /** Facturas emitidas (ventas) por cobrar — modo "Cliente" de un depósito. */
  async getFacturasEmitidasPorCobrar() {
    const r = await this.client.get<APIResponse<any[]>>('/treasury/bancos/facturas-por-cobrar');
    return r.data;
  }
  /** Contabilización especial: 'ingreso' (depósito con IVA) o 'proveedor_pasivo' (retiro PPD). */
  async contabilizarEspecialMovimiento(id: string, payload: any) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/bancos/movimientos/${id}/contabilizar-especial`, payload);
    return r.data;
  }
  /** Traspaso entre cuentas propias: una póliza y las DOS puntas marcadas. */
  async contabilizarTraspasoMovimiento(id: string, cuentaDestinoId: string) {
    const r = await this.client.post<APIResponse<any>>(
      `/treasury/bancos/movimientos/${id}/contabilizar-traspaso`, { cuentaDestinoId });
    return r.data;
  }
  async descontabilizarMovimiento(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/bancos/movimientos/${id}/descontabilizar`, {});
    return r.data;
  }
  /** Cotejo manual N↔M: liga varios movimientos del banco con varias líneas de la 102. */
  async cotejarManualMovimientos(movIds: string[], lineIds: string[]) {
    const r = await this.client.post<APIResponse<any>>('/treasury/bancos/cotejar-manual', { movIds, lineIds });
    return r.data;
  }
  /** Suelta un grupo de cotejo manual completo (los dos lados). */
  async deshacerCotejoGrupo(grupoId: string) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/bancos/cotejar-manual/${grupoId}/deshacer`, {});
    return r.data;
  }
  /** UNA póliza para todo el remanente: el banco sale de la suma, la contrapartida la manda la pantalla. */
  async contabilizarRemanenteBanco(
    movIds: string[],
    contrapartidas: Array<{ accountId: string; cargo?: number; abono?: number; concepto?: string }>,
    opts?: { fecha?: string; concepto?: string },
  ) {
    const r = await this.client.post<APIResponse<{ folio: number; movimientos: number; total: number }>>(
      '/treasury/bancos/contabilizar-remanente',
      { movIds, contrapartidas, fecha: opts?.fecha, concepto: opts?.concepto });
    return r.data;
  }
  /** Saca de la 102 líneas que nunca pasaron por el banco y las manda a otra cuenta. */
  async reclasificarLineasBanco(lineIds: string[], cuentaDestinoId: string, opts?: { concepto?: string; fecha?: string }) {
    const r = await this.client.post<APIResponse<{ folio: number; lineas: number; total: number; grupo: string }>>(
      '/treasury/bancos/reclasificar-lineas',
      { lineIds, cuentaDestinoId, concepto: opts?.concepto, fecha: opts?.fecha });
    return r.data;
  }
  /** UNA póliza para VARIOS movimientos del banco contra VARIAS facturas. */
  async contabilizarFacturasLoteBanco(movIds: string[], payload: any) {
    const r = await this.client.post<APIResponse<{ folio: number; movimientos: number; facturas: number }>>(
      '/treasury/bancos/contabilizar-facturas-lote', { movIds, ...payload });
    return r.data;
  }
  /** BORRA la conciliación completa de un estado de cuenta (lo deja como recién subido). */
  async eliminarConciliacionBancaria(estadoId: string) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/bancos/estados/${estadoId}/conciliacion/eliminar`, {});
    return r.data;
  }
  /* ═══════════ CONTABILIDAD ═══════════ */

  async getCuentasContables(params?: {
    q?: string; tipo?: string; soloMovimientos?: boolean; nivel?: number;
  }) {
    const r = await this.client.get<APIResponse<any>>('/accounting/cuentas', { params });
    return r.data;
  }
  /** ¿La empresa ya tiene catálogo contable? Decide qué se ofrece en el menú. */
  async getEstadoContabilidad() {
    const r = await this.client.get<APIResponse<{ cuentas: number; polizas: number; activa: boolean }>>('/accounting/estado');
    return r.data;
  }
  /** Cuentas fijas asignadas para Cobros y pagos (IVA, banco): { agrupador: {account_id, codigo, nombre} }. */
  async getCuentasFijas() {
    const r = await this.client.get<APIResponse<Record<string, any>>>('/accounting/cuentas-fijas');
    return r.data;
  }
  async setCuentaFija(agrupador: string, account_id: string | null) {
    const r = await this.client.put<APIResponse<any>>('/accounting/cuentas-fijas', { agrupador, account_id });
    return r.data;
  }
  /** Cuentas por cobrar por cliente, desde la contabilidad (subcuentas 105-xx). */
  async getSaldosClientesContable() {
    const r = await this.client.get<APIResponse<{ clientes: any[]; total: number; cuantos: number }>>('/invoices/saldos-clientes-contable');
    return r.data;
  }
  /** Inmuebles de la empresa con su cuenta predial (para facturar rentas). */
  async getCuentasPrediales() {
    const r = await this.client.get<APIResponse<Array<{ id: string; numero: string; descripcion: string | null }>>>('/invoices/cuentas-prediales');
    return r.data;
  }
  /** Da de alta una cuenta predial (número + descripción del inmueble). */
  async guardarCuentaPredial(datos: { numero: string; descripcion?: string }) {
    const r = await this.client.post<APIResponse<{ id: string; numero: string; descripcion: string | null }>>('/invoices/cuentas-prediales', datos);
    return r.data;
  }
  /** Cierre del ejercicio: utilidad/pérdida y cuentas de resultados del año. */
  async getCierreEjercicio(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cierre/${anio}`);
    return r.data;
  }
  /** Genera/regenera la póliza de cierre (ADMIN). cuentaResultadoId: cuenta de
   *  capital elegida para acumular el resultado (opcional; si no, automático). */
  async generarCierreEjercicio(anio: number, cuentaResultadoId?: string) {
    const r = await this.client.post<APIResponse<any>>(`/accounting/cierre/${anio}/generar`, { cuentaResultadoId });
    return r.data;
  }
  /** Deshace la póliza de cierre del año (ADMIN). */
  async revertirCierreEjercicio(anio: number) {
    const r = await this.client.delete<APIResponse<any>>(`/accounting/cierre/${anio}`);
    return r.data;
  }
  /* ── Cierre MENSUAL ── */
  async getCierreMes(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cierre/${anio}/${mes}`);
    return r.data;
  }
  /** Meses del año que ya tienen cierre (para reabrir y corregir). */
  async getMesesCerrados(anio: number) {
    const r = await this.client.get<APIResponse<number[]>>(`/accounting/meses-cerrados/${anio}`);
    return r.data;
  }
  async generarCierreMes(anio: number, mes: number, cuentaResultadoId?: string) {
    const r = await this.client.post<APIResponse<any>>(`/accounting/cierre/${anio}/${mes}/generar`, { cuentaResultadoId });
    return r.data;
  }
  async revertirCierreMes(anio: number, mes: number) {
    const r = await this.client.delete<APIResponse<any>>(`/accounting/cierre/${anio}/${mes}`);
    return r.data;
  }
  /** Máscara de despliegue del código de cuenta (por empresa). */
  async getMascaraCuenta(): Promise<string> {
    const r = await this.client.get<APIResponse<any>>('/accounting/mascara');
    return r.data?.data?.mascara || '';
  }
  async setMascaraCuenta(mascara: string): Promise<string> {
    const r = await this.client.put<APIResponse<any>>('/accounting/mascara', { mascara });
    return r.data?.data?.mascara || '';
  }
  /** Años (ejercicios) de la empresa, del más nuevo al más viejo, para el combo de año. */
  async getEjerciciosContables(): Promise<number[]> {
    const r = await this.client.get<APIResponse<any>>('/accounting/ejercicios');
    return r.data?.data?.anios || [];
  }
  /** Cambio de cuenta: reasignar partidas (sustituir temporal), fusionar duplicadas. */
  async reasignarCuenta(origenId: string, destinoId: string, desde?: string, hasta?: string) {
    const r = await this.client.post<APIResponse<any>>('/accounting/cuentas/reasignar',
      { origenId, destinoId, desde, hasta });
    return r.data;
  }
  async fusionarCuenta(origenId: string, destinoId: string) {
    const r = await this.client.post<APIResponse<any>>('/accounting/cuentas/fusionar', { origenId, destinoId });
    return r.data;
  }
  async cuentasDuplicadas(q?: string) {
    const r = await this.client.get<APIResponse<any>>('/accounting/cuentas/duplicadas', { params: { q } });
    return r.data;
  }
  async getArbolDeCuentas() {
    const r = await this.client.get<APIResponse<any>>('/accounting/cuentas/arbol');
    return r.data;
  }
  async getAgrupadoresSat() {
    const r = await this.client.get<APIResponse<any>>('/accounting/agrupadores');
    return r.data;
  }
  async getRevisionCatalogo() {
    const r = await this.client.get<APIResponse<any>>('/accounting/cuentas/revision');
    return r.data;
  }
  async getCuentaContable(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cuentas/${id}`);
    return r.data;
  }
  /** Mayor auxiliar de una cuenta en un rango de fechas (con saldo corriente). */
  async getAuxiliarRango(id: string, desde: string, hasta: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cuentas/${id}/auxiliar`, { params: { desde, hasta } });
    return r.data;
  }
  async crearCuentaContable(datos: any) {
    const r = await this.client.post<APIResponse<any>>('/accounting/cuentas', datos);
    return r.data;
  }
  async actualizarCuentaContable(id: string, datos: any) {
    const r = await this.client.patch<APIResponse<any>>(`/accounting/cuentas/${id}`, datos);
    return r.data;
  }
  async desactivarCuentaContable(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/accounting/cuentas/${id}`);
    return r.data;
  }
  /** Borrado REAL (para limpiar el catálogo importado). Falla si tiene subcuentas o movimientos. */
  async eliminarCuentaContable(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/accounting/cuentas/${id}`, { params: { duro: 1 } });
    return r.data;
  }
  /** Las partidas (renglones de póliza) que tocan una cuenta — para Cambio de cuenta. */
  async getPartidasCuenta(id: string, desde?: string, hasta?: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cuentas/${id}/partidas`, { params: { desde, hasta } });
    return r.data;
  }
  /** Base para sugerir cuenta por clave SAT (claves asignadas + dominante). */
  async getSugerenciasCuenta(direccion: 'ventas' | 'compras') {
    const r = await this.client.get<APIResponse<any>>('/accounting/sugerencias-cuenta', { params: { direccion } });
    return r.data;
  }
  /** Auto-asigna «de un tirón» las cuentas de producto con match claro (una dirección). */
  async autoAsignarCuentas(direccion: 'ventas' | 'compras', anio: number, mes: number) {
    const r = await this.client.post<APIResponse<any>>('/accounting/cuentas/auto-asignar', { direccion, anio, mes });
    return r.data;
  }
  /** «De un tirón» completo: ventas + compras + subcuentas de terceros del periodo. */
  async autoAsignarCuentasTodo(anio: number, mes: number) {
    const r = await this.client.post<APIResponse<any>>('/accounting/cuentas/auto-asignar-todo', { anio, mes });
    return r.data;
  }
  /** Diagnóstico de contabilización de CFDI del periodo (cuadre / organización de XML). */
  async getDiagnosticoCuadre(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cuadre-cfdi/${anio}/${mes}`);
    return r.data;
  }

  /* ── Cédulas fiscales (papel de trabajo): ISR PF 612 + IVA ── */
  /** Régimen de la empresa y si además RETIENE (define qué pestañas se ven). */
  async getCedulaRegimen(anio?: number) {
    const r = await this.client.get<APIResponse<any>>(
      `/accounting/cedulas/regimen${anio ? `?anio=${anio}` : ''}`);
    return r.data;
  }
  async getCedulaIsrPF(anio: number, origen?: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cedulas/isr-pf/${anio}${qOrigen(origen)}`);
    return r.data;
  }
  async getCedulaIva(anio: number, origen?: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cedulas/iva/${anio}${qOrigen(origen)}`);
    return r.data;
  }
  /** Cédula de IVA a Excel (resalta IVA a cargo y la columna del mes vigente). */
  async getCedulaIvaExcel(anio: number) {
    const r = await this.client.get(`/accounting/cedulas/iva/${anio}/excel`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Cedula_IVA_${anio}.xlsx`);
  }

  /** El papel de trabajo del Capítulo X y del Art. 28-XXXII (LISR 2027). */
  async getCapituloX(anio: number, origen?: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cedulas/capitulo-x/${anio}${qOrigen(origen)}`);
    return r.data;
  }
  async guardarCapituloX(anio: number, datos: any) {
    const r = await this.client.put<APIResponse<any>>(`/accounting/cedulas/capitulo-x/${anio}`, datos);
    return r.data;
  }

  /**
   * Cualquier cédula fiscal a Excel o PDF. Una sola puerta: las cinco se ven
   * como una matriz de conceptos por mes y se exportan igual.
   */
  async descargarCedula(
    cedula: 'isr-pf' | 'iva' | 'resico' | 'pm-601' | 'plataformas' | 'retenciones' | 'capitulo-x',
    anio: number, formato: 'excel' | 'pdf', origen?: string,
  ) {
    const r = await this.client.get(`/accounting/cedulas/${cedula}/${anio}/${formato}${qOrigen(origen)}`,
      { responseType: 'blob' });
    const ext = formato === 'pdf' ? 'pdf' : 'xlsx';
    await this.downloadFile(r.data as Blob, `Cedula_${cedula}_${anio}.${ext}`);
  }
  async getCedulaResico(anio: number, origen?: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cedulas/resico/${anio}${qOrigen(origen)}`);
    return r.data;
  }
  /** De dónde salen (o por qué no salen) los números de las cédulas. */
  async getFuenteCedulas(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cedulas/fuente/${anio}`);
    return r.data;
  }
  async getCedulaPM601(anio: number, origen?: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cedulas/pm-601/${anio}${qOrigen(origen)}`);
    return r.data;
  }
  async setCoeficienteUtilidad(anio: number, coeficiente: number) {
    const r = await this.client.put<APIResponse<any>>(`/accounting/cedulas/coeficiente/${anio}`, { coeficiente });
    return r.data;
  }
  /** La cédula de Plataformas (625). El ingreso viene ya propuesto desde el
   *  origen elegido —CFDI cobrados o pólizas—; lo capturado manda sobre él. */
  async getCedulaPlataformas(anio: number, origen?: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cedulas/plataformas/${anio}${qOrigen(origen)}`);
    return r.data;
  }
  async setCedulaPlataformas(anio: number, filas: Array<{ mes: number; actividad: string; ingreso: number }>) {
    const r = await this.client.put<APIResponse<any>>(`/accounting/cedulas/plataformas/${anio}`, { filas });
    return r.data;
  }
  /** Lo que la empresa RETIENE como retenedor (RESICO, honorarios, fletes, nómina…). */
  /* Acreditamiento del IEPS del diésel (LIF art. 20-A fr. I y IV). */
  async getCedulaDiesel(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cedulas/diesel/${anio}`);
    return r.data;
  }
  async setPerfilDiesel(datos: {
    destinoOmision?: string; parteRelacionada?: boolean; transporteExclusivo?: boolean | null;
    agroExclusivo?: boolean | null; agroModalidad?: 'ACREDITAMIENTO' | 'DEVOLUCION'; agroSocios?: number | null;
  }) {
    const r = await this.client.put<APIResponse<any>>('/accounting/cedulas/diesel/perfil', datos);
    return r.data;
  }
  async asignarDiesel(filas: Array<{ uuid: string; concepto: number; destino: string; unidad?: string | null; embarcacionId?: string | null }>) {
    const r = await this.client.put<APIResponse<any>>('/accounting/cedulas/diesel/asignacion', { filas });
    return r.data;
  }
  /* Casetas (LIF art. 20-A fr. V; RMF 2026 y 2027, regla 9.1.8). */
  async getCedulaCasetas(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cedulas/casetas/${anio}`);
    return r.data;
  }
  async descargarCasetas(anio: number, formato: 'excel' | 'pdf', mes?: number) {
    const r = await this.client.get(`/accounting/cedulas/casetas/${anio}/${formato}${mes ? `?mes=${mes}` : ''}`,
      { responseType: 'blob' });
    const ext = formato === 'pdf' ? 'pdf' : 'xlsx';
    await this.downloadFile(r.data as Blob, `Casetas_${anio}${mes ? '_' + String(mes).padStart(2, '0') : ''}.${ext}`);
  }
  /* Diésel agropecuario (LIF art. 20-A fr. II num. 2 y fr. III). */
  async getCedulaAgro(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cedulas/agro/${anio}`);
    return r.data;
  }
  async descargarAgro(anio: number, formato: 'excel' | 'pdf', mes?: number) {
    const r = await this.client.get(`/accounting/cedulas/agro/${anio}/${formato}${mes ? `?mes=${mes}` : ''}`,
      { responseType: 'blob' });
    const ext = formato === 'pdf' ? 'pdf' : 'xlsx';
    await this.downloadFile(r.data as Blob, `Diesel_agro_${anio}${mes ? '_' + String(mes).padStart(2, '0') : ''}.${ext}`);
  }
  async descargarDiesel(anio: number, formato: 'excel' | 'pdf', mes?: number) {
    const r = await this.client.get(`/accounting/cedulas/diesel/${anio}/${formato}${mes ? `?mes=${mes}` : ''}`,
      { responseType: 'blob' });
    const ext = formato === 'pdf' ? 'pdf' : 'xlsx';
    await this.downloadFile(r.data as Blob, `Diesel_IEPS_${anio}${mes ? '_' + String(mes).padStart(2, '0') : ''}.${ext}`);
  }
  /* Aviso de marzo de casetas (regla 9.1.8-I): inventario de vehículos. */
  async getVehiculosCasetas(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cedulas/casetas-vehiculos/${anio}`);
    return r.data;
  }
  async crearVehiculoCasetas(datos: any) {
    const r = await this.client.post<APIResponse<any>>('/accounting/cedulas/casetas-vehiculos', datos);
    return r.data;
  }
  async editarVehiculoCasetas(id: string, datos: any) {
    const r = await this.client.put<APIResponse<any>>(`/accounting/cedulas/casetas-vehiculos/${id}`, datos);
    return r.data;
  }
  async archivarVehiculoCasetas(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/accounting/cedulas/casetas-vehiculos/${id}`);
    return r.data;
  }
  async importarVehiculosCartaPorte() {
    const r = await this.client.post<APIResponse<any>>('/accounting/cedulas/casetas-vehiculos/importar-carta-porte', {});
    return r.data;
  }
  async descargarAvisoCasetas(anio: number, formato: 'excel' | 'pdf') {
    const r = await this.client.get(`/accounting/cedulas/casetas-aviso/${anio}/${formato}`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Aviso_casetas_${anio + 1}_inventario_${anio}.${formato === 'pdf' ? 'pdf' : 'xlsx'}`);
  }
  /* Diésel marino (LIF art. 20-A fr. I, 2o párrafo; RMF 2026 y 2027, regla 9.1.2). */
  async getCedulaMarino(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cedulas/marino/${anio}`);
    return r.data;
  }
  async crearEmbarcacion(datos: any) {
    const r = await this.client.post<APIResponse<any>>('/accounting/cedulas/marino/embarcaciones', datos);
    return r.data;
  }
  async editarEmbarcacion(id: string, datos: any) {
    const r = await this.client.put<APIResponse<any>>(`/accounting/cedulas/marino/embarcaciones/${id}`, datos);
    return r.data;
  }
  async archivarEmbarcacion(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/accounting/cedulas/marino/embarcaciones/${id}`);
    return r.data;
  }
  async guardarMillasEmbarcacion(datos: { embarcacionId: string; anio: number; mes: number; millas: string | null }) {
    const r = await this.client.put<APIResponse<any>>('/accounting/cedulas/marino/millas', datos);
    return r.data;
  }
  async descargarAvisoMarino(anio: number, formato: 'excel' | 'pdf') {
    const r = await this.client.get(`/accounting/cedulas/marino/${anio}/aviso/${formato}`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Aviso_embarcaciones_${anio}.${formato === 'pdf' ? 'pdf' : 'xlsx'}`);
  }
  async descargarInformeMarino(anio: number, trimestre: number, formato: 'excel' | 'pdf') {
    const r = await this.client.get(`/accounting/cedulas/marino/${anio}/trimestre/${trimestre}/${formato}`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Informe_embarcaciones_${anio}_T${trimestre}.${formato === 'pdf' ? 'pdf' : 'xlsx'}`);
  }
  async getCedulaRetenciones(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cedulas/retenciones/${anio}`);
    return r.data;
  }

  /* ── Opinión de Cumplimiento (SAT 32-D / IMSS / INFONAVIT) ── */
  async getOpinionCumplimiento() {
    const r = await this.client.get<APIResponse<any>>('/accounting/opinion-cumplimiento');
    return r.data;
  }
  async getOpinionHistorial(tipo?: string) {
    const r = await this.client.get<APIResponse<any>>('/accounting/opinion-cumplimiento/historial', { params: { tipo } });
    return r.data;
  }
  async registrarOpinion(data: any) {
    const r = await this.client.post<APIResponse<any>>('/accounting/opinion-cumplimiento', data);
    return r.data;
  }
  async leerOpinionPdf(pdf: string) {
    // NEXO lee el PDF (pdf-parse) y detecta sentido/fecha/folio para autollenar el registro.
    const r = await this.client.post<APIResponse<any>>('/accounting/opinion-cumplimiento/leer-pdf', { pdf });
    return r.data;
  }
  async borrarOpinion(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/accounting/opinion-cumplimiento/${id}`);
    return r.data;
  }
  async verOpinionPdf(id: string) {
    // Vía el cliente axios (su interceptor toma el token de sessionStorage||localStorage).
    // Antes leía el token SOLO de localStorage y, como la sesión vive en sessionStorage,
    // salía 401 → «No se pudo abrir el PDF».
    const r = await this.client.get(`/accounting/opinion-cumplimiento/${id}/pdf`, { responseType: 'blob' });
    /* Se descarga Y se abre: la opinión es un documento que se archiva. */
    await this.verYDescargar(
      new Blob([r.data as Blob], { type: 'application/pdf' }),
      `Opinion_cumplimiento_${id.slice(0, 8)}.pdf`,
    );
  }
  async getConfigCumplimiento() {
    const r = await this.client.get<APIResponse<any>>('/accounting/opinion-cumplimiento/config');
    return r.data;
  }
  async setConfigCumplimiento(tipo: string, data: any) {
    const r = await this.client.put<APIResponse<any>>(`/accounting/opinion-cumplimiento/config/${tipo}`, data);
    return r.data;
  }
  async descargarCumplimiento(tipo: string) {
    const r = await this.client.post<APIResponse<any>>(`/accounting/opinion-cumplimiento/${tipo}/descargar`, {});
    return r.data;
  }

  /* ── SatGo — consultas por empresa (Servicios SAT) ── */
  async satgoInfoFiscal() {
    // Devuelve lo GUARDADO ({ info, actualizado_at } | null). No toca SatGo.
    const r = await this.client.get<APIResponse<any>>('/satgo/consultas/info-fiscal');
    return r.data;
  }
  async satgoInfoFiscalRefrescar() {
    // Re-consulta en el SAT (CIEC), guarda y devuelve { info, actualizado_at }.
    const r = await this.client.post<APIResponse<any>>('/satgo/consultas/info-fiscal/refrescar', {});
    return r.data;
  }
  async satgoValidarCfdi(params: { re: string; rr: string; tt: string; id: string; fe?: string }) {
    const r = await this.client.get<APIResponse<any>>('/satgo/consultas/validar-cfdi', { params });
    return r.data;
  }
  async satgoDeclaraciones(ejercicio: number, mes = 0) {
    // Descarga el ZIP de declaraciones (CIEC). Usa el cliente axios (token en su interceptor).
    const r = await this.client.get('/satgo/consultas/declaraciones', { params: { ejercicio, mes }, responseType: 'blob' });
    const cd = String((r.headers as any)?.['content-disposition'] || '');
    const m = cd.match(/filename="?([^"]+)"?/);
    const nombre = m ? m[1] : `Declaraciones_${ejercicio}.zip`;
    await this.downloadFile(new Blob([r.data as Blob], { type: 'application/zip' }), nombre);
  }
  /** Declaraciones descomprimidas de un (ejercicio, mes): PDFs/acuses como data-URL base64.
   *  forzar=true vuelve a bajar de SatGo y sustituye el respaldo (clic en el año). */
  async satgoDeclaracionesContenido(ejercicio: number, mes = 0, forzar = false) {
    const r = await this.client.get<APIResponse<any>>('/satgo/consultas/declaraciones/contenido', { params: { ejercicio, mes, forzar: forzar ? 1 : 0 } });
    return r.data;
  }
  /** Resumen de años ya respaldados (conteo por mes), SIN tocar SatGo — para pintar la cuadrícula al entrar. */
  async satgoDeclaracionesResumen() {
    const r = await this.client.get<APIResponse<any>>('/satgo/consultas/declaraciones/resumen');
    return r.data;
  }
  /** Buzón del SAT GUARDADO: comunicados, notificaciones y requerimientos. Sale
   *  del archivo, no del portal, así que abre al instante y sigue enseñando lo
   *  que había aunque el SAT no conteste. */
  async getBuzonNotificaciones(meses?: number) {
    const r = await this.client.get<APIResponse<any>>('/satgo/consultas/buzon',
      { timeout: 180000, params: meses ? { meses } : {} });
    return r.data;
  }
  /** Solicitudes de cancelación pendientes de aprobar. Corren 72 horas y
   *  pasado el plazo la factura se cancela sola. */
  async getCancelacionesPendientes() {
    const r = await this.client.get<APIResponse<any>>('/satgo/consultas/cancelaciones-pendientes',
      { timeout: 90000 });
    return r.data;
  }
  /** ACEPTA O RECHAZA una solicitud de cancelación, sin ir al portal.
   *
   *  `respuesta` va SIN ACENTO: el contrato del SAT sólo admite «Aceptacion» o
   *  «Rechazo», y un «Aceptación» se rechaza sin explicar por qué.
   *
   *  ACEPTAR ES IRREVERSIBLE y tiene efecto fiscal: si ya dedujiste esa
   *  factura, aceptar la cancelación te deja sin el comprobante del gasto. La
   *  pantalla pide confirmación antes de llamar aquí. */
  async responderCancelacion(uuid: string, respuesta: 'Aceptacion' | 'Rechazo') {
    const r = await this.client.post<APIResponse<any>>(
      '/satgo/consultas/cancelaciones/responder', { uuid, respuesta }, { timeout: 120000 });
    return r.data;
  }
  /** «Actualizar»: pregunta al portal, guarda lo nuevo y purga lo de más de dos
   *  años. Tarda: son tres consultas con e.firma. */
  async sincronizarBuzon(meses?: number) {
    const r = await this.client.post<APIResponse<any>>('/satgo/consultas/buzon/sincronizar',
      meses ? { meses } : {}, { timeout: 240000 });
    return r.data;
  }
  /** Contenido de un comunicado del buzón (PDF y/o texto) para leerlo. Si ya se
   *  bajó, sale del archivo. `forzar` reintenta cuando el proveedor falló. */
  async getComunicadoContenido(id: string, forzar = false) {
    const r = await this.client.get<APIResponse<any>>(
      `/satgo/consultas/buzon/comunicado/${encodeURIComponent(id)}`,
      { timeout: 120000, params: forzar ? { forzar: true } : {} });
    return r.data;
  }
  /** Guarda el texto que el contribuyente pegó del portal del SAT.
   *
   *  Hace falta porque el contrato de SatGo tiene un solo endpoint de
   *  comunicados y ninguno de sus diez campos lleva el cuerpo: el SAT lo
   *  publica como HTML dentro de su portal. No se puede traer, pero sí
   *  guardar —y el buzón del SAT no los conserva para siempre—. */
  /** Pausa una empresa que dejó de ser cliente: para cobros y trabajos de
   *  fondo, conserva TODOS los datos. No es la baja definitiva. */
  async adminPausarEmpresa(id: string, motivo: string) {
    const r = await this.client.post<APIResponse<any>>(`/admin/companies/${id}/pausar`, { motivo });
    return r.data;
  }
  /** La vuelve a poner a trabajar: el cliente regresó. */
  async adminReanudarEmpresa(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/admin/companies/${id}/reanudar`, {});
    return r.data;
  }
  /** Las que están en pausa, con cuánto llevan. */
  async adminEmpresasPausadas() {
    const r = await this.client.get<APIResponse<any>>('/admin/companies/pausadas/lista');
    return r.data;
  }
  /** Las que ya cumplieron los dos años. AVISA, no borra. */
  async adminCandidatasABaja() {
    const r = await this.client.get<APIResponse<any>>('/admin/companies/pausadas/candidatas');
    return r.data;
  }
  async guardarTextoBuzon(clase: string, id: string, texto: string) {
    const r = await this.client.post<APIResponse<any>>(
      `/satgo/consultas/buzon/${encodeURIComponent(clase)}/${encodeURIComponent(id)}/texto`,
      { texto }, { timeout: 60000 });
    return r.data;
  }
  /** Contenido de una NOTIFICACIÓN o REQUERIMIENTO: documento, acuse y todos sus
   *  campos. Es otro endpoint: el de comunicados no encuentra los avisos. */
  async getNotificacionContenido(id: string, opciones: { forzar?: boolean; clase?: string } = {}) {
    const r = await this.client.get<APIResponse<any>>(
      `/satgo/consultas/buzon/notificacion/${encodeURIComponent(id)}`,
      { timeout: 120000, params: {
        ...(opciones.forzar ? { forzar: true } : {}),
        ...(opciones.clase ? { clase: opciones.clase } : {}),
      } });
    return r.data;
  }
  /** LOS REQUERIMIENTOS SIN LEER de TODAS las empresas del usuario.
   *
   *  Va aparte del resto del buzón a propósito: un requerimiento obliga y corre
   *  plazo, y quien lleva varias empresas no puede abrir el panel de cada una a
   *  ver si llegó algo. Es un aviso, no una lectura: no trae el documento. */
  async getRequerimientosPendientes(dias?: number) {
    const r = await this.client.get<APIResponse<any>>(
      '/satgo/consultas/buzon/requerimientos',
      { params: dias ? { dias } : {} });
    return r.data;
  }
  // ── PLD / antilavado (LFPIORPI) ──
  async getPldActividades() {
    return (await this.client.get<APIResponse<any>>('/pld/actividades')).data;
  }
  async getPldConfig() {
    return (await this.client.get<APIResponse<any>>('/pld/config')).data;
  }
  async setPldConfig(d: any) {
    return (await this.client.put<APIResponse<any>>('/pld/config', d)).data;
  }
  async getPldTablero() {
    return (await this.client.get<APIResponse<any>>('/pld/tablero')).data;
  }
  async getPldCamposExpediente() {
    return (await this.client.get<APIResponse<any>>('/pld/campos-expediente')).data;
  }
  async getPldExpedientes() {
    return (await this.client.get<APIResponse<any>>('/pld/expedientes')).data;
  }
  async savePldExpediente(d: any) {
    return (await this.client.put<APIResponse<any>>('/pld/expediente', d)).data;
  }
  async getPldAvisoResumen(anio: number, mes: number) {
    return (await this.client.get<APIResponse<any>>('/pld/aviso/resumen', { params: { anio, mes } })).data;
  }
  /** Descarga el BORRADOR del Aviso (XML) del periodo — validar en el Portal SPPLD. */
  async descargarPldAviso(anio: number, mes: number) {
    const r = await this.client.get('/pld/aviso.xml', { params: { anio, mes }, responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Aviso_PLD_${anio}${String(mes).padStart(2, '0')}.xml`);
  }

  /** Pólizas del respaldo que no se pudieron importar (pendientes). */
  async getPolizasPendientes() {
    const r = await this.client.get<APIResponse<any>>('/accounting/polizas-pendientes');
    return r.data;
  }
  async descartarPolizaPendiente(guid: string) {
    const r = await this.client.delete<APIResponse<any>>(`/accounting/polizas-pendientes/${guid}`);
    return r.data;
  }
  /** Detalle crudo de una pendiente: los movimientos del respaldo, para juzgar si existe / se leyó bien. */
  async getPolizaPendienteDetalle(guid: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/polizas-pendientes/${guid}`);
    return r.data;
  }
  /** Mueve los terceros mal colocados a su control correcto (105 cliente / 201 proveedor), renumerados. */
  async reorganizarTerceros() {
    const r = await this.client.post<APIResponse<any>>('/accounting/cuentas/reorganizar-terceros', {});
    return r.data;
  }
  /** El código que le toca a una cuenta nueva bajo ese padre: en la máscara de la
   *  empresa (1-10-25-001) y ocupando el primer hueco libre de la serie. */
  async getSiguienteCodigoCuenta(parentId: string) {
    const r = await this.client.get<APIResponse<any>>('/accounting/cuentas/siguiente-codigo', { params: { parentId } });
    return r.data;
  }
  /** Rellena el agrupador SAT de las cuentas que no lo tienen, heredándolo del padre. */
  async asignarAgrupadorFaltante() {
    const r = await this.client.post<APIResponse<any>>('/accounting/cuentas/asignar-agrupador', {});
    return r.data;
  }
  /** Exporta el catálogo de cuentas completo a Excel (para revisar/corregir agrupadores). */
  async descargarCatalogoExcel() {
    const r = await this.client.get('/accounting/cuentas/catalogo/excel', { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, 'Catalogo_de_cuentas.xlsx');
  }
  /** Descarga la plantilla en blanco del catálogo (para armarlo desde cero e importarlo). */
  async descargarPlantillaCatalogo() {
    const r = await this.client.get('/accounting/cuentas/catalogo/plantilla', { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, 'Plantilla_catalogo_cuentas.xlsx');
  }
  /** Importa el catálogo desde Excel (actualiza las que existen y crea las nuevas). */
  async importarCatalogoExcel(fd: FormData, onProgress?: (pct: number) => void) {
    const r = await this.client.post<APIResponse<any>>('/accounting/cuentas/catalogo/importar', fd,
      { headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (e) => { if (e.total) onProgress?.(Math.round((e.loaded / e.total) * 100)); } });
    return r.data;
  }
  /** Importa el catálogo desde el TXT de CPQ (crea las cuentas con su jerarquía). */
  async importarCatalogoTxt(fd: FormData, onProgress?: (pct: number) => void) {
    const r = await this.client.post<APIResponse<any>>('/accounting/cuentas/catalogo/importar-txt', fd,
      { headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (e) => { if (e.total) onProgress?.(Math.round((e.loaded / e.total) * 100)); } });
    return r.data;
  }
  /** Importa pólizas desde el TXT de CPQ (el catálogo debe estar importado antes). */
  async importarPolizasTxt(fd: FormData, onProgress?: (pct: number) => void) {
    const r = await this.client.post<APIResponse<any>>('/accounting/polizas/importar-txt', fd,
      { headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (e) => { if (e.total) onProgress?.(Math.round((e.loaded / e.total) * 100)); } });
    return r.data;
  }
  /** Importa el catálogo de Contalink (CTLK): sube el archivo (arranca un trabajo en
   *  segundo plano en el backend) y consulta el avance hasta terminar. Así NINGÚN
   *  request queda colgado minutos ni puede tumbar el backend. Devuelve { success, data, message }. */
  async importarContalinkCatalogo(fd: FormData, onProgress?: (pct: number) => void) {
    const r = await this.client.post<APIResponse<any>>('/accounting/contalink/catalogo', fd,
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 600000,
        onUploadProgress: (e) => { if (e.total) onProgress?.(Math.round((e.loaded / e.total) * 40)); } });
    const jobId = (r.data as any)?.data?.jobId;
    if (!jobId) {
      if (r.data && (r.data as any).success === false) throw new Error((r.data as any).message || 'No se pudo importar el catálogo.');
      throw new Error('No se recibió el identificador del proceso de importación.');
    }
    return this.esperarImportacionContalink(jobId, onProgress);
  }
  /** Importa el libro diario (pólizas) de Contalink (CTLK); el catálogo va primero. Mismo
   *  patrón: sube → trabajo en segundo plano → sondeo del avance. */
  async importarContalinkPolizas(fd: FormData, onProgress?: (pct: number) => void) {
    const r = await this.client.post<APIResponse<any>>('/accounting/contalink/polizas', fd,
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 600000,
        onUploadProgress: (e) => { if (e.total) onProgress?.(Math.round((e.loaded / e.total) * 40)); } });
    const jobId = (r.data as any)?.data?.jobId;
    if (!jobId) {
      if (r.data && (r.data as any).success === false) throw new Error((r.data as any).message || 'No se pudieron importar las pólizas.');
      throw new Error('No se recibió el identificador del proceso de importación.');
    }
    return this.esperarImportacionContalink(jobId, onProgress);
  }
  /** Sondea el avance de un import en segundo plano hasta que termine (o falle). Tolera
   *  cortes transitorios (un reinicio del backend) reintentando; un 404 = el job se perdió. */
  private async esperarImportacionContalink(jobId: string, onProgress?: (pct: number) => void) {
    const t0 = Date.now();
    const MAX_MS = 30 * 60 * 1000;      // 30 min de techo
    let fallos = 0;
    for (;;) {
      await new Promise((res) => setTimeout(res, 1500));
      let d: any;
      try {
        const pr = await this.client.get<APIResponse<any>>(`/accounting/contalink/importar/${jobId}`, { timeout: 20000 });
        fallos = 0;
        d = (pr.data as any)?.data || {};
      } catch (e: any) {
        if (e?.response?.status === 404) {
          throw new Error(e?.response?.data?.message || 'El proceso de importación se perdió. Vuelve a subir el archivo (lo ya hecho no se duplica).');
        }
        if (++fallos >= 10) throw new Error('Se perdió la conexión con el proceso de importación. Si no ves los datos, vuelve a subir el archivo (no se duplica).');
        if (Date.now() - t0 > MAX_MS) throw new Error('La importación está tardando demasiado. Vuelve a intentar o sube el libro por año (no se duplica).');
        continue;   // blip transitorio: reintenta el sondeo
      }
      if (d.total > 0) onProgress?.(Math.min(99, 40 + Math.round((d.procesadas / d.total) * 59)));
      if (d.estado === 'listo') { onProgress?.(100); return { success: true, data: d.rep, message: d.mensaje }; }
      if (d.estado === 'error') throw new Error(d.error || 'La importación falló.');
      if (Date.now() - t0 > MAX_MS) throw new Error('La importación está tardando demasiado. Vuelve a intentar o sube el libro por año (no se duplica).');
    }
  }
  /** Propone el agrupador SAT de las cuentas que no lo tienen (por nombre + herencia). Sólo propone. */
  async proponerAgrupadores() {
    const r = await this.client.get<APIResponse<any>>('/accounting/cuentas/agrupador/propuestas');
    return r.data;
  }
  /** Aplica los agrupadores confirmados: items = [{ id, codigo?, agrupador }]. */
  async aplicarAgrupadores(items: Array<{ id: string; codigo?: string; agrupador: string }>) {
    const r = await this.client.post<APIResponse<any>>('/accounting/cuentas/agrupador/aplicar', { items });
    return r.data;
  }
  /** Previsualiza las cuentas con código inválido (folios/fechas colados). */
  async previsualizarLimpiezaCuentas() {
    const r = await this.client.get<APIResponse<any>>('/accounting/cuentas/invalidas');
    return r.data;
  }
  /** Limpia las cuentas con código inválido: borra las vacías, desactiva las que tienen datos. */
  async limpiarCuentasInvalidas() {
    const r = await this.client.post<APIResponse<any>>('/accounting/cuentas/limpiar-invalidas', {});
    return r.data;
  }
  async fijarEquivalenciaCuenta(id: string, datos: any) {
    const r = await this.client.put<APIResponse<any>>(`/accounting/cuentas/${id}/equivalencia`, datos);
    return r.data;
  }
  async getCatalogosExternos() {
    const r = await this.client.get<APIResponse<any>>('/accounting/catalogos-externos');
    return r.data;
  }
  /** Lee y revisa una balanza/respaldo SIN guardar nada (análisis de cliente nuevo). */
  async analizarBalanzaRespaldo(fd: FormData) {
    const r = await this.client.post<APIResponse<any>>(
      '/accounting/balanza/analizar', fd,
      { headers: { 'Content-Type': 'multipart/form-data' } });
    return r.data;
  }
  /** Póliza de APERTURA desde la balanza anterior. dryRun=true sólo previsualiza. */
  async polizaApertura(archivo: File, fecha: string, dryRun: boolean) {
    const fd = new FormData();
    fd.append('archivo', archivo);
    fd.append('fecha', fecha);
    const r = await this.client.post<APIResponse<any>>(
      `/accounting/apertura${dryRun ? '?dryRun=true' : ''}`, fd,
      { headers: { 'Content-Type': 'multipart/form-data' } });
    return r.data;
  }
  /* ── Subcuentas por tercero (máscara 000-00-000) ── */
  async generarSubcuentas(direccion: 'emitidos' | 'recibidos') {
    const r = await this.client.post<APIResponse<any>>('/accounting/subcuentas/generar', { direccion });
    return r.data;
  }
  /** Mete en el catálogo de clientes/proveedores los terceros conocidos (RFC + nombre). */
  async capturarTercerosCatalogo(tipo: 'cliente' | 'proveedor') {
    const r = await this.client.post<APIResponse<any>>('/accounting/terceros/capturar-catalogo', { tipo });
    return r.data;
  }
  async getSubcuentasTercero(tipo: 'cliente' | 'proveedor') {
    const r = await this.client.get<APIResponse<any>>('/accounting/subcuentas', { params: { tipo } });
    return r.data;
  }
  async setCodigoSubcuenta(id: string, codigo: string) {
    const r = await this.client.put<APIResponse<any>>(`/accounting/subcuentas/${id}/codigo`, { codigo });
    return r.data;
  }

  /* ── Autofacturación (Anexo 20 / RMF 2.7.3) ── */
  async getEnajenantes() {
    const r = await this.client.get<APIResponse<any>>('/autofactura/enajenantes');
    return r.data;
  }
  async crearEnajenante(data: any) {
    const r = await this.client.post<APIResponse<any>>('/autofactura/enajenantes', data);
    return r.data;
  }
  async actualizarEnajenante(id: string, data: any) {
    const r = await this.client.put<APIResponse<any>>(`/autofactura/enajenantes/${id}`, data);
    return r.data;
  }
  async borrarEnajenante(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/autofactura/enajenantes/${id}`);
    return r.data;
  }
  async getComprobantesAutofactura(anio?: number, mes?: number) {
    const r = await this.client.get<APIResponse<any>>('/autofactura/comprobantes', { params: { anio, mes } });
    return r.data;
  }
  async getComprobanteAutofactura(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/autofactura/comprobantes/${id}`);
    return r.data;
  }
  async crearComprobanteAutofactura(data: any) {
    const r = await this.client.post<APIResponse<any>>('/autofactura/comprobantes', data);
    return r.data;
  }
  async borrarComprobanteAutofactura(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/autofactura/comprobantes/${id}`);
    return r.data;
  }
  /** Timbrado gated: hoy responde con el motivo (rol SAT de adquirente + PAC). */
  async timbrarComprobanteAutofactura(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/autofactura/comprobantes/${id}/timbrar`);
    return r.data;
  }
  async getAutofacturaConfig() {
    const r = await this.client.get<APIResponse<any>>('/autofactura/config');
    return r.data;
  }
  async setAutofacturaRol(rol: string) {
    const r = await this.client.put<APIResponse<any>>('/autofactura/config', { rol });
    return r.data;
  }

  /* ── Ingresos por producto (ClaveProdServ → 401) ── */
  async getVentasProductos(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>('/accounting/ventas/productos', { params: { anio, mes } });
    return r.data;
  }
  async setVentaProducto(clave: string, descripcion: string | null, cuenta: string | null) {
    const r = await this.client.put<APIResponse<any>>('/accounting/ventas/productos', { clave, descripcion, cuenta });
    return r.data;
  }

  /* ── Compras por producto (ClaveProdServ → 115/601) ── */
  /* ── Motor inteligente de codificación por RFC ── */
  async getCodificacionResumen() {
    const r = await this.client.get<APIResponse<any>>('/accounting/codificacion/resumen');
    return r.data;
  }
  async aprenderCodificacion() {
    const r = await this.client.post<APIResponse<any>>('/accounting/codificacion/aprender', {}, { timeout: 600000 });
    return r.data;
  }
  /* ── Reparar enlaces del respaldo (XML ↔ póliza por importe+RFC+fecha) ── */
  async getDiagnosticoEnlaces(anio?: number) {
    const r = await this.client.get<APIResponse<any>>('/accounting/enlaces-respaldo/diagnostico', { params: anio ? { anio } : {} });
    return r.data;
  }
  async repararEnlacesRespaldo(opts: { anio?: number; aplicar?: boolean; confianza?: 'ALTA' | 'MEDIA' | 'BAJA' } = {}) {
    const r = await this.client.post<APIResponse<any>>('/accounting/enlaces-respaldo/reparar', opts, { timeout: 600000 });
    return r.data;
  }
  async getBandejaCodificacion(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>('/accounting/codificacion/bandeja', { params: { anio, mes } });
    return r.data;
  }
  async codificarFactura(uuid: string, conceptos: Array<{ idx: number; cuenta: string | null }>, guardarRegla = false, motivo?: string) {
    const r = await this.client.put<APIResponse<any>>('/accounting/codificacion/factura', { uuid, conceptos, guardarRegla, motivo });
    return r.data;
  }
  async aceptarSugerenciasCodificacion(anio: number, mes: number, minimo: 'ALTO' | 'MEDIO') {
    const r = await this.client.post<APIResponse<any>>('/accounting/codificacion/aceptar', { anio, mes, minimo });
    return r.data;
  }
  async getEvidenciaCodificacion(rfc: string, clave: string) {
    const r = await this.client.get<APIResponse<any>>('/accounting/codificacion/evidencia', { params: { rfc, clave } });
    return r.data;
  }
  async getMemoriaCodificacion(q?: string) {
    const r = await this.client.get<APIResponse<any>>('/accounting/codificacion/memoria', { params: { q } });
    return r.data;
  }
  async getReglasCodificacion(estado?: string) {
    const r = await this.client.get<APIResponse<any>>('/accounting/codificacion/reglas', { params: { estado } });
    return r.data;
  }
  async crearReglaCodificacion(b: { rfc: string; nombre?: string; clave?: string; cuenta: string; motivo?: string }) {
    const r = await this.client.post<APIResponse<any>>('/accounting/codificacion/reglas', b);
    return r.data;
  }
  async aprobarReglasCodificacion(ids: string[] | null) {
    const r = await this.client.post<APIResponse<any>>('/accounting/codificacion/reglas/aprobar', { ids });
    return r.data;
  }
  async gobernarReglaCodificacion(id: string, b: { estado?: string; cuenta?: string; motivo?: string }) {
    const r = await this.client.patch<APIResponse<any>>(`/accounting/codificacion/reglas/${id}`, b);
    return r.data;
  }
  async getComprasProductos(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>('/accounting/compras/productos', { params: { anio, mes } });
    return r.data;
  }
  async setCompraProducto(clave: string, descripcion: string | null, cuenta: string | null) {
    const r = await this.client.put<APIResponse<any>>('/accounting/compras/productos', { clave, descripcion, cuenta });
    return r.data;
  }
  /** Productos (ClaveProdServ) de compras/ventas SIN cuenta en el periodo — para avisar al reconstruir. */
  async getFacturasSinClasificar(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>('/accounting/facturas-sin-clasificar', { params: { anio, mes } });
    return r.data;
  }
  /** Reconstruye la cartera de cobranza desde los XML (PPD menos complementos de pago). */
  async reconstruirCobranza(rfc?: string) {
    const r = await this.client.get<APIResponse<any>>('/accounting/cobranza/reconstruir', { params: rfc ? { rfc } : {} });
    return r.data;
  }
  /** Cuentas del catálogo con el MISMO código (duplicadas) — preview. */
  async getCuentasDuplicadas() {
    const r = await this.client.get<APIResponse<any>>('/accounting/cuentas-duplicadas');
    return r.data;
  }
  /** Fusiona las cuentas duplicadas en una sola por código (reapunta pólizas y saldos). */
  async fusionarCuentasDuplicadas() {
    const r = await this.client.post<APIResponse<any>>('/accounting/cuentas-duplicadas/fusionar', {});
    return r.data;
  }
  /** Clientes/proveedores con la MISMA razón social (con/sin forma legal) — preview. */
  async getCuentasDuplicadasPorNombre() {
    const r = await this.client.get<APIResponse<any>>('/accounting/cuentas-duplicadas/por-nombre');
    return r.data;
  }
  /** Concentra cada tercero en su cuenta sin forma legal (traspasa movimientos). */
  async fusionarCuentasDuplicadasPorNombre() {
    const r = await this.client.post<APIResponse<any>>('/accounting/cuentas-duplicadas/por-nombre/fusionar', {});
    return r.data;
  }
  /** Conceptos (qué es el gasto/venta) de un CFDI, para previsualizarlo desde Pólizas. */
  async getCfdiConceptos(uuid: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/cfdi/${encodeURIComponent(uuid)}/conceptos`);
    return r.data;
  }
  async generarCompras(anio: number, mes: number, todoElAnio = false) {
    const r = await this.client.post<APIResponse<any>>('/accounting/polizas/generar-compras', { anio, mes, todoElAnio });
    return r.data;
  }
  /** direccion: 'cobros' (cobros de venta) | 'pagos' (pagos de compra); sin él, ambos. */
  async generarCobrosPagos(anio: number, mes: number, todoElAnio = false, direccion?: 'cobros' | 'pagos') {
    const r = await this.client.post<APIResponse<any>>('/accounting/polizas/generar-cobros-pagos', { anio, mes, todoElAnio, direccion });
    return r.data;
  }
  /** Cobro de las ventas PUE del mes (Cargo Banco/209 · Abono Cliente/208) — las que tienen venta pero no cobro. */
  async generarCobrosPue(anio: number, mes: number) {
    const r = await this.client.post<APIResponse<any>>('/accounting/polizas/generar-cobros-pue', { anio, mes });
    return r.data;
  }
  /** Desliga enlaces de respaldo de los CFDI del mes SIN póliza real y recodifica (ventas/compras). */
  async recodificarPeriodo(anio: number, mes: number, modo: 'ventas' | 'compras') {
    const r = await this.client.post<APIResponse<any>>('/accounting/polizas/recodificar', { anio, mes, modo });
    return r.data;
  }
  /** Pago DIRECTO de las compras PUE del mes (Cargo Proveedor/118 · Abono Banco 102/119) — las que tienen compra pero no pago; usa 102.01 y sirve a migradas. */
  async generarPagosPueDirecto(anio: number, mes: number) {
    const r = await this.client.post<APIResponse<any>>('/accounting/polizas/generar-pagos-pue-directo', { anio, mes });
    return r.data;
  }
  /** Deshace las pólizas AUTOMÁTICAS del mes (motor de CFDI, PUE, depreciación), por tipo. */
  async descontabilizarMes(anio: number, mes: number, tipos?: string[]) {
    const r = await this.client.post<APIResponse<any>>('/accounting/polizas/descontabilizar', { anio, mes, tipos });
    return r.data;
  }
  /** Facturas PUE (de contado) del mes pendientes de su póliza de pago. */
  async getPagosPuePendientes(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/pagos-pue/${anio}/${mes}`);
    return r.data;
  }
  /** Genera el pago de las PUE. asignaciones = {uuid: bancoCuentaId} por factura;
   *  bancoCuentaId es el banco por defecto (cuando la empresa tiene uno solo). */
  async generarPagosPue(anio: number, mes: number, opts: { bancoCuentaId?: string; asignaciones?: Record<string, string>; modo?: 'todo-banco' | 'caja-y-banco' } = {}) {
    const r = await this.client.post<APIResponse<any>>('/accounting/polizas/generar-pagos-pue', { anio, mes, ...opts });
    return r.data;
  }
  /** El asiento contable (pólizas) que tocan un CFDI, por su UUID. */
  async getAsientoPorUuid(uuid: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/asiento/${uuid}`);
    return r.data;
  }
  /** Genera el pago de UNA factura PUE contra el banco elegido. */
  async pagarPue(uuid: string, bancoCuentaId: string) {
    const r = await this.client.post<APIResponse<any>>('/accounting/polizas/pago-pue', { uuid, bancoCuentaId });
    return r.data;
  }

  /* ── Pólizas (paso 1: ventas) ── */
  async getPolizas(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>('/accounting/polizas', { params: { anio, mes } });
    return r.data;
  }
  /** Descarga el Libro diario a Excel por rango de fechas (dispara la descarga en el navegador). */
  async exportarLibroDiarioExcel(desde: string, hasta: string) {
    const r = await this.client.get('/accounting/polizas/excel', { params: { desde, hasta }, responseType: 'blob' });
    const blob = new Blob([r.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    await this.downloadFile(blob, `libro-diario_${desde}_${hasta}.xlsx`);
  }
  async getPolizasConCuadre(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>('/accounting/polizas/con-cuadre', { params: { anio, mes } });
    return r.data;
  }
  async generarVentas(anio: number, mes: number, todoElAnio = false) {
    const r = await this.client.post<APIResponse<any>>('/accounting/polizas/generar-ventas', { anio, mes, todoElAnio });
    return r.data;
  }
  async borrarPolizasCfdi(anio: number, mes: number) {
    const r = await this.client.delete<APIResponse<any>>('/accounting/polizas/cfdi', { params: { anio, mes } });
    return r.data;
  }
  async crearPolizaManual(datos: any) {
    const r = await this.client.post<APIResponse<any>>('/accounting/polizas/manual', datos);
    return r.data;
  }
  /** Sube XML(s) de facturas recibidas para contabilizarlas (los indexa a cfdi_recibidos). */
  async subirXmlCompra(fd: FormData) {
    const r = await this.client.post<APIResponse<any>>('/accounting/compras/subir-xml', fd,
      { headers: { 'Content-Type': 'multipart/form-data' } });
    return r.data;
  }
  async borrarPoliza(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/accounting/polizas/${id}`);
    return r.data;
  }
  async editarPoliza(id: string, datos: any) {
    const r = await this.client.put<APIResponse<any>>(`/accounting/polizas/${id}`, datos);
    return r.data;
  }

  /* ── Activos fijos y depreciación ── */
  async getActivos() {
    const r = await this.client.get<APIResponse<any>>('/accounting/activos');
    return r.data;
  }
  async detectarActivos(anio: number, mes: number, desde?: string, hasta?: string) {
    const r = await this.client.get<APIResponse<any>>('/accounting/activos/detectar', { params: { anio, mes, desde, hasta } });
    return r.data;
  }
  async getCedulaActivo(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/activos/${id}/cedula`);
    return r.data;
  }
  /** Descarga las cédulas de depreciación Y amortización (ambas) en Excel o PDF. */
  async descargarCedulaActivos(formato: 'excel' | 'pdf') {
    const ext = formato === 'pdf' ? 'pdf' : 'xlsx';
    const r = await this.client.get(`/accounting/activos/cedula.${ext}`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Cedulas_depreciacion_amortizacion.${ext}`);
  }
  async registrarActivo(datos: any) {
    const r = await this.client.post<APIResponse<any>>('/accounting/activos', datos);
    return r.data;
  }
  async registrarActivosDetectados(activos: any[]) {
    const r = await this.client.post<APIResponse<any>>('/accounting/activos/registrar-detectados', { activos });
    return r.data;
  }
  async actualizarActivo(id: string, datos: any) {
    const r = await this.client.put<APIResponse<any>>(`/accounting/activos/${id}`, datos);
    return r.data;
  }
  async borrarActivo(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/accounting/activos/${id}`);
    return r.data;
  }
  async generarDepreciacion(anio: number, mes: number) {
    const r = await this.client.post<APIResponse<any>>('/accounting/polizas/generar-depreciacion', { anio, mes });
    return r.data;
  }

  /* ── Periodos contables ── */
  async getPeriodosContables(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/periodos/${anio}`);
    return r.data;
  }
  async cargarBalanzaEnPeriodo(anio: number, mes: number, fd: FormData) {
    const r = await this.client.post<APIResponse<any>>(
      `/accounting/periodos/${anio}/${mes}/balanza`, fd,
      { headers: { 'Content-Type': 'multipart/form-data' } });
    return r.data;
  }
  async cerrarPeriodoContable(anio: number, mes: number) {
    const r = await this.client.post<APIResponse<any>>(`/accounting/periodos/${anio}/${mes}/cerrar`);
    return r.data;
  }
  async reabrirPeriodoContable(anio: number, mes: number) {
    const r = await this.client.post<APIResponse<any>>(`/accounting/periodos/${anio}/${mes}/reabrir`);
    return r.data;
  }

  /** Todos los estados del mes, desde los saldos del periodo. */
  async getEstadosDelPeriodo(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/estados/${anio}/${mes}`);
    return r.data;
  }
  async getBalanzaDelPeriodo(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/estados/${anio}/${mes}/balanza`);
    return r.data;
  }
  /** El mes de trabajo (siguiente al último cerrado): las pantallas arrancan ahí. */
  async getPeriodoActivo() {
    const r = await this.client.get<APIResponse<{ anio: number; mes: number }>>('/accounting/periodo-activo');
    return r.data;
  }
  /* ── Indicadores económicos (INPC, UMA, SM, UMI) ── */
  async getIndicadores() {
    const r = await this.client.get<APIResponse<any>>('/accounting/indicadores');
    return r.data;
  }
  /** La UMA que sale del INPC con el metodo del INEGI. Es PROPUESTA, no dato. */
  async getUmaPropuesta(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/indicadores/uma-propuesta/${anio}`);
    return r.data;
  }
  /** Baja de CONASAMI los dos salarios minimos del anio. Es PROPUESTA. */
  async getSalariosConasami(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/indicadores/salarios-conasami/${anio}`);
    return r.data;
  }
  /** Captura o actualiza UMA/SM/UMI de un anio. Deja el anio SIN confirmar. */
  async guardarEjercicioIndicadores(anio: number, payload: any) {
    const r = await this.client.put<APIResponse<any>>(`/accounting/indicadores/ejercicio/${anio}`, payload);
    return r.data;
  }
  /** Firma de que alguien cotejo los numeros contra el DOF / el boletin. */
  async confirmarEjercicioIndicadores(anio: number) {
    const r = await this.client.post<APIResponse<any>>(`/accounting/indicadores/ejercicio/${anio}/confirmar`, {});
    return r.data;
  }
  async getInpcSerie(limite = 36) {
    const r = await this.client.get<APIResponse<any>>('/accounting/indicadores/inpc', { params: { limite } });
    return r.data;
  }
  /** Baja el INPC. `fuente` opcional ('inegi'|'banxico') fuerza una sola fuente. */
  async actualizarInpc(fuente?: 'inegi' | 'banxico') {
    const r = await this.client.post<APIResponse<any>>('/accounting/indicadores/inpc/actualizar', fuente ? { fuente } : {});
    return r.data;
  }
  /** Importa el INPC desde un archivo del INEGI (CSV/XLSX), sin token. */
  async importarInpcArchivo(file: File) {
    const fd = new FormData(); fd.append('archivo', file);
    const r = await this.client.post<APIResponse<any>>('/accounting/indicadores/inpc/importar', fd,
      { headers: { 'Content-Type': 'multipart/form-data' } });
    return r.data;
  }
  async calcActualizacionRecargos(payload: { monto: number; fechaDebio: string; fechaPago: string }) {
    const r = await this.client.post<APIResponse<any>>('/accounting/indicadores/actualizacion-recargos', payload);
    return r.data;
  }
  async calcAjusteInflacion(payload: { anio: number; saldoPromedioCreditos: number; saldoPromedioDeudas: number }) {
    const r = await this.client.post<APIResponse<any>>('/accounting/indicadores/ajuste-inflacion', payload);
    return r.data;
  }
  /* ── Estímulo fiscal a combustibles (DOF): sólo lo APROBADO ── */
  async estimuloVigente(combustible = 'DIESEL') {
    const r = await this.client.get<APIResponse<any>>('/accounting/indicadores/estimulos/vigente', { params: { combustible } });
    return r.data;
  }
  async estimulosHistorico(params: { ejercicio?: number; mes?: number; combustible?: string }) {
    const r = await this.client.get<APIResponse<any>>('/accounting/indicadores/estimulos', { params });
    return r.data;
  }
  async calcularEstimulo(payload: { fecha: string; litros: string; precioLitro?: string; combustible: string; uuidCfdi?: string }) {
    const r = await this.client.post<APIResponse<any>>('/accounting/indicadores/estimulos/calcular', payload);
    return r.data;
  }
  async cuotasIepsDelAnio(anio: number) {
    const r = await this.client.get<APIResponse<any>>('/accounting/indicadores/estimulos/cuotas', { params: { anio } });
    return r.data;
  }
  async indicadoresEvidencia(anio?: number) {
    const r = await this.client.get<APIResponse<any>>('/accounting/indicadores/evidencia', { params: anio ? { anio } : {} });
    return r.data;
  }
  async guardarIndicadorEvidencia(anio: number, indicador: string, payload: any) {
    const r = await this.client.put<APIResponse<any>>(`/accounting/indicadores/evidencia/${anio}/${indicador}`, payload);
    return r.data;
  }
  /* ── Super Admin: revisión de lo que se leyó del DOF ── */
  async adminEstimulos(params: { estado?: string; ejercicio?: number; combustible?: string }) {
    const r = await this.client.get<APIResponse<any>>('/admin/estimulos-combustibles/registros', { params });
    return r.data;
  }
  async adminEstimuloHistorial(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/admin/estimulos-combustibles/registros/${id}/historial`);
    return r.data;
  }
  async adminEstimuloSimular(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/admin/estimulos-combustibles/registros/${id}/simular`, {});
    return r.data;
  }
  async adminEstimulosAprobar(tabla: 'ESTIMULO' | 'CUOTA', ids: string[]) {
    const r = await this.client.post<APIResponse<any>>('/admin/estimulos-combustibles/aprobar', { tabla, ids });
    return r.data;
  }
  async adminEstimuloRechazar(tabla: 'ESTIMULO' | 'CUOTA', id: string, justificacion: string) {
    const r = await this.client.post<APIResponse<any>>('/admin/estimulos-combustibles/rechazar', { tabla, id, justificacion });
    return r.data;
  }
  async adminEstimuloCorregir(tabla: 'ESTIMULO' | 'CUOTA', id: string, cambios: Record<string, string>, justificacion: string) {
    const r = await this.client.post<APIResponse<any>>('/admin/estimulos-combustibles/corregir', { tabla, id, cambios, justificacion });
    return r.data;
  }
  async adminDofPublicaciones(params: { desde?: string; hasta?: string; tipo?: string }) {
    const r = await this.client.get<APIResponse<any>>('/admin/estimulos-combustibles/publicaciones', { params });
    return r.data;
  }
  async adminDofCorridas() {
    const r = await this.client.get<APIResponse<any>>('/admin/estimulos-combustibles/corridas');
    return r.data;
  }
  async adminDofEjecutar(payload: { desde?: string; hasta?: string }) {
    const r = await this.client.post<APIResponse<any>>('/admin/estimulos-combustibles/ejecutar', payload, { timeout: 600000 });
    return r.data;
  }
  async adminDofImportarHistorico(anio: number) {
    const r = await this.client.post<APIResponse<any>>('/admin/estimulos-combustibles/importar-historico', { anio });
    return r.data;
  }
  async adminDofConfig() {
    const r = await this.client.get<APIResponse<any>>('/admin/estimulos-combustibles/config');
    return r.data;
  }
  async adminDofGuardarConfig(payload: { activo?: boolean; hora?: string; diasAtras?: number }) {
    const r = await this.client.put<APIResponse<any>>('/admin/estimulos-combustibles/config', payload);
    return r.data;
  }
  async calcPerdidaFiscal(payload: { perdida: number; anioPerdida: number; anioAplicacion: number }) {
    const r = await this.client.post<APIResponse<any>>('/accounting/indicadores/perdida-fiscal', payload);
    return r.data;
  }
  /** Auditoría de cuadre: pólizas descuadradas, balanza y balance↔resultados. mes=0 = año completo. */
  async getValidacionContable(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/validacion/${anio}/${mes}`);
    return r.data;
  }
  /** Reporte especial: balanza agrupada por agrupador SAT, con cada cuenta contable. */
  async getBalanzaEspecial(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/reportes-especiales/balanza/${anio}/${mes}`);
    return r.data;
  }
  /** Reporte especial: situación financiera por sección → agrupador → cuenta + fuera de rubro. */
  async getSituacionEspecial(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/reportes-especiales/situacion/${anio}/${mes}`);
    return r.data;
  }
  async descargarBalanzaEspecial(anio: number, mes: number) {
    const r = await this.client.get(`/accounting/reportes-especiales/balanza/${anio}/${mes}/excel`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Balanza_especial_${anio}-${String(mes).padStart(2, '0')}.xlsx`);
  }
  async descargarSituacionEspecial(anio: number, mes: number) {
    const r = await this.client.get(`/accounting/reportes-especiales/situacion/${anio}/${mes}/excel`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Situacion_especial_${anio}-${String(mes).padStart(2, '0')}.xlsx`);
  }
  /** Importa un paquete de respaldo (los JSON del extractor) a la empresa activa. */
  async importarRespaldo(fd: FormData) {
    const r = await this.client.post<APIResponse<any>>('/accounting/contpaqi/importar', fd,
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 600000 });
    return r.data;
  }
  /** Lee el .zip del extractor en el SERVIDOR (robusto con respaldos grandes) y devuelve el
   *  resumen SIN importar. El navegador no descomprime ni parsea el paquete. */
  async previewRespaldoZip(file: File) {
    const fd = new FormData();
    fd.append('paquete', file);
    fd.append('preview', 'true');
    const r = await this.client.post<APIResponse<any>>('/accounting/contpaqi/importar-zip', fd,
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 600000 });
    return r.data;
  }
  /** Importa el .zip del extractor descomprimiéndolo en el servidor. `fd` lleva `paquete` (el .zip) + opciones. */
  async importarRespaldoZip(fd: FormData) {
    const r = await this.client.post<APIResponse<any>>('/accounting/contpaqi/importar-zip', fd,
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 600000 });
    return r.data;
  }

  /** Recupera los XML/CFDI de un .zip de respaldo CPQ a la bóveda (aparecen en el calendario). */
  async recuperarXmlRespaldo(file: File) {
    const fd = new FormData();
    fd.append('archivo', file);
    const r = await this.client.post<APIResponse<any>>('/accounting/recuperacion-cpq', fd,
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 900000 });
    return r.data;
  }
  async getRecuperacionCorridas() {
    const r = await this.client.get<APIResponse<any[]>>('/accounting/recuperacion-cpq/corridas');
    return r.data;
  }
  /** Sube un LOTE de CFDI ya extraídos en el navegador (evita subir el .zip entero). */
  async recuperarXmlLote(archivo: string, xmls: string[]) {
    const r = await this.client.post<APIResponse<any>>('/accounting/recuperacion-cpq/lote',
      { archivo, xmls }, { timeout: 120000 });
    return r.data;
  }
  /** Cierra la corrida: escribe una fila de bitácora con los totales acumulados. */
  async registrarCorridaRecuperacion(archivo: string, resumen: any) {
    const r = await this.client.post<APIResponse<any>>('/accounting/recuperacion-cpq/corrida', { archivo, resumen });
    return r.data;
  }

  /** Descarga la herramienta de importación de respaldos, ya configurada con la
   *  dirección de ESTE servidor (nexo.txt dentro del zip). */
  async descargarHerramientaRespaldo() {
    const r = await this.client.get('/accounting/contpaqi/herramienta', { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, 'Importar respaldo NEXO.zip');
  }

  /** El auxiliar de una cuenta en el mes: sus movimientos con folio de póliza. */
  async getAuxiliarCuenta(cuenta: string, anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(
      `/accounting/estados/${anio}/${mes}/auxiliar`, { params: { cuenta } });
    return r.data;
  }

  /* ── Descargas de reportes contables (Excel / PDF, con encabezado de la casa) ── */
  async descargarBalanzaExcel(anio: number, mes: number) {
    const r = await this.client.get(`/accounting/estados/${anio}/${mes}/balanza/excel`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Balanza_${anio}-${String(mes).padStart(2, '0')}.xlsx`);
  }
  /** Reporte del ejercicio con 12 columnas (una por mes): balanza / situacion / resultados. */
  async descargarReporteAnual(anio: number, tipo: 'balanza' | 'situacion' | 'resultados' | 'flujo' | 'capital' | 'razones') {
    const r = await this.client.get(`/accounting/estados/${anio}/anual/excel`, { params: { tipo }, responseType: 'blob' });
    const bases: Record<string, string> = {
      resultados: 'Estado_de_resultados', situacion: 'Situacion_financiera', balanza: 'Balanza',
      flujo: 'Flujo_de_efectivo', capital: 'Cambios_en_el_capital', razones: 'Razones_financieras',
    };
    await this.downloadFile(r.data as Blob, `${bases[tipo] || 'Reporte'}_anual_${anio}.xlsx`);
  }
  async descargarBalanzaPdf(anio: number, mes: number) {
    const r = await this.client.get(`/accounting/estados/${anio}/${mes}/balanza/pdf`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Balanza_${anio}-${String(mes).padStart(2, '0')}.pdf`);
  }
  /** Balance general (contable, no NIF): el árbol del catálogo con saldos al corte. */
  async getBalanceGeneral(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/balance-general/${anio}/${mes}`);
    return r.data;
  }
  async descargarBalanceGeneral(anio: number, mes: number, formato: 'excel' | 'pdf') {
    const r = await this.client.get(`/accounting/balance-general/${anio}/${mes}/${formato}`, { responseType: 'blob' });
    const ext = formato === 'pdf' ? 'pdf' : 'xlsx';
    await this.downloadFile(r.data as Blob, `Balance_general_${anio}-${String(mes).padStart(2, '0')}.${ext}`);
  }
  /** Estado de resultados contable (no NIF): árbol de cuentas de resultados. */
  async getEstadoResultadosContable(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/estado-resultados-contable/${anio}/${mes}`);
    return r.data;
  }
  async getEstadoResultadosContableAnual(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/estado-resultados-contable-anual/${anio}`);
    return r.data;
  }
  async descargarEstadoResultadosContable(anio: number, mes: number, formato: 'excel' | 'pdf') {
    const r = await this.client.get(`/accounting/estado-resultados-contable/${anio}/${mes}/${formato}`, { responseType: 'blob' });
    const ext = formato === 'pdf' ? 'pdf' : 'xlsx';
    await this.downloadFile(r.data as Blob, `Estado_resultados_${anio}-${String(mes).padStart(2, '0')}.${ext}`);
  }
  async descargarEstadoResultadosContableAnual(anio: number, formato: 'excel' | 'pdf') {
    const r = await this.client.get(`/accounting/estado-resultados-contable-anual/${anio}/${formato}`, { responseType: 'blob' });
    const ext = formato === 'pdf' ? 'pdf' : 'xlsx';
    await this.downloadFile(r.data as Blob, `Estado_resultados_anual_${anio}.${ext}`);
  }
  async descargarAuxiliarExcel(cuenta: string, anio: number, mes: number) {
    const r = await this.client.get(`/accounting/estados/${anio}/${mes}/auxiliar/excel`,
      { params: { cuenta }, responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Auxiliar_${cuenta}_${anio}-${String(mes).padStart(2, '0')}.xlsx`);
  }
  async descargarAuxiliarPdf(cuenta: string, anio: number, mes: number) {
    const r = await this.client.get(`/accounting/estados/${anio}/${mes}/auxiliar/pdf`,
      { params: { cuenta }, responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Auxiliar_${cuenta}_${anio}-${String(mes).padStart(2, '0')}.pdf`);
  }
  async descargarSituacion(anio: number, mes: number, formato: 'excel' | 'pdf') {
    const r = await this.client.get(`/accounting/estados/${anio}/${mes}/situacion/${formato}`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Situacion_${anio}-${String(mes).padStart(2, '0')}.${formato === 'pdf' ? 'pdf' : 'xlsx'}`);
  }
  async descargarResultados(anio: number, mes: number, formato: 'excel' | 'pdf') {
    const r = await this.client.get(`/accounting/estados/${anio}/${mes}/resultados/${formato}`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Resultados_${anio}-${String(mes).padStart(2, '0')}.${formato === 'pdf' ? 'pdf' : 'xlsx'}`);
  }
  async descargarFlujo(anio: number, mes: number, formato: 'excel' | 'pdf') {
    const r = await this.client.get(`/accounting/estados/${anio}/${mes}/flujo/${formato}`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Flujo_${anio}-${String(mes).padStart(2, '0')}.${formato === 'pdf' ? 'pdf' : 'xlsx'}`);
  }
  async descargarCambios(anio: number, mes: number, formato: 'excel' | 'pdf') {
    const r = await this.client.get(`/accounting/estados/${anio}/${mes}/cambios/${formato}`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `CambiosCapital_${anio}-${String(mes).padStart(2, '0')}.${formato === 'pdf' ? 'pdf' : 'xlsx'}`);
  }
  async descargarRazones(anio: number, mes: number, formato: 'excel' | 'pdf') {
    const r = await this.client.get(`/accounting/estados/${anio}/${mes}/razones/${formato}`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Razones_${anio}-${String(mes).padStart(2, '0')}.${formato === 'pdf' ? 'pdf' : 'xlsx'}`);
  }

  /* ── Reportes fiscales: DIOT y Contabilidad Electrónica (Anexo 24) ── */
  /** DIOT del mes: compras por proveedor con IVA por tasa e IVA retenido. */
  async getDiot(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/diot/${anio}/${mes}`);
    return r.data;
  }
  /** Archivo .txt de carga masiva DIOT 2025 para el portal del SAT. */
  async descargarDiotBatch(anio: number, mes: number, opts: {
    tipoOperacion?: string; region?: 'none' | 'norte' | 'sur'; proporcion?: boolean;
  } = {}) {
    const r = await this.client.get(`/accounting/diot/${anio}/${mes}/batch`, {
      params: {
        tipoOperacion: opts.tipoOperacion || '85',
        region: opts.region || 'none',
        proporcion: opts.proporcion ? 'true' : 'false',
      },
      responseType: 'blob',
    });
    await this.downloadFile(r.data as Blob,
      this.nombreDeHeader(r, `DIOT_${anio}${String(mes).padStart(2, '0')}.txt`));
  }
  /** El nombre del archivo lo pone el SAT (RFC+periodo); se lee del header. */
  private nombreDeHeader(r: any, alterno: string): string {
    const cd = String(r.headers?.['content-disposition'] || '');
    const m = /filename="?([^";]+)"?/i.exec(cd);
    return m?.[1] || alterno;
  }
  /** Catálogo de cuentas XML (Contabilidad Electrónica). */
  async descargarCatalogoElectronico(anio: number, mes: number) {
    const r = await this.client.get(
      `/accounting/contabilidad-electronica/catalogo/${anio}/${mes}`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob,
      this.nombreDeHeader(r, `Catalogo_${anio}-${String(mes).padStart(2, '0')}.xml`));
  }
  /** Balanza de comprobación XML (Contabilidad Electrónica). tipoEnvio N normal / C complementaria. */
  async descargarBalanzaElectronica(anio: number, mes: number, tipoEnvio: 'N' | 'C' = 'N') {
    const r = await this.client.get(
      `/accounting/contabilidad-electronica/balanza/${anio}/${mes}`,
      { params: { tipoEnvio }, responseType: 'blob' });
    await this.downloadFile(r.data as Blob,
      this.nombreDeHeader(r, `Balanza_${anio}-${String(mes).padStart(2, '0')}B${tipoEnvio}.xml`));
  }
  /** La misma balanza XML, pero comprimida en .zip (el XML conserva su nombre del SAT adentro). */
  async descargarBalanzaElectronicaZip(anio: number, mes: number, tipoEnvio: 'N' | 'C' = 'N') {
    const r = await this.client.get(
      `/accounting/contabilidad-electronica/balanza/${anio}/${mes}/zip`,
      { params: { tipoEnvio }, responseType: 'blob' });
    await this.downloadFile(r.data as Blob,
      this.nombreDeHeader(r, `Balanza_${anio}-${String(mes).padStart(2, '0')}B${tipoEnvio}.zip`));
  }
  /** Vista previa (JSON) del catálogo / balanza de Contabilidad Electrónica. */
  async getCatalogoElectronicoPreview(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/contabilidad-electronica/catalogo/${anio}/${mes}/preview`);
    return r.data;
  }
  async getBalanzaElectronicaPreview(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/contabilidad-electronica/balanza/${anio}/${mes}/preview`);
    return r.data;
  }
  /** Deriva/actualiza la balanza del mes desde las pólizas (journal_lines). */
  async actualizarBalanzaDesdePolizas(anio: number, mes: number) {
    const r = await this.client.post<APIResponse<any>>(`/accounting/periodos/${anio}/${mes}/desde-polizas`);
    return r.data;
  }
  /** Captura MANUAL del saldo inicial y/o final de una cuenta en la balanza del periodo. */
  async setBalanzaSaldoManual(anio: number, mes: number, codigo: string,
    saldos: { saldoInicial?: number | null; saldoFinal?: number | null }) {
    const r = await this.client.post<APIResponse<any>>(`/accounting/periodos/${anio}/${mes}/saldo-manual`, { codigo, ...saldos });
    return r.data;
  }
  /** Reconstruye la balanza de los 12 meses del año desde las pólizas, en orden. */
  async actualizarBalanzaAnualDesdePolizas(anio: number) {
    const r = await this.client.post<APIResponse<any>>(`/accounting/periodos/${anio}/desde-polizas-anual`);
    return r.data;
  }
  /** Reconstrucción INTEGRAL: reconstruye la balanza de TODOS los ejercicios con
   *  pólizas de un tirón (tras importar un respaldo). */
  async reconstruirIntegral() {
    const r = await this.client.post<APIResponse<any>>('/accounting/periodos/reconstruir-integral');
    return r.data;
  }

  /* ── Programación de la descarga del SAT ── */
  async getProgramacionSat() {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/programacion');
    return r.data;
  }
  /** ¿Corre el descargador solo? y si no, por qué (cron, SAT_VAULT_KEY, transporte, e.firma). */
  async getAutomatizacionSat() {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/automatizacion');
    return r.data;
  }

  /* ── Vista fiscal de una persona física desde sus XML (nómina + ingresos/egresos) ── */
  async getNominaPF(anio: number, mes = 0) {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/pf/nomina', { params: { anio, mes } });
    return r.data;
  }
  async getResumenPF(anio: number) {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/pf/resumen', { params: { anio } });
    return r.data;
  }
  /** Respaldo (.zip) de los XML del SAT almacenados (la fuente de la verdad). */
  async descargarRespaldoXml(anio?: number, mes?: number, direccion?: string) {
    const r = await this.client.get('/sat-descarga/respaldo.zip',
      { params: { anio, mes: mes || undefined, direccion: direccion || undefined }, responseType: 'blob' });
    const nombre = `Respaldo_XML_${direccion || 'todos'}_${anio || 'todo'}${mes ? '-' + String(mes).padStart(2, '0') : ''}.zip`;
    await this.downloadFile(r.data as Blob, nombre);
  }
  async guardarProgramacionSat(cfg: any) {
    const r = await this.client.put<APIResponse<any>>('/sat-descarga/programacion', cfg);
    return r.data;
  }
  async crearDiarioSat() {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/diario');
    return r.data;
  }
  /** Avanza la descarga del SAT de TODAS mis empresas con e.firma vigente (en 2º plano). */
  async avanzarDescargaTodas() {
    const r = await this.client.post<APIResponse<{ empresas: number }>>('/sat-descarga/avanzar-todas');
    return r.data;
  }
  async reiniciarSatDescarga() {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/reiniciar');
    return r.data;
  }
  /** Re-verifica por el servicio fiscal el estatus de los CFDI guardados y marca cancelados. */
  async verificarCanceladosSat(limite = 50) {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/verificar-cancelados', { limite });
    return r.data;
  }
  /** Quita de la lista los trabajos terminados/cancelados (los XML se conservan). */
  async limpiarTrabajosTerminados() {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/limpiar-terminados');
    return r.data;
  }
  /** Borra SÓLO las descargas pendientes/en curso (los XML ya bajados se conservan). */
  async borrarPendientesSat() {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/borrar-pendientes');
    return r.data;
  }
  async reintentarSatAtoradas() {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/reintentar');
    return r.data;
  }
  /** Prueba de solo lectura: autentica la e.firma y pregunta al SAT por las en vuelo. */
  async diagnosticoSat() {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/diagnostico');
    return r.data;
  }
  async crearEjercicioSat(ejercicio: number, opts: any = {}) {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/ejercicio',
      { ejercicio, ...opts });
    return r.data;
  }
  /** Estado por día (calendario) de la descarga de XML. */
  async getCoberturaSat(anio: number, direccion: 'recibidos' | 'emitidos') {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/cobertura', { params: { anio, direccion } });
    return r.data;
  }
  /** Cobertura combinada (emitidos + recibidos) para un solo calendario. */
  async getCoberturaCombinada(anio: number) {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/cobertura-combinada', { params: { anio } });
    return r.data;
  }
  /** Crea trabajos para los meses del año con días faltantes. */
  async llenarHuecosSat(anio: number, direccion: 'recibidos' | 'emitidos') {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/llenar-huecos', { anio, direccion });
    return r.data;
  }

  async evaluarNif(fd: FormData) {
    const r = await this.client.post<APIResponse<any>>('/accounting/nif/evaluar', fd,
      { headers: { 'Content-Type': 'multipart/form-data' } });
    return r.data;
  }
  async getReglasNif() {
    const r = await this.client.get<APIResponse<any>>('/accounting/nif/reglas');
    return r.data;
  }

  async getNormasNif() {
    const r = await this.client.get<APIResponse<any>>('/accounting/nif');
    return r.data;
  }
  async getFaltantesAnexo24() {
    const r = await this.client.get<APIResponse<any>>('/accounting/referencias/faltantes');
    return r.data;
  }
  async sembrarReferenciasContables() {
    const r = await this.client.post<APIResponse<any>>('/accounting/referencias/sembrar');
    return r.data;
  }
  async activarContabilidad(datos: any) {
    const r = await this.client.post<APIResponse<any>>('/accounting/activar', datos);
    return r.data;
  }

  /** Los bancos con su clave de 3 dígitos (catálogo SPEI/ABM). */
  async getCatalogoBancos() {
    const r = await this.client.get<APIResponse<any>>('/treasury/bancos/catalogo');
    return r.data;
  }
  async borrarEstadoDeCuenta(estadoId: string) {
    const r = await this.client.delete<APIResponse<any>>(`/treasury/bancos/estados/${estadoId}`);
    return r.data;
  }

  /** El archivo puente: el estado de cuenta como CSV, para contabilidad. */
  async descargarCsvEstado(estadoId: string, nombre: string) {
    const r = await this.client.get(`/treasury/bancos/estados/${estadoId}/csv`,
      { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, nombre);
  }

  async getControlMensual(cuentaId: string, anio?: number) {
    const r = await this.client.get<APIResponse<any>>(
      `/treasury/bancos/cuentas/${cuentaId}/control`, { params: { anio } });
    return r.data;
  }
  /** El detalle de un estado de cuenta: saldos y movimientos. */
  async getDetalleEstadoBanco(estadoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/treasury/bancos/estados/${estadoId}`);
    return r.data;
  }
  /** El estado de cuenta como Excel. */
  async descargarExcelEstado(estadoId: string, nombre: string) {
    const r = await this.client.get(`/treasury/bancos/estados/${estadoId}/excel`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, nombre);
  }

  async listPayments() {
    const r = await this.client.get('/payments');
    return r.data;
  }

  async getInvoicePayments(invoiceId: string) {
    const r = await this.client.get(`/payments/by-invoice/${invoiceId}`);
    return r.data;
  }

  async paymentPDF(paymentId: string, inline = false) {
    const r = await this.client.get(`/payments/${paymentId}/pdf${inline ? '?inline=1' : ''}`, {
      responseType: 'blob',
    });
    return r.data;
  }

  async paymentXML(paymentId: string) {
    const r = await this.client.get(`/payments/${paymentId}/xml`, { responseType: 'blob' });
    return r.data;
  }

  async creditNotePDF(noteId: string, inline = false) {
    const r = await this.client.get(`/credit-notes/${noteId}/pdf${inline ? '?inline=1' : ''}`, {
      responseType: 'blob',
    });
    return r.data;
  }

  async creditNoteXML(noteId: string) {
    const r = await this.client.get(`/credit-notes/${noteId}/xml`, { responseType: 'blob' });
    return r.data;
  }

  /* ───────────── Notas de Crédito ───────────── */

  async getCreditNoteMotivos() {
    const r = await this.client.get('/credit-notes/motivos');
    return r.data;
  }

  async listCreditNotes() {
    const r = await this.client.get('/credit-notes');
    return r.data;
  }

  async createCreditNote(data: {
    customerId: string;
    invoiceId: string;
    tipoRelacion?: string;
    motivo?: string;
    amount?: number;
    discountPercent?: number;
    iva?: number;
    currency?: string;
    applyToInvoice?: boolean;
  }) {
    const r = await this.client.post('/credit-notes', data);
    return r.data;
  }

  async getInvoiceBalance(invoiceId: string) {
    const r = await this.client.get(`/invoices/${invoiceId}/balance`);
    return r.data;
  }

  async getDashboardSummary() {
    const r = await this.client.get('/invoices/dashboard/summary');
    return r.data;
  }

  /** Consumo de timbres del mes en curso vs cap del plan (iguala = 100). */
  async getMonthlyUsage() {
    const r = await this.client.get('/archive/usage/current-month');
    return r.data;
  }

  /** Solo ADMIN — descarga paquete fiscal de una compañía específica. */
  async adminDownloadPackage(opts: {
    companyId: string;
    from?: string; to?: string;
    format?: 'xml' | 'both';
    limit?: number;
  }) {
    const params = new URLSearchParams({
      companyId: opts.companyId,
      format: opts.format || 'xml',
      limit:  String(opts.limit || 100),
      ...(opts.from ? { from: opts.from } : {}),
      ...(opts.to   ? { to:   opts.to   } : {}),
    });
    const r = await this.client.get(`/archive/admin/invoices.zip?${params.toString()}`, {
      responseType: 'blob',
    });
    return r.data;
  }

  /** Listado de compañías — solo ADMIN. Si el backend aún no lo expone, lo pedimos por SQL helper. */
  async listCompanies() {
    const r = await this.client.get('/companies').catch(() => null);
    return r?.data || { data: { companies: [] } };
  }

  /* ───────────── SUPER ADMIN ───────────── */
  async adminListUsers(params: { search?: string; companyId?: string; limit?: number } = {}) {
    const r = await this.client.get('/admin/users', { params });
    return r.data;
  }
  async adminCreateUser(data: { email: string; firstName: string; lastName: string; role: string; companyId?: string; workGroup?: string; extraModules?: string[] }) {
    const r = await this.client.post('/admin/users', data);
    return r.data;
  }
  async adminUpdateUser(id: string, data: any) {
    const r = await this.client.put(`/admin/users/${id}`, data);
    return r.data;
  }
  async adminResetPassword(id: string) {
    const r = await this.client.post(`/admin/users/${id}/reset-password`, {});
    return r.data;
  }
  /** Reseteo PROTEGIDO de un super admin: paso 1 (manda código al correo de seguridad). */
  async adminResetSuperSolicitar(id: string) {
    return (await this.client.post(`/admin/users/${id}/reset-super/solicitar`, {})).data;
  }
  /** Paso 2: confirma con el código de 12 dígitos y devuelve la contraseña temporal. */
  async adminResetSuperConfirmar(id: string, codigo: string) {
    return (await this.client.post(`/admin/users/${id}/reset-super/confirmar`, { codigo })).data;
  }
  async adminDisableUser(id: string) {
    const r = await this.client.post(`/admin/users/${id}/disable`, {});
    return r.data;
  }
  async adminEnableUser(id: string) {
    const r = await this.client.post(`/admin/users/${id}/enable`, {});
    return r.data;
  }
  /** Borrado DEFINITIVO (solo usuarios deshabilitados). Exige el correo exacto. */
  async adminDeleteUser(id: string, confirmEmail: string) {
    const r = await this.client.delete(`/admin/users/${id}`, { data: { confirmEmail } });
    return r.data;
  }
  async adminEnterCompany(companyId: string) {
    const r = await this.client.post<{ data: { token: string; user: any; company: any } }>(`/admin/companies/${companyId}/enter`, {});
    return r.data;
  }
  async adminImpersonate(id: string) {
    const r = await this.client.post(`/admin/users/${id}/impersonate`, {});
    return r.data;
  }

  /* ───────────── CFDI Import (XML wizard) ───────────── */
  async cfdiPreview(xmlBase64: string) {
    const r = await this.client.post('/cfdi-import/preview', { xmlBase64 });
    return r.data;
  }
  async cfdiCommit(payload: any) {
    const r = await this.client.post('/cfdi-import/commit', payload);
    return r.data;
  }
  async cfdiImportHistory() {
    const r = await this.client.get('/cfdi-import/history?limit=50');
    return r.data;
  }

  /* ───────────── Proveedores ───────────── */
  async updateSupplierCredit(id: string, data: {
    creditDays?: number;
    creditLine?: number;
    paymentConditions?: string;
    supplierRating?: number;
    deliveryDaysAvg?: number;
  }) {
    const r = await this.client.put<APIResponse<any>>(`/suppliers/${id}/credit`, data);
    return r.data;
  }

  /* ───────────── Tesorería (Fase 6 ALMACEN) ───────────── */
  async getTreasuryPayments(params?: {
    status?: string; supplierId?: string; from?: string; to?: string;
    /** true = sólo lo que aún no está en ninguna remesa. */
    sinRemesa?: boolean;
  }) {
    const r = await this.client.get<APIResponse<any>>('/treasury/payments', { params });
    return r.data;
  }

  /** Cruce de nuestros terceros contra el padrón del 69-B. */
  async get69B() {
    const r = await this.client.get<APIResponse<any>>('/auditoria/69b');
    return r.data;
  }
  /** Carga el archivo que publica el SAT. Sólo ADMIN. */
  async importar69B(archivo: File) {
    const fd = new FormData();
    fd.append('archivo', archivo);
    const r = await this.client.post<APIResponse<any>>('/auditoria/69b/importar', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return r.data;
  }

  /** Baja la lista del 69-B del portal del SAT y la carga. Sólo ADMIN. */
  async actualizar69BDesdeElSat() {
    const r = await this.client.post<APIResponse<any>>('/auditoria/69b/actualizar', {}, {
      /* Son 4.7 MB y catorce mil renglones: el tiempo de espera por omisión se
       * queda corto y la pantalla mostraría un error de red sobre una carga que
       * en realidad terminó bien. */
      timeout: 180_000,
    });
    return r.data;
  }

  /* ───────────── Nómina ───────────── */
  async getNominaCatalogos() {
    const r = await this.client.get<APIResponse<any>>('/nomina/catalogos');
    return r.data;
  }
  /* Conceptos de nómina → cuenta (config de la póliza de pasivo) */
  async getConceptosCuentaNomina() {
    const r = await this.client.get<APIResponse<any>>('/nomina/conceptos-cuenta');
    return r.data;
  }
  async setConceptoCuentaNomina(grupo: string, clave: string, cuenta: string | null) {
    const r = await this.client.put<APIResponse<any>>('/nomina/conceptos-cuenta', { grupo, clave, cuenta });
    return r.data;
  }
  /** Asigna las cuentas de los conceptos de nómina desde el respaldo importado (CPQ/CTLK),
   *  casando por agrupador y por nombre de la cuenta. Sólo rellena vacíos. */
  async autoAsignarConceptosDesdeRespaldo() {
    const r = await this.client.post<APIResponse<any>>('/nomina/conceptos-cuenta/auto-respaldo', {});
    return r.data;
  }
  /* ── Póliza de pasivo de nómina (finiquitos timbrados) ── */
  async getFiniquitosParaPoliza() {
    const r = await this.client.get<APIResponse<any>>('/nomina/poliza/finiquitos');
    return r.data;
  }
  async getPolizaNomina(reciboId: string) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/poliza/${reciboId}`);
    return r.data;
  }
  async generarPolizaNomina(reciboId: string) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/poliza/${reciboId}/generar`);
    return r.data;
  }
  /* ── Póliza de nómina ORDINARIA (agregada por periodo) ── */
  async getPeriodosOrdinariosPoliza() {
    const r = await this.client.get<APIResponse<any>>('/nomina/poliza-periodos');
    return r.data;
  }
  async getPolizaPeriodoNomina(periodoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/poliza-periodo/${periodoId}`);
    return r.data;
  }
  async generarPolizaPeriodoNomina(periodoId: string) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/poliza-periodo/${periodoId}/generar`);
    return r.data;
  }
  async getNominaParametros() {
    const r = await this.client.get<APIResponse<any>>('/nomina/parametros');
    return r.data;
  }
  async guardarNominaParametros(datos: any) {
    const r = await this.client.put<APIResponse<any>>('/nomina/parametros', datos);
    return r.data;
  }
  /* Registros patronales: uno o varios, cada uno con su clase y su prima. */
  async getRegistrosPatronales() {
    const r = await this.client.get<APIResponse<any[]>>('/nomina/registros-patronales');
    return r.data;
  }
  async crearRegistroPatronal(datos: any) {
    const r = await this.client.post<APIResponse<any[]>>('/nomina/registros-patronales', datos);
    return r.data;
  }
  async actualizarRegistroPatronal(id: string, datos: any) {
    const r = await this.client.put<APIResponse<any[]>>(`/nomina/registros-patronales/${id}`, datos);
    return r.data;
  }
  async hacerPrincipalRegistroPatronal(id: string) {
    const r = await this.client.post<APIResponse<any[]>>(`/nomina/registros-patronales/${id}/principal`);
    return r.data;
  }
  /* Impuesto sobre nómina: la tasa de cada estado, y lo que falta para usarla. */
  async getIsn() {
    const r = await this.client.get<APIResponse<IsnConfig>>('/nomina/isn');
    return r.data;
  }
  async guardarIsn(datos: { estado: string; tasa: string; desde: string; excluye: string[] }) {
    const r = await this.client.put<APIResponse<IsnConfig>>('/nomina/isn', datos);
    return r.data;
  }
  async quitarIsn(id: string) {
    const r = await this.client.delete<APIResponse<IsnConfig>>(`/nomina/isn/${id}`);
    return r.data;
  }
  async getNominaPuestos() {
    const r = await this.client.get<APIResponse<any>>('/nomina/puestos');
    return r.data;
  }
  async crearNominaPuesto(nombre: string, riesgo_puesto?: string) {
    const r = await this.client.post<APIResponse<any>>('/nomina/puestos', { nombre, riesgo_puesto });
    return r.data;
  }
  async getNominaDepartamentos() {
    const r = await this.client.get<APIResponse<any>>('/nomina/departamentos');
    return r.data;
  }
  async crearNominaDepartamento(nombre: string) {
    const r = await this.client.post<APIResponse<any>>('/nomina/departamentos', { nombre });
    return r.data;
  }

  /* ── Bitácora y entregas del expediente ── */
  async getBitacora(empleadoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/empleados/${empleadoId}/bitacora`);
    return r.data;
  }
  async crearNotaBitacora(datos: any) {
    const r = await this.client.post<APIResponse<any>>('/nomina/bitacora', datos);
    return r.data;
  }
  async cancelarNotaBitacora(id: string, motivo: string) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/bitacora/${id}/cancelar`, { motivo });
    return r.data;
  }
  async getEntregas(empleadoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/empleados/${empleadoId}/entregas`);
    return r.data;
  }
  async registrarEntrega(datos: any) {
    const r = await this.client.post<APIResponse<any>>('/nomina/entregas', datos);
    return r.data;
  }
  /** La foto (evidencia) de una entrega, data-URL para <img src>. */
  async getFotoEntrega(id: string) {
    const r = await this.client.get<APIResponse<{ foto: string | null }>>(`/nomina/entregas/${id}/foto`);
    return r.data;
  }
  async registrarDevolucion(id: string, datos: any) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/entregas/${id}/devolucion`, datos);
    return r.data;
  }

  /* ── Periodos y prenómina ── */
  async getPlantillaPorTipo() {
    const r = await this.client.get<APIResponse<any>>('/nomina/plantilla-por-tipo');
    return r.data;
  }
  async getPeriodosNomina(params: { anio?: number; tipo?: string } = {}) {
    const r = await this.client.get<APIResponse<any>>('/nomina/periodos', { params });
    return r.data;
  }
  async generarPeriodosNomina(tipo: string, anio: number, fechaArranque?: string) {
    const r = await this.client.post<APIResponse<any>>('/nomina/periodos/generar', {
      tipo, anio, fechaArranque,
    });
    return r.data;
  }
  async crearPeriodoEspecial(datos: any) {
    const r = await this.client.post<APIResponse<any>>('/nomina/periodos/especial', datos);
    return r.data;
  }
  /** Quiénes entran a un periodo especial. Lista vacía = toda la plantilla. */
  async getParticipantes(periodoId: string) {
    const r = await this.client.get<APIResponse<any>>(
      `/nomina/periodos/${periodoId}/participantes`);
    return r.data;
  }
  async fijarParticipantes(periodoId: string, empleadoIds: string[]) {
    const r = await this.client.put<APIResponse<any>>(
      `/nomina/periodos/${periodoId}/participantes`, { empleadoIds });
    return r.data;
  }

  /* ── PTU (reparto de utilidades sobre un periodo especial) ── */
  async getPtu(periodoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/periodos/${periodoId}/ptu`);
    return r.data;
  }
  async guardarPtu(periodoId: string, datos: { cantidadRepartir?: number; detalle?: any[] }) {
    const r = await this.client.put<APIResponse<any>>(`/nomina/periodos/${periodoId}/ptu`, datos);
    return r.data;
  }
  async descargarPtuExcel(periodoId: string, nombre: string) {
    const r = await this.client.get(`/nomina/periodos/${periodoId}/ptu/excel`,
      { responseType: 'blob', timeout: 120_000 });
    await this.downloadFile(r.data as Blob, nombre);
  }
  /** Genera los recibos del reparto de PTU y cierra el periodo (luego se timbran en CFDI). */
  async generarRecibosPtu(periodoId: string) {
    const r = await this.client.post<APIResponse<any>>(
      `/nomina/periodos/${periodoId}/ptu/recibos`, {}, { timeout: 120_000 });
    return r.data;
  }

  /** Baja la prenómina como Excel, con lo capturado en la rejilla. */
  async descargarPrenominaExcel(periodoId: string, captura: any[], nombre: string) {
    const r = await this.client.post(
      `/nomina/prenomina/${periodoId}/excel`, { captura },
      { responseType: 'blob', timeout: 120_000 }
    );
    await this.downloadFile(r.data as Blob, nombre);
  }

  /** El reloj checador arma la nómina: aplica faltas (y detecta retardos) del periodo. */
  async prenominaCargarChecador(periodoId: string) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/prenomina/${periodoId}/incidencias-checador`, {});
    return r.data;
  }
  /** Asistencia completa a todos: quita las faltas del checador, deja días completos. */
  async prenominaAsistenciaDefault(periodoId: string) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/prenomina/${periodoId}/asistencia-default`, {});
    return r.data;
  }

  /**
   * IMSS · IDSE — arma y descarga el TXT de movimientos afiliatorios.
   *
   * Pide la respuesta como blob (es un archivo), pero cuando el backend rechaza
   * el lote contesta JSON con la lista de lo que falta. Axios entrega ESE JSON
   * también como blob, así que hay que leerlo y sacar el mensaje: sin esto, un
   * "captura el NSS de fulano" llegaría a la pantalla como un error genérico.
   */
  async generarIdse(body: {
    tipo: 'ALTA' | 'BAJA' | 'MODIFICACION';
    movimientos: any[];
    guia?: string; tipoTrabajador?: string; tipoSalario?: string; jornada?: string;
  }) {
    try {
      const r = await this.client.post('/nomina/imss/idse', body, { responseType: 'blob' });
      const cd = String(r.headers['content-disposition'] || '');
      const m = /filename="?([^"]+)"?/.exec(cd);
      const nombre = m?.[1] || `IDSE_${body.tipo}_${new Date().toISOString().slice(0, 10)}.txt`;
      await this.downloadFile(r.data as Blob, nombre);
    } catch (e: any) {
      const data = e?.response?.data;
      if (data instanceof Blob) {
        const txt = await data.text();
        let msg = txt;
        try { const j = JSON.parse(txt); msg = j.message || j.error || txt; } catch { /* no era JSON */ }
        throw new Error(msg);
      }
      throw e;
    }
  }

  /** Constructor unificado: UN archivo con movimientos de tipos mezclados. */
  async generarIdseMixto(body: {
    movimientos: Array<{ empleadoId: string; tipo: string; fecha: string; sbc?: number;
      umf?: string; claveTrabajador?: string; curp?: string; causaBaja?: string }>;
    guia?: string; tipoTrabajador?: string; tipoSalario?: string; jornada?: string;
  }) {
    try {
      const r = await this.client.post('/nomina/imss/idse/mixto', body, { responseType: 'blob' });
      const cd = String(r.headers['content-disposition'] || '');
      const m = /filename="?([^"]+)"?/.exec(cd);
      await this.downloadFile(r.data as Blob, m?.[1] || `IDSE_movimientos_${new Date().toISOString().slice(0, 10)}.txt`);
    } catch (e: any) {
      const data = e?.response?.data;
      if (data instanceof Blob) {
        const txt = await data.text();
        let msg = txt;
        try { const j = JSON.parse(txt); msg = j.message || j.error || txt; } catch { /* no era JSON */ }
        throw new Error(msg);
      }
      throw e;
    }
  }

  /** Valida un TXT del IDSE contra las posiciones de la guía. */
  async validarIdse(contenido: string) {
    const r = await this.client.post<APIResponse<any>>('/nomina/imss/idse/validar', { contenido });
    return r.data;
  }

  /** Movimientos que la baja/reingreso encolaron para el IDSE. */
  async getIdsePendientes() {
    const r = await this.client.get<APIResponse<any>>('/nomina/imss/idse/pendientes');
    return r.data;
  }
  async descartarIdsePendiente(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/nomina/imss/idse/pendientes/${id}`);
    return r.data;
  }
  /** Genera UN archivo con los pendientes elegidos (tipos mezclados) y lo descarga. */
  async generarIdseDesdePendientes(ids: string[], cfg: any = {}) {
    try {
      const r = await this.client.post('/nomina/imss/idse/pendientes/generar', { ids, ...cfg }, { responseType: 'blob' });
      const cd = String(r.headers['content-disposition'] || '');
      const m = /filename="?([^"]+)"?/.exec(cd);
      await this.downloadFile(r.data as Blob, m?.[1] || `IDSE_movimientos_${new Date().toISOString().slice(0, 10)}.txt`);
    } catch (e: any) {
      const data = e?.response?.data;
      if (data instanceof Blob) {
        const txt = await data.text();
        let msg = txt;
        try { const j = JSON.parse(txt); msg = j.message || j.error || txt; } catch { /* no era JSON */ }
        throw new Error(msg);
      }
      throw e;
    }
  }
  async getIdseEnviados() {
    const r = await this.client.get<APIResponse<any>>('/nomina/imss/idse/enviados');
    return r.data;
  }
  async marcarIdseEnviados(ids: string[]) {
    const r = await this.client.post<APIResponse<any>>('/nomina/imss/idse/pendientes/enviados', { ids });
    return r.data;
  }
  async regresarIdsePendientes(ids: string[]) {
    const r = await this.client.post<APIResponse<any>>('/nomina/imss/idse/enviados/regresar', { ids });
    return r.data;
  }

  /** La bitácora de archivos IDSE generados, con la foto de sus movimientos. */
  async getIdseLotes() {
    const r = await this.client.get<APIResponse<any>>('/nomina/imss/idse/lotes');
    return r.data;
  }
  /** Sube el acuse (PDF que devuelve el portal del IDSE) a un lote. */
  async subirIdseAcuse(loteId: string, file: File) {
    const fd = new FormData();
    fd.append('acuse', file);
    const r = await this.client.post<APIResponse<any>>(
      `/nomina/imss/idse/lotes/${loteId}/acuse`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
    return r.data;
  }
  /** El acuse del IMSS: se guarda en «Descargas» y además se abre para verlo. */
  async verIdseAcuse(loteId: string) {
    const r = await this.client.get(`/nomina/imss/idse/lotes/${loteId}/acuse`, { responseType: 'blob' });
    const blob = r.data as Blob;
    await this.verYDescargar(
      new Blob([blob], { type: blob.type || 'application/pdf' }),
      `Acuse_IDSE_${loteId.slice(0, 8)}.pdf`,
    );
  }
  async borrarIdseLote(loteId: string) {
    const r = await this.client.delete<APIResponse<any>>(`/nomina/imss/idse/lotes/${loteId}`);
    return r.data;
  }

  /* ───────────── SUA: NEXO le genera los .txt que el SUA importa ─────────────
   *
   * Estas tres devuelven JSON —no el archivo pelado como el IDSE—: las altas son
   * DOS archivos y además traen avisos que hay que leer antes de importar. La
   * pantalla arma el .txt con el texto que viene aquí.
   */
  async getSuaCandidatos(desde: string, hasta: string) {
    const r = await this.client.get<APIResponse<any>>('/nomina/sua/candidatos', { params: { desde, hasta } });
    return r.data;
  }
  /**
   * El LOTE DE PRUEBA en ZIP: trabajadores inventados y todos los movimientos,
   * para estrenar la importación del SUA sin tocar a nadie real. Viene como
   * archivo y no como JSON porque son nueve .txt y un instructivo.
   */
  async descargarLotePruebaSua(p: { nrp: string; mes?: string; municipio?: string }) {
    const r = await this.client.get('/nomina/sua/lote-prueba', {
      params: { nrp: p.nrp, mes: p.mes || undefined, municipio: p.municipio || undefined },
      responseType: 'blob',
    });
    await this.downloadFile(r.data as Blob, this.nombreDeHeader(r, `sua-lote-prueba-${p.nrp}.zip`));
  }
  async generarSuaAltas(body: { altas: Array<{ empleadoId: string; fecha?: string; sbc?: number }>;
    afiliatorios?: boolean } & Record<string, any>) {
    const r = await this.client.post<APIResponse<any>>('/nomina/sua/altas', body);
    return r.data;
  }
  /** Las faltas que ya se capturaron en la prenómina (deducción 020, en días). */
  async getSuaFaltasSugeridas(desde: string, hasta: string) {
    const r = await this.client.get<APIResponse<any>>('/nomina/sua/faltas-sugeridas',
      { params: { desde, hasta } });
    return r.data;
  }

  async generarSuaMovimientos(
    body: { movimientos: Array<{ empleadoId: string; tipo: string; fecha: string;
      sbc?: number; dias?: number; folio?: string }> }
      & Record<string, any>,
  ) {
    const r = await this.client.post<APIResponse<any>>('/nomina/sua/movimientos', body);
    return r.data;
  }
  async generarSuaCreditos(
    body: { creditos: Array<{ empleadoId: string; tipo: string; fecha: string;
      numCredito?: string; tipoDescuento?: string; valorDescuento?: number }> } & Record<string, any>,
  ) {
    const r = await this.client.post<APIResponse<any>>('/nomina/sua/creditos', body);
    return r.data;
  }

  /** Todo lo pendiente del rango de un golpe, en el orden que el SUA necesita. */
  async generarSuaAutomatico(body: { desde: string; hasta: string; afiliatorios?: boolean }
    & Record<string, any>) {
    const r = await this.client.post<APIResponse<any>>('/nomina/sua/automatico', body);
    return r.data;
  }

  /** La bitácora: qué se le mandó al SUA y cómo le fue. */
  async getSuaLotes() {
    const r = await this.client.get<APIResponse<any>>('/nomina/sua/lotes');
    return r.data;
  }
  /** Cierra el lote con lo que dijo el SUA (y el ErrImp*.txt si rechazó). */
  async registrarSuaResultado(
    loteId: string, resultado: 'PENDIENTE' | 'IMPORTADO' | 'CON_ERRORES',
    erroresTxt?: string, notas?: string,
  ) {
    const r = await this.client.post<APIResponse<any>>(
      `/nomina/sua/lotes/${loteId}/resultado`, { resultado, erroresTxt, notas });
    return r.data;
  }
  async borrarSuaLote(loteId: string) {
    const r = await this.client.delete<APIResponse<any>>(`/nomina/sua/lotes/${loteId}`);
    return r.data;
  }
  /** El ErrImp*.txt que se guardó con el lote, como texto. */
  async getSuaLoteErrores(loteId: string): Promise<string> {
    const r = await this.client.get(`/nomina/sua/lotes/${loteId}/errores`, { responseType: 'text' });
    return String(r.data ?? '');
  }
  /** Guarda en «Descargas» un .txt que ya vino como texto desde el backend. */
  async guardarTxtSua(nombre: string, contenido: string) {
    return this.downloadFile(new Blob([contenido], { type: 'text/plain;charset=utf-8' }), nombre);
  }

  /** Cierra el periodo: congela los recibos y genera los XML. ESCRIBE. */
  async cerrarPeriodoNomina(periodoId: string, captura: any[]) {
    const r = await this.client.post<APIResponse<any>>(
      `/nomina/prenomina/${periodoId}/cerrar`, { captura }, { timeout: 180_000 }
    );
    return r.data;
  }

  /** El ejercicio fiscal con sus tablas: tarifa del Art. 96, subsidio, UMA, UMI. */
  async getEjercicioNomina(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/ejercicios/${anio}`);
    return r.data;
  }

  /** Tablas del ISR para consulta: las 12 acumuladas por mes, la anual y las de cada periodicidad. */
  async getTablasIsr(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/tablas-isr/${anio}`);
    return r.data;
  }

  /** Cuánto grava y cuánto exenta lo capturado. NO guarda. */
  async partirConceptos(body: {
    periodoId: string; empleadoId: string;
    lado: 'ingresos' | 'egresos';
    lineas: Array<{ clave: string; importe: number; gravadoManual?: number }>;
  }) {
    const r = await this.client.post<APIResponse<any>>('/nomina/conceptos/partir', body);
    return r.data;
  }

  /** Finiquito y liquidación de quien se va. NO escribe. */
  async getFiniquito(empleadoId: string, params: {
    fechaBaja: string; vacacionesYaDisfrutadas?: number; diasPendientesDePagar?: number;
    indemnizacionDias?: number;
  }) {
    const r = await this.client.get<APIResponse<any>>(
      `/nomina/empleados/${empleadoId}/finiquito`, { params }
    );
    return r.data;
  }

  /** Qué versión del backend está viva. Va fuera de /api: es del servidor. */
  async getSalud(): Promise<any> {
    const base = (this.client.defaults.baseURL || '').replace(/\/api\/v\d+\/?$/, '');
    const r = await this.client.get('/health', { baseURL: base || undefined });
    return r.data;
  }

  /* ── Reportes de nómina ── */

  /** Qué periodos CERRADOS hay, para no ofrecer rangos vacíos. */
  async getPeriodosParaReporte(anio: number) {
    const r = await this.client.get<APIResponse<any>>('/nomina/reportes/periodos', {
      params: { anio },
    });
    return r.data;
  }

  /** Uno de los cuatro: prenomina | cfdi | isr | imss. */
  async getReporteNomina(que: string, params: {
    anio: number; tipo: string; desde: number; hasta: number; empleadoId?: string;
    acumulado?: boolean;
  }) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/reportes/${que}`, { params });
    return r.data;
  }

  /** El mismo reporte, en hoja de cálculo. */
  async descargarReporteNominaExcel(que: string, params: {
    anio: number; tipo: string; desde: number; hasta: number; acumulado?: boolean;
  }) {
    const r = await this.client.get(`/nomina/reportes/${que}/excel`, {
      params, responseType: 'blob',
    });
    await this.downloadFile(
      r.data as Blob,
      `${que}-${params.tipo.toLowerCase()}-${params.desde}a${params.hasta}-${params.anio}.xlsx`
    );
  }

  /** El mismo reporte, en PDF (encabezado empresa · reporte · fecha). */
  async descargarReporteNominaPdf(que: string, params: {
    anio: number; tipo: string; desde: number; hasta: number; acumulado?: boolean;
  }) {
    const r = await this.client.get(`/nomina/reportes/${que}/pdf`, {
      params, responseType: 'blob',
    });
    await this.downloadFile(
      r.data as Blob,
      `${que}-${params.tipo.toLowerCase()}-${params.desde}a${params.hasta}-${params.anio}.pdf`
    );
  }

  /** Importa el paquete de un respaldo de NomiPaq (empleados, periodos, recibos). */
  async importarNominaRespaldo(fd: FormData) {
    const r = await this.client.post<APIResponse<any>>('/nomina/importar', fd,
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 600000 });
    return r.data;
  }

  /** Descarga la herramienta local de nómina (lee el .bak y deja un .zip para subir). */
  async descargarHerramientaNomina() {
    const r = await this.client.get('/nomina/herramienta', { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, 'Importar respaldo nomina NEXO.zip');
  }

  /** El recibo en PDF, para verlo en pantalla (blob URL). */
  async getReciboPdfBlob(id: string): Promise<string> {
    const r = await this.client.get(`/nomina/recibos/${id}/pdf`, { responseType: 'blob' });
    return URL.createObjectURL(r.data as Blob);
  }

  /** El recibo en PDF, para guardarlo. */
  async descargarReciboPdf(id: string, nombre: string) {
    const r = await this.client.get(`/nomina/recibos/${id}/pdf`, {
      params: { descargar: 'true' }, responseType: 'blob',
    });
    await this.downloadFile(r.data as Blob, nombre);
  }

  /** El mismo concepto a varios trabajadores. ESCRIBE el borrador. */
  async aplicarConceptoAVarios(periodoId: string, body: {
    lado: 'ingresos' | 'egresos'; clave: string;
    /* Las faltas van en `dias`; lo demás en `importe`. El servidor convierte
     * los días a pesos con el salario de cada trabajador. */
    importe?: number; dias?: number;
    empleadoIds: string[]; gravadoManual?: number;
  }) {
    const r = await this.client.post<APIResponse<any>>(
      `/nomina/prenomina/${periodoId}/aplicar-a-varios`, body
    );
    return r.data;
  }

  /** Timbra recibos de nómina ante el PAC. NO se deshace sin cancelar. */
  async timbrarRecibosNomina(ids: string[]) {
    const r = await this.client.post<APIResponse<any>>(
      '/nomina/recibos/timbrar', { ids }, { timeout: 180_000 }
    );
    return r.data;
  }

  /** Deja el finiquito listo en un periodo especial de UNA persona. ESCRIBE. */
  async finiquitoANominaEspecial(empleadoId: string, body: {
    fechaBaja: string; tipo: 'FINIQUITO' | 'LIQUIDACION';
    desde?: string; vacacionesYaDisfrutadas?: number; indemnizacionDias?: number;
    motivo?: string; fechaPago?: string;
  }) {
    const r = await this.client.post<APIResponse<any>>(
      `/nomina/empleados/${empleadoId}/finiquito/a-nomina-especial`, body
    );
    return r.data;
  }

  /**
   * Colonias, municipio y estado de un código postal (catálogo SAT).
   *
   * OJO: este endpoint responde el objeto DIRECTO —{ colonias, estado, … }—
   * y no el envoltorio { success, data } que usa el resto de la API. Es de los
   * de Carta Porte, que nacieron antes de esa convención. Leerlo como si lo
   * llevara devolvía undefined y el combo de colonias salía vacío SIEMPRE,
   * aunque el catálogo estuviera bien: se ve idéntico a "no hay datos".
   *
   * El tipo lo dice para que no se vuelva a leer con `.data`.
   */
  async resolverCodigoPostal(cp: string): Promise<{
    codigoPostal: string;
    colonias: Array<{ clave: string; descripcion: string }>;
    estado: string | null;
    estadoDescripcion: string | null;
    municipios: Array<{ clave: string; descripcion: string }>;
    localidades: Array<{ clave: string; descripcion: string }>;
  }> {
    const r = await this.client.get(`/carta-porte/cp/${cp}`);
    return r.data as any;
  }

  /* ── CFDI de nómina ── */
  async getRecibosNomina(params: { estatus?: string; periodoId?: string } = {}) {
    const r = await this.client.get<APIResponse<any>>('/nomina/recibos', { params });
    return r.data;
  }
  /* ── Revisión anual de nómina ── */
  /** Años con recibos de nómina EMITIDOS en la bóveda (para el selector). */
  async getRevisionNominaAnios() {
    const r = await this.client.get<APIResponse<number[]>>('/nomina/revision/anios');
    return r.data;
  }
  /** Base del año: acumulados por trabajador, mes y semana + los recibos. */
  async getRevisionNominaAnual(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/revision/${anio}`);
    return r.data;
  }
  /** Revisión de cálculos — ISR mensual recalculado (Art. 96) vs. lo timbrado. */
  async getRevisionNominaIsr(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/revision/${anio}/isr`);
    return r.data;
  }
  /** Revisión de cálculos — IMSS (cuota obrera) recalculado + consistencia de Infonavit. */
  async getRevisionNominaImss(anio: number) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/revision/${anio}/imss`);
    return r.data;
  }
  /** Descarga la Revisión del año en Excel (base + ISR + IMSS/Infonavit, varias hojas). */
  async descargarRevisionNominaExcel(anio: number) {
    const r = await this.client.get(`/nomina/revision/${anio}/excel`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Revision_nomina_${anio}.xlsx`);
  }
  /** Descarga el PDF formal de diferencias (original vs recalculado). */
  async descargarRevisionNominaPdf(anio: number) {
    const r = await this.client.get(`/nomina/revision/${anio}/pdf`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Revision_nomina_diferencias_${anio}.pdf`);
  }

  /** CFDI de nómina recuperados del respaldo (histórico timbrado en la bóveda). */
  /** Timbres de nómina recuperados. Los filtros se mandan al SERVIDOR: un
   *  patrón con años de histórico tiene miles, y traerlos todos para filtrar
   *  en el navegador es lo que hace lenta la pantalla. */
  async getCfdiNominaRecuperados(f: {
    anio?: number; desde?: string; hasta?: string; nombre?: string; uuid?: string;
  } = {}) {
    const params: any = {};
    if (f.anio) params.anio = f.anio;
    if (f.desde) params.desde = f.desde;
    if (f.hasta) params.hasta = f.hasta;
    if (f.nombre) params.nombre = f.nombre;
    if (f.uuid) params.uuid = f.uuid;
    const r = await this.client.get<APIResponse<any[]>>('/nomina/cfdi-recuperados', { params });
    return r.data;
  }

  /** El recibo en PDF (formato detallado) de un timbre recuperado. Devuelve el
   *  blob para enseñarlo en el visor; el nombre del archivo es el UUID. */
  async pdfNominaRecuperado(uuid: string): Promise<Blob> {
    const r = await this.client.get(`/nomina/cfdi-recuperados/${uuid}/pdf`, { responseType: 'blob' });
    return r.data as Blob;
  }

  async descargarPdfNominaRecuperado(uuid: string) {
    const blob = await this.pdfNominaRecuperado(uuid);
    await this.downloadFile(blob, `${uuid.toUpperCase()}.pdf`);
  }

  /** Manda el recibo al trabajador: PDF + XML, los dos nombrados con el UUID. */
  async enviarNominaRecuperado(uuid: string, correo?: string) {
    const r = await this.client.post<APIResponse<{ enviadoA: string; adjuntos: number }>>(
      `/nomina/cfdi-recuperados/${uuid}/enviar`, correo ? { correo } : {});
    return r.data;
  }

  /** Manda varios recuperados de una vez. Devuelve el detalle de cada uno. */
  async enviarVariosNominaRecuperados(uuids: string[]) {
    const r = await this.client.post<APIResponse<{
      enviados: number; fallidos: number; omitidos: number;
      detalle: Array<{ id: string; nombre: string; num_empleado: string; correo: string; estado: string; mensaje?: string }>;
    }>>('/nomina/cfdi-recuperados/enviar-varios', { uuids });
    return r.data;
  }

  /** Consumo de timbres de MI empresa (incluidos, usados, excedente y cobro). */
  async getMisTimbres(periodo?: string) {
    const r = await this.client.get<APIResponse<any>>('/nomina/mis-timbres',
      { params: periodo ? { periodo } : {} });
    return r.data;
  }
  /** Años con CFDI de nómina recuperados (para el filtro por ejercicio). */
  async getAniosNominaRecuperados() {
    const r = await this.client.get<APIResponse<number[]>>('/nomina/cfdi-recuperados/anios');
    return r.data;
  }
  /** El XML del timbre. Si no se da nombre, se usa el UUID: así el XML y el PDF
   *  quedan con el MISMO nombre y el par no se separa en el escritorio. */
  async descargarXmlNominaRecuperado(uuid: string, nombre?: string) {
    const r = await this.client.get(`/nomina/cfdi-recuperados/${uuid}/xml`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, nombre || `${uuid.toUpperCase()}.xml`);
  }
  async activarTrabajadorRecuperado(uuid: string) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/cfdi-recuperados/${uuid}/activar`, {});
    return r.data;
  }
  /** Completa los datos VACÍOS del trabajador desde el XML del recibo (migración). */
  async completarTrabajadorRecuperado(uuid: string) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/cfdi-recuperados/${uuid}/completar`, {});
    return r.data;
  }
  async getXmlRecibo(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/recibos/${id}/xml`);
    return r.data;
  }
  async descargarXmlRecibo(id: string, nombre: string) {
    const r = await this.client.get(`/nomina/recibos/${id}/xml`, {
      params: { descargar: 'true' }, responseType: 'blob',
    });
    await this.downloadFile(r.data as Blob, nombre);
  }
  async marcarEnvioPorCorreo(ids: string[], enviar: boolean) {
    const r = await this.client.put<APIResponse<any>>('/nomina/recibos/envio-por-correo', { ids, enviar });
    return r.data;
  }

  /** Los recibos TIMBRADOS del periodo con su correo y si ya se mandaron. */
  async getRecibosEnvio(periodoId?: string) {
    const r = await this.client.get<APIResponse<any[]>>('/nomina/recibos/envio', { params: { periodoId } });
    return r.data;
  }

  /** Captura o corrige el correo del trabajador (recibo + expediente). */
  async setCorreoRecibo(id: string, correo: string) {
    const r = await this.client.put<APIResponse<any>>(`/nomina/recibos/${id}/correo`, { correo });
    return r.data;
  }

  /** Manda los recibos: los indicados, o todos los MARCADOS del periodo. */
  async enviarRecibosCorreo(body: { ids?: string[]; periodoId?: string; reenviar?: boolean; textoAdicional?: string }) {
    const r = await this.client.post<APIResponse<any>>('/nomina/recibos/enviar', body);
    return r.data;
  }

  /** Recalcula con lo capturado en la rejilla. NO guarda: sigue siendo cálculo. */
  /** Abre el documento legal de la baja (finiquito | renuncia | liquidacion) en PDF. */
  async verDocumentoBaja(reciboId: string, variante: string) {
    // Mismo arreglo que verOpinionPdf: el token sale del interceptor (sessionStorage),
    // no de localStorage (que salía null → 401).
    const r = await this.client.get(`/nomina/baja/${reciboId}/documento`, { params: { variante }, responseType: 'blob' });
    /* Es el documento que se imprime y se FIRMA: tiene que quedar guardado. */
    await this.verYDescargar(
      new Blob([r.data as Blob], { type: 'application/pdf' }),
      `${String(variante || 'finiquito').toUpperCase()}_${reciboId.slice(0, 8)}.pdf`,
    );
  }
  async recalcularPrenomina(periodoId: string, captura: any[]) {
    const r = await this.client.post<APIResponse<any>>(
      `/nomina/prenomina/${periodoId}`, { captura }, { timeout: 120_000 }
    );
    return r.data;
  }
  async getPrenomina(periodoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/prenomina/${periodoId}`, {
      /* Cincuenta trabajadores se calculan al vuelo cada vez: el tiempo de
       * espera por omisión se queda corto en una plantilla grande. */
      timeout: 120_000,
    });
    return r.data;
  }

  /* ── Préstamos de la empresa y créditos FONACOT ── */
  async getCreditosNomina(params: { empleadoId?: string; origen?: string; incluirCerrados?: boolean } = {}) {
    const r = await this.client.get<APIResponse<any>>('/nomina/creditos', {
      params: {
        empleadoId: params.empleadoId || undefined,
        origen: params.origen || undefined,
        incluirCerrados: params.incluirCerrados || undefined,
      },
    });
    return r.data;
  }
  async getCreditoNomina(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/creditos/${id}`);
    return r.data;
  }
  async crearCreditoNomina(datos: any) {
    const r = await this.client.post<APIResponse<any>>('/nomina/creditos', datos);
    return r.data;
  }
  async abonarCreditoNomina(id: string, datos: any = {}) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/creditos/${id}/abonar`, datos);
    return r.data;
  }
  async cambiarEstatusCreditoNomina(id: string, estatus: string, motivo?: string) {
    const r = await this.client.put<APIResponse<any>>(`/nomina/creditos/${id}/estatus`, { estatus, motivo });
    return r.data;
  }
  async getEmpleados(params: { buscar?: string; incluirBajas?: boolean } = {}) {
    const r = await this.client.get<APIResponse<any>>('/nomina/empleados', {
      params: { buscar: params.buscar || undefined, incluirBajas: params.incluirBajas || undefined },
    });
    return r.data;
  }
  /** Descarga la plantilla Excel para dar de alta trabajadores. */
  async descargarPlantillaEmpleados() {
    const r = await this.client.get('/nomina/empleados/plantilla-excel', { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, 'Plantilla_alta_trabajadores.xlsx');
  }
  /** Da de alta trabajadores desde la plantilla Excel llena. */
  async importarEmpleadosExcel(fd: FormData) {
    const r = await this.client.post<APIResponse<any>>('/nomina/empleados/importar-excel', fd,
      { headers: { 'Content-Type': 'multipart/form-data' } });
    return r.data;
  }
  async getEmpleadosResumen() {
    const r = await this.client.get<APIResponse<any>>('/nomina/empleados/resumen');
    return r.data;
  }
  async getSiguienteNumEmpleado() {
    const r = await this.client.get<APIResponse<any>>('/nomina/empleados/siguiente-numero');
    return r.data;
  }
  async getEmpleado(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/empleados/${id}`);
    return r.data;
  }
  async crearEmpleado(datos: any) {
    const r = await this.client.post<APIResponse<any>>('/nomina/empleados', datos);
    return r.data;
  }
  async actualizarEmpleado(id: string, datos: any) {
    const r = await this.client.put<APIResponse<any>>(`/nomina/empleados/${id}`, datos);
    return r.data;
  }
  async getModificacionesSalario(empleadoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/empleados/${empleadoId}/modificaciones-salario`);
    return r.data;
  }
  async agregarModificacionSalario(empleadoId: string, body: {
    fecha: string; salarioDiario: number; sdi?: number | null; motivo?: string;
  }) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/empleados/${empleadoId}/modificaciones-salario`, body);
    return r.data;
  }
  async getVacaciones(empleadoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/empleados/${empleadoId}/vacaciones`);
    return r.data;
  }
  async agregarVacacion(empleadoId: string, body: {
    fechaInicio: string; fechaFin: string; dias: number; tipo: string; motivo?: string;
  }) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/empleados/${empleadoId}/vacaciones`, body);
    return r.data;
  }
  async eliminarVacacion(empleadoId: string, vacId: string) {
    const r = await this.client.delete<APIResponse<any>>(`/nomina/empleados/${empleadoId}/vacaciones/${vacId}`);
    return r.data;
  }
  async darDeBajaEmpleado(id: string, fecha_baja: string, motivo?: string) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/empleados/${id}/baja`, { fecha_baja, motivo });
    return r.data;
  }
  async reingresarEmpleado(id: string, fecha_reingreso: string) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/empleados/${id}/reingreso`, { fecha_reingreso });
    return r.data;
  }
  /** Varios recibos de golpe. SÓLO LEE: devuelve lo rescatado de cada quien. */
  async revisarEmpleadosDeNomina(archivos: Array<{ nombre: string; xml: string }>) {
    const r = await this.client.post<APIResponse<any>>(
      '/xml-super-import/nomina/revisar-empleados', { archivos },
      /* Doscientos XML se leen y se cruzan contra la base uno por uno: el tiempo
       * de espera por omisión se queda corto y la pantalla mostraría un error de
       * red sobre una lectura que en realidad iba bien. */
      { timeout: 240_000 }
    );
    return r.data;
  }

  /** Da de alta los expedientes ya confirmados en pantalla. */
  async altaDeEmpleadosEnBloque(expedientes: Array<{ archivo?: string; datos: any }>) {
    const r = await this.client.post<APIResponse<any>>(
      '/xml-super-import/nomina/alta-en-bloque', { expedientes }, { timeout: 240_000 }
    );
    return r.data;
  }

  /**
   * Lector de XML → expediente. Lee y propone; NO da de alta a nadie: el alta
   * va por crearEmpleado(), con lo que la persona confirmó en pantalla.
   */
  async proponerEmpleadoDesdeXml(xml: string) {
    const r = await this.client.post<APIResponse<any>>('/xml-super-import/nomina/proponer-empleado', { xml });
    return r.data;
  }

  /* ───────────── Descarga masiva del SAT ───────────── */
  async getSatCredencial() {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/credencial');
    return r.data;
  }
  /** La e.firma viaja una sola vez; el servidor la cifra y no la devuelve nunca. */
  async subirSatCredencial(cer: File, key: File, password: string) {
    const fd = new FormData();
    fd.append('cer', cer);
    fd.append('key', key);
    fd.append('password', password);
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/credencial', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return r.data;
  }
  async borrarSatCredencial() {
    const r = await this.client.delete<APIResponse<any>>('/sat-descarga/credencial');
    return r.data;
  }
  async getSatTrabajoDetalle(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/sat-descarga/trabajos/${id}`);
    return r.data;
  }
  async getSatTrabajos() {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/trabajos');
    return r.data;
  }
  async crearSatTrabajo(data: {
    desde: string; hasta: string;
    /** 'ambos' crea dos trabajos: el SAT pide emitidos y recibidos por separado. */
    direccion: 'recibidos' | 'emitidos' | 'ambos';
    tipo?: 'CFDI' | 'Metadata'; filtros?: any;
  }) {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/trabajos', data);
    return r.data;
  }
  async avanzarSatDescarga(trabajoId?: string) {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/avanzar', { trabajoId });
    return r.data;
  }
  async getSatComprobantes(params: {
    anio?: number; mes?: number; direccion?: string; rfc?: string; buscar?: string;
    fuente?: 'xml' | 'metadato'; cancelados?: boolean;
  } = {}) {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/comprobantes', { params });
    return r.data;
  }
  async getSatResumen(anio?: number, mes?: number) {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/comprobantes/resumen', {
      params: { anio, mes },
    });
    return r.data;
  }
  /* La vista de los submenús: emitidos/recibidos con contraparte, pagado y CC. */
  async getSatComprobantesVista(params: {
    direccion: 'emitidos' | 'recibidos'; anio?: number; mes?: number; buscar?: string;
  }) {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/comprobantes/vista', { params });
    return r.data;
  }
  /** El XML de un comprobante de la bóveda, tal como lo entregó el SAT.
   *  El nombre del archivo lo pone el servidor (folio + UUID, que no se repite);
   *  el alterno sólo entra si el header no viniera. */
  async descargarXmlComprobanteSat(id: string, nombreAlterno = 'comprobante.xml') {
    const r = await this.client.get(`/sat-descarga/comprobantes/${id}/xml`, { responseType: 'blob' });
    return this.downloadFile(r.data as Blob, this.nombreDeHeader(r, nombreAlterno));
  }
  /* La representación impresa (PDF) del comprobante, armada a partir de su XML. */
  async descargarPdfComprobanteSat(id: string, nombreAlterno = 'comprobante.pdf') {
    const r = await this.client.get(`/sat-descarga/comprobantes/${id}/pdf`, { responseType: 'blob' });
    return this.downloadFile(r.data as Blob, this.nombreDeHeader(r, nombreAlterno));
  }
  /* Detalle de un comprobante: XML+pagos (emitidos) o ficha de metadatos (recibidos). */
  async getSatComprobante(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/sat-descarga/comprobantes/${id}`);
    return r.data;
  }
  /* Asigna (o limpia con null) la cuenta contable —columna CC— de un comprobante. */
  async setSatCuentaContable(id: string, cuenta: string | null) {
    const r = await this.client.put<APIResponse<any>>(`/sat-descarga/comprobantes/${id}/cuenta`, { cuenta });
    return r.data;
  }
  /** Segunda cuenta (gasto/compra/activo) de la pestaña Compras, sin tocar la del proveedor. */
  /** Que cuenta de gasto uso esta empresa antes con cada proveedor. No escribe. */
  async sugerenciasCuentaGasto() {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/comprobantes/sugerencias-cuenta-gasto');
    return r.data;
  }

  /** Pone la sugerencia en los que NO tienen cuenta de gasto. No pisa las puestas a mano. */
  async aplicarCuentaGasto(ids: string[]) {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/comprobantes/aplicar-cuenta-gasto', { ids });
    return r.data;
  }

  async setSatCuentaContable2(id: string, cuenta2: string | null) {
    const r = await this.client.put<APIResponse<any>>(`/sat-descarga/comprobantes/${id}/cuenta2`, { cuenta2 });
    return r.data;
  }
  /* ── Nómina RECIBIDA (pestaña Pólizas → Nómina → Recibida) ── */
  async getNominaRecibidaContabilizable(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/pf/nomina-contabilizable', { params: { anio, mes } });
    return r.data;
  }
  async contabilizarNominaRecibida(uuid: string) {
    const r = await this.client.post<APIResponse<any>>(`/sat-descarga/pf/nomina/${uuid}/contabilizar`, {});
    return r.data;
  }
  async contabilizarNominaRecibidaMes(anio: number, mes: number) {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/pf/nomina-contabilizar', { anio, mes });
    return r.data;
  }
  /* ── Nómina EMITIDA desde la bóveda de XML (timbrada fuera del módulo de Nómina) ── */
  async getNominaEmitidaBoveda(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>('/sat-descarga/nomina-emitida/corridas', { params: { anio, mes } });
    return r.data;
  }
  async contabilizarNominaEmitidaBoveda(anio: number, mes: number, clave?: string, forzar?: boolean) {
    const r = await this.client.post<APIResponse<any>>('/sat-descarga/nomina-emitida/contabilizar', { anio, mes, clave, forzar });
    return r.data;
  }

  /* ───────────── Mensajería interna ───────────── */
  async getMensajes(buzon: 'recibidos' | 'enviados' = 'recibidos') {
    const r = await this.client.get<APIResponse<any>>('/mensajes', { params: { buzon } });
    return r.data;
  }
  async getMensajesNoLeidos() {
    const r = await this.client.get<APIResponse<any>>('/mensajes/no-leidos');
    return r.data;
  }
  async getDestinatarios() {
    const r = await this.client.get<APIResponse<any>>('/mensajes/destinatarios');
    return r.data;
  }
  async enviarMensaje(data: { paraUserId: string; asunto?: string; cuerpo: string; respondeA?: string }) {
    const r = await this.client.post<APIResponse<any>>('/mensajes', data);
    return r.data;
  }
  async marcarMensajeLeido(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/mensajes/${id}/leido`);
    return r.data;
  }
  async marcarTodosLosMensajes() {
    const r = await this.client.post<APIResponse<any>>('/mensajes/leer-todo');
    return r.data;
  }

  /* ───────────── Presencia: quién más tiene abierta la pantalla ───────────── */
  async presenciaEntrar(recurso: string, recursoId: string) {
    const r = await this.client.post<APIResponse<any>>('/presencia/entrar', { recurso, recursoId });
    return r.data;
  }
  async presenciaSalir(recurso: string, recursoId: string) {
    const r = await this.client.post<APIResponse<any>>('/presencia/salir', { recurso, recursoId });
    return r.data;
  }

  /* ───────────── Auditoría: qué dice el SAT de nuestros CFDI ───────────── */
  async getAuditoria(params?: { soloDiscrepancias?: boolean; estado?: string; docType?: string }) {
    const r = await this.client.get<APIResponse<any>>('/auditoria', { params });
    return r.data;
  }
  async getAuditoriaResumen() {
    const r = await this.client.get<APIResponse<any>>('/auditoria/resumen');
    return r.data;
  }
  /** `todos = true` vuelve a preguntar por el universo completo, sin esperar las 72 h. */
  async correrAuditoria(todos = false) {
    const r = await this.client.post<APIResponse<any>>('/auditoria/revisar', { todos });
    return r.data;
  }
  async revisarComprobanteSat(docType: string, docId: string) {
    const r = await this.client.post<APIResponse<any>>(`/auditoria/revisar/${docType}/${docId}`);
    return r.data;
  }

  /* ───────────── Remesas de pago (la lista del viernes) ───────────── */
  async getPaymentRuns(params?: { from?: string; to?: string; status?: string }) {
    const r = await this.client.get<APIResponse<any>>('/treasury/payment-runs', { params });
    return r.data;
  }
  async getPaymentRun(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/treasury/payment-runs/${id}`);
    return r.data;
  }
  async createPaymentRun(data: { paymentDate: string; notes?: string; paymentIds: string[] }) {
    const r = await this.client.post<APIResponse<any>>('/treasury/payment-runs', data);
    return r.data;
  }
  async addPaymentsToRun(id: string, paymentIds: string[]) {
    const r = await this.client.post<APIResponse<any>>(
      `/treasury/payment-runs/${id}/payments`, { paymentIds });
    return r.data;
  }
  async removePaymentFromRun(id: string, paymentId: string) {
    const r = await this.client.delete<APIResponse<any>>(
      `/treasury/payment-runs/${id}/payments/${paymentId}`);
    return r.data;
  }
  async setPaymentRunStatus(id: string, status: 'AUTHORIZED' | 'PAID' | 'CANCELLED' | 'DRAFT') {
    const r = await this.client.put<APIResponse<any>>(
      `/treasury/payment-runs/${id}/status`, { status });
    return r.data;
  }
  async getTreasurySummary() {
    const r = await this.client.get<APIResponse<any>>('/treasury/summary');
    return r.data;
  }
  async createTreasuryPayment(data: { supplierId: string; amount: number; dueDate: string; notes?: string }) {
    const r = await this.client.post<APIResponse<any>>('/treasury/payments', data);
    return r.data;
  }
  async payTreasuryPayment(id: string, data?: { paidAt?: string; notes?: string }) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/payments/${id}/pay`, data || {});
    return r.data;
  }
  async rescheduleTreasuryPayment(id: string, dueDate: string) {
    const r = await this.client.put<APIResponse<any>>(`/treasury/payments/${id}/reschedule`, { dueDate });
    return r.data;
  }
  async cancelTreasuryPayment(id: string, motivo?: string) {
    const r = await this.client.post<APIResponse<any>>(`/treasury/payments/${id}/cancel`, { motivo });
    return r.data;
  }

  /* ───────────── Equipo / capacidades (Fase 8 ALMACEN §8) ───────────── */
  async getTeamCapabilities() {
    const r = await this.client.get<APIResponse<any>>('/team/capabilities');
    return r.data;
  }
  async getTeamUsers() {
    const r = await this.client.get<APIResponse<any>>('/team/users');
    return r.data;
  }
  async setUserCapabilities(userId: string, capabilities: string[]) {
    const r = await this.client.put<APIResponse<any>>(`/team/users/${userId}/capabilities`, { capabilities });
    return r.data;
  }
  async createTeamUser(data: { email: string; password: string; firstName: string; lastName?: string; role: string; workGroup: string; }) {
    const r = await this.client.post<APIResponse<any>>('/team/users', data);
    return r.data;
  }
  async updateTeamUser(userId: string, data: any) {
    const r = await this.client.patch<APIResponse<any>>(`/team/users/${userId}`, data);
    return r.data;
  }
  async deleteTeamUser(userId: string) {
    const r = await this.client.delete<APIResponse<any>>(`/team/users/${userId}`);
    return r.data;
  }

  /* ───────────── Inventario físico (Fase 6 ALMACEN §11) ───────────── */
  async getPhysicalCounts() {
    const r = await this.client.get<APIResponse<any>>('/physical-counts');
    return r.data;
  }
  async getPhysicalCount(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/physical-counts/${id}`);
    return r.data;
  }
  async openPhysicalCount(data: { warehouseId: string; category?: string; notes?: string }) {
    const r = await this.client.post<APIResponse<any>>('/physical-counts', data);
    return r.data;
  }
  async capturePhysicalCount(id: string, items: Array<{ itemId: string; countedQty: number }>) {
    const r = await this.client.put<APIResponse<any>>(`/physical-counts/${id}/capture`, { items });
    return r.data;
  }
  async closePhysicalCount(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/physical-counts/${id}/close`);
    return r.data;
  }
  async cancelPhysicalCount(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/physical-counts/${id}/cancel`);
    return r.data;
  }

  /* ───────────── Proveedores (read-only) ───────────── */
  async listSuppliers(params: { search?: string; limit?: number } = {}) {
    const r = await this.client.get('/suppliers', { params });
    return r.data;
  }
  async getSupplier(id: string) {
    const r = await this.client.get(`/suppliers/${id}`);
    return r.data;
  }
  async getSupplierBanks() {
    const r = await this.client.get('/suppliers/banks');
    return r.data;
  }
  async createSupplier(data: any) {
    const r = await this.client.post('/suppliers', data);
    return r.data;
  }
  async updateSupplier(id: string, data: any) {
    const r = await this.client.put(`/suppliers/${id}`, data);
    return r.data;
  }

  /* ── Empresas de un usuario (multi-empresa) ─────────────────────────────
   * Las tres devuelven la lista completa ya actualizada, para que la pantalla
   * no la reconstruya en memoria y muestre algo distinto de lo guardado. */
  async empresasDeUsuario(userId: string) {
    const r = await this.client.get<APIResponse<Array<{
      id: string; rfc: string; business_name: string;
      work_group: string | null; is_default: boolean;
    }>>>(`/admin/users/${userId}/companies`);
    return r.data;
  }

  async asociarEmpresaAUsuario(userId: string, companyId: string, workGroup?: string) {
    const r = await this.client.post<APIResponse<any>>(
      `/admin/users/${userId}/companies`, { companyId, workGroup });
    return r.data;
  }

  async desasociarEmpresaDeUsuario(userId: string, companyId: string) {
    const r = await this.client.delete<APIResponse<any>>(
      `/admin/users/${userId}/companies/${companyId}`);
    return r.data;
  }

  async adminListCompanies(params: { search?: string } = {}) {
    const r = await this.client.get('/admin/companies', { params });
    return r.data;
  }
  /** Empresas que pueden EMITIR el cobro del servicio (selector "empresa que factura"). */
  async adminListEmisores() {
    const r = await this.client.get('/admin/companies/emisores');
    return r.data;
  }

  /* ── Facturación por usuario (SUPER_ADMIN) ── */
  async getFacturacionConfig() {
    return (await this.client.get('/admin/facturacion/config')).data;
  }
  async setFacturacionConfig(d: { precioUsuario?: number; timbresIncluidos?: number; timbreExtra?: number; timbresPorUsuario?: number; timbreExtraPorUsuario?: number }) {
    return (await this.client.put('/admin/facturacion/config', d)).data;
  }
  async generarFacturacion(periodo?: string) {
    return (await this.client.post('/admin/facturacion/generar', { periodo })).data;
  }
  async getFacturacionLista(periodo?: string) {
    return (await this.client.get('/admin/facturacion/lista', { params: { periodo } })).data;
  }
  async getFacturacionConsolidado(periodo?: string) {
    return (await this.client.get('/admin/facturacion/consolidado', { params: { periodo } })).data;
  }
  /** Registra el COBRO del cargo: importe, fecha y forma de pago del Anexo 20.
   *  Sin datos, toma el total con IVA, la fecha de hoy y transferencia (03). */
  async pagarFacturacion(id: string, cobro?: { monto?: number; fecha?: string; forma?: string; nota?: string }) {
    return (await this.client.post(`/admin/facturacion/${id}/pagar`, cobro || {})).data;
  }

  /** Emite el COMPLEMENTO DE PAGO (CFDI tipo P) de ese cobro, desde la misma
   *  emisora que timbró la factura. */
  async emitirComplementoFacturacion(id: string, datos?: { monto?: number; fecha?: string; forma?: string; nota?: string }) {
    return (await this.client.post(`/admin/facturacion/${id}/complemento`, datos || {})).data;
  }

  /** El check de control «ya cobré»: se guarda por (empresa, periodo) y queda
   *  limpio solo al cambiar de mes. */
  async setListoParaFacturar(companyId: string, periodo: string, listo: boolean) {
    return (await this.client.post('/admin/facturacion/listo', { companyId, periodo, listo })).data;
  }
  async suspenderFacturacion(id: string) {
    return (await this.client.post(`/admin/facturacion/${id}/suspender`)).data;
  }
  async reactivarFacturacion(id: string) {
    return (await this.client.post(`/admin/facturacion/${id}/reactivar`)).data;
  }
  /** Emite el CFDI del cargo mensual desde la emisora elegida (GHC/SAJ). */
  async emitirFacturaMensual(id: string, emisoraId: string) {
    return (await this.client.post(`/admin/facturacion/${id}/emitir`, { emisoraId })).data;
  }

  /** Cobro del servicio IVA: monto (sin IVA) + emisora elegida → crea el cargo y timbra. */
  async cobrarIva(companyId: string, monto: number, emisoraId: string, concepto?: string) {
    return (await this.client.post('/admin/facturacion/iva-cobro', { companyId, monto, emisoraId, concepto })).data;
  }

  /** Fija el igualado mensual de servicios contables de una empresa (columna editable). */
  async setCostoContable(companyId: string, monto: number) {
    return (await this.client.post('/admin/facturacion/costo-contable', { companyId, monto })).data;
  }

  /** Fija la renta de software editable (override) de una empresa (columna editable). */
  async setRentaServicio(companyId: string, monto: number) {
    return (await this.client.post('/admin/facturacion/renta-servicio', { companyId, monto })).data;
  }

  /** Emite el CFDI de servicios (renta de software 81112218 + servicios contables 84111500)
   *  por EMPRESA + periodo, con los conceptos editados en la pantalla flotante. */
  async emitirFacturaServicios(
    companyId: string, periodo: string, emisoraId: string,
    conceptos: Array<{ clave: string; descripcion: string; cantidad: number; precio: number; preset?: string; unidad?: string }>,
    opts?: { usoCfdi?: string; formaPago?: string; metodoPago?: string },
  ) {
    return (await this.client.post('/admin/facturacion/servicios', { companyId, periodo, emisoraId, conceptos, ...opts })).data;
  }

  /* ── Emisor de facturas (SUPER_ADMIN): empresas emisoras, SMTP y depósito ── */
  async getEmisores() {
    return (await this.client.get('/admin/emisores')).data;
  }
  async setEmisor(companyId: string, d: { esEmisor: boolean; predeterminado: boolean }) {
    return (await this.client.post(`/admin/emisores/${companyId}`, d)).data;
  }
  async setEmisorSmtp(companyId: string, d: { mail_host: string; mail_port?: number; mail_secure?: boolean; mail_user: string; mail_pass?: string; mail_from?: string }) {
    return (await this.client.put(`/admin/emisores/${companyId}/smtp`, d)).data;
  }
  async testEmisorSmtp(companyId: string, to?: string) {
    return (await this.client.post(`/admin/emisores/${companyId}/smtp/test`, { to })).data;
  }
  async setEmisorDeposito(companyId: string, d: { deposito_banco?: string; deposito_titular?: string; deposito_clabe?: string; deposito_cuenta?: string; deposito_referencia?: string; deposito_notas?: string }) {
    return (await this.client.put(`/admin/emisores/${companyId}/deposito`, d)).data;
  }
  /** Párrafo de la casa + si el bloque de depósito sale en los correos. */
  async setEmisorMensaje(companyId: string, d: { mail_texto_adicional?: string; mail_incluir_deposito?: boolean }) {
    return (await this.client.put(`/admin/emisores/${companyId}/mensaje`, d)).data;
  }
  // ── SatGo (proveedor fiscal) ──
  async getSatgoConfig() {
    return (await this.client.get('/admin/satgo/config')).data;
  }
  async setSatgoConfig(d: { baseUrl?: string; ambiente?: string }) {
    return (await this.client.put('/admin/satgo/config', d)).data;
  }
  async bootstrapSatgo(portalToken: string) {
    return (await this.client.post('/admin/satgo/bootstrap', { portalToken })).data;
  }
  /** Pega DIRECTO la API Key permanente de SatGo (la misma que ya sirve en otra app). */
  async setSatgoApiKey(apiKey: string) {
    return (await this.client.post('/admin/satgo/apikey', { apiKey })).data;
  }
  /** Prueba la conexión con SatGo (Auth/token). Avisa si la API Key caducó. */
  async probarSatgo() {
    return (await this.client.get('/admin/satgo/probar')).data;
  }
  /** Tablero de conectores externos: SAT (SatGo), Banco de México e INEGI. */
  async getConectoresEstado() {
    return (await this.client.get('/admin/satgo/conectores')).data;
  }
  /** Panel de rendimiento del servicio en Render: memoria del proceso/contenedor
   *  y disco ocupado por la base de datos (SUPER_ADMIN). */
  async getRendimiento() {
    return (await this.client.get<APIResponse<any>>('/admin/rendimiento')).data;
  }
  async adminCreateCompany(data: { rfc: string; businessName: string; fiscalRegime: string;
                                   postalCode?: string; billingPlan?: string; capTimbres?: number;
                                   monthlyFee?: number; extraStampFee?: number;
                                   stampPackageCode?: string;
                                   street?: string; extNumber?: string; neighborhood?: string;
                                   city?: string; municipality?: string; state?: string;
                                   empresaCobroId?: string }) {
    const r = await this.client.post('/admin/companies', data);
    return r.data;
  }
  async adminUpdateCompany(id: string, data: any) {
    const r = await this.client.put(`/admin/companies/${id}`, data);
    return r.data;
  }
  /** Baja la CIF del SAT con la e.firma del cliente (vía SatGo) y la devuelve
   *  parseada (mismo shape que extractCSF) para autollenar el alta. */
  async adminCifPorEfirma(cer: File, key: File, password: string) {
    const fd = new FormData();
    fd.append('cer', cer);
    fd.append('key', key);
    fd.append('password', password);
    const r = await this.client.post<APIResponse<any>>('/admin/companies/cif-por-efirma', fd, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120_000,
    });
    return r.data;
  }
  /** Asigna una emisora de cobro (despacho) a varias empresas de un tirón (agrupar). */
  async asignarEmisoraEmpresas(companyIds: string[], emisoraId: string | null) {
    const r = await this.client.post<APIResponse<{ asignadas: number }>>('/admin/companies/asignar-emisora', { companyIds, emisoraId });
    return r.data;
  }

  /* ── Despachos contables (SUPER_ADMIN): alta/baja y PRECIOS por despacho ── */
  async listDespachos() {
    return (await this.client.get('/admin/despachos')).data;
  }
  async crearDespacho(d: { nombre: string; precioUsuario?: number | null; timbresIncluidos?: number | null;
                           timbreExtra?: number | null; timbresPorUsuario?: number | null;
                           timbreExtraPorUsuario?: number | null; emisoraPredeterminadaId?: string | null; notas?: string }) {
    return (await this.client.post('/admin/despachos', d)).data;
  }
  async actualizarDespacho(id: string, d: any) {
    return (await this.client.put(`/admin/despachos/${id}`, d)).data;
  }
  async eliminarDespacho(id: string) {
    return (await this.client.delete(`/admin/despachos/${id}`)).data;
  }
  /** Mete varias empresas al despacho de un tirón. */
  async asignarDespachoEmpresas(despachoId: string, companyIds: string[]) {
    return (await this.client.post(`/admin/despachos/${despachoId}/asignar`, { companyIds })).data;
  }

  /* ── Comercio Electrónico ── */
  async getEcommerceEstado() {
    return (await this.client.get('/ecommerce/estado')).data;
  }
  async listTiendas() {
    return (await this.client.get('/ecommerce/tiendas')).data;
  }
  async crearTienda(d: any) {
    return (await this.client.post('/ecommerce/tiendas', d)).data;
  }
  async actualizarTienda(id: string, d: any) {
    return (await this.client.put(`/ecommerce/tiendas/${id}`, d)).data;
  }
  async eliminarTienda(id: string) {
    return (await this.client.delete(`/ecommerce/tiendas/${id}`)).data;
  }
  // Productos embebidos (reusan el servicio del ERP bajo el gate ecommerce)
  async listProductosEc(search?: string) {
    return (await this.client.get('/ecommerce/productos', { params: { search } })).data;
  }
  async crearProductoEc(d: any) {
    return (await this.client.post('/ecommerce/productos', d)).data;
  }
  async actualizarProductoEc(id: string, d: any) {
    return (await this.client.put(`/ecommerce/productos/${id}`, d)).data;
  }
  async eliminarProductoEc(id: string) {
    return (await this.client.delete(`/ecommerce/productos/${id}`)).data;
  }
  // Inventario embebido (lectura)
  async getInventarioEc(search?: string) {
    return (await this.client.get('/ecommerce/inventario', { params: { search } })).data;
  }
  async getAlmacenesEc() {
    return (await this.client.get('/ecommerce/almacenes')).data;
  }
  async ajustarInventarioEc(body: { productId: string; warehouseId: string; direction: 'IN' | 'OUT'; quantity: number; unitCost?: number; reason?: string }) {
    return (await this.client.post('/ecommerce/inventario/ajuste', body)).data;
  }
  // Catálogo web
  async getCatalogoEc(params: { search?: string; publicados?: boolean } = {}) {
    return (await this.client.get('/ecommerce/catalogo', { params })).data;
  }
  async guardarCatalogoWeb(productId: string, d: any) {
    return (await this.client.put(`/ecommerce/catalogo/${productId}`, d)).data;
  }
  async publicarProductoEc(productId: string, publicado: boolean) {
    return (await this.client.post(`/ecommerce/catalogo/${productId}/publicar`, { publicado })).data;
  }
  // Categorías del catálogo (rebanada 7)
  async getCategoriasEc() {
    return (await this.client.get('/ecommerce/categorias')).data;
  }
  async crearCategoriaEc(d: { nombre: string; orden?: number }) {
    return (await this.client.post('/ecommerce/categorias', d)).data;
  }
  async actualizarCategoriaEc(id: string, d: { nombre?: string; orden?: number; activa?: boolean }) {
    return (await this.client.put(`/ecommerce/categorias/${id}`, d)).data;
  }
  async eliminarCategoriaEc(id: string) {
    return (await this.client.delete(`/ecommerce/categorias/${id}`)).data;
  }
  async asignarCategoriaProductoEc(productId: string, categoryId: string | null) {
    return (await this.client.post(`/ecommerce/catalogo/${productId}/categoria`, { categoryId })).data;
  }
  // Métodos de envío por tienda (rebanada 8)
  async getEnviosEc(storeId: string) {
    return (await this.client.get(`/ecommerce/tiendas/${storeId}/envios`)).data;
  }
  async crearEnvioEc(storeId: string, d: { nombre: string; tipo?: string; costo?: number; gratisDesde?: number | null; orden?: number }) {
    return (await this.client.post(`/ecommerce/tiendas/${storeId}/envios`, d)).data;
  }
  async actualizarEnvioEc(id: string, d: { nombre?: string; costo?: number; gratisDesde?: number | null; activo?: boolean; orden?: number }) {
    return (await this.client.put(`/ecommerce/envios/${id}`, d)).data;
  }
  async eliminarEnvioEc(id: string) {
    return (await this.client.delete(`/ecommerce/envios/${id}`)).data;
  }
  // Cupones / promociones (rebanada 9)
  async getCuponesEc() {
    return (await this.client.get('/ecommerce/cupones')).data;
  }
  async crearCuponEc(d: { codigo: string; tipo?: string; valor?: number; minCompra?: number | null; vence?: string | null; usosMax?: number | null }) {
    return (await this.client.post('/ecommerce/cupones', d)).data;
  }
  async actualizarCuponEc(id: string, d: any) {
    return (await this.client.put(`/ecommerce/cupones/${id}`, d)).data;
  }
  async eliminarCuponEc(id: string) {
    return (await this.client.delete(`/ecommerce/cupones/${id}`)).data;
  }
  // Clientes web / compradores (rebanada 10)
  async getCompradoresEc() {
    return (await this.client.get('/ecommerce/compradores')).data;
  }
  // Reportes de ventas web (rebanada 11)
  async getReporteVentasEc(params: { desde?: string; hasta?: string; storeId?: string } = {}) {
    return (await this.client.get('/ecommerce/reportes/ventas', { params })).data;
  }
  async descargarReporteVentasEc(formato: 'xlsx' | 'pdf', params: { desde?: string; hasta?: string; storeId?: string } = {}) {
    const r = await this.client.get(`/ecommerce/reportes/ventas.${formato}`, { params, responseType: 'blob' });
    const blob = new Blob([r.data as BlobPart], {
      type: formato === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    await this.downloadFile(blob, `Ventas_web.${formato}`);
  }
  // Pedidos de la tienda (rebanada 5)
  async getPedidosEc() {
    return (await this.client.get('/ecommerce/pedidos')).data;
  }
  /** Reintenta timbrar la factura que quedo en BORRADOR (CSD, ambiente, PAC). */
  async timbrarPedidoEc(id: string) {
    return (await this.client.post(`/ecommerce/pedidos/${id}/timbrar`)).data;
  }
  async pagarYFacturarPedidoEc(id: string) {
    return (await this.client.post(`/ecommerce/pedidos/${id}/pagar-y-facturar`)).data;
  }
  async actualizarEnvioPedidoEc(id: string, d: { estado?: string; paqueteria?: string; guia?: string }) {
    return (await this.client.put(`/ecommerce/pedidos/${id}/envio`, d)).data;
  }
  // Fotos de producto (rebanada 6)
  async subirImagenProductoEc(productId: string, file: File) {
    const fd = new FormData();
    fd.append('imagen', file);
    return (await this.client.post(`/ecommerce/catalogo/${productId}/imagen`, fd, { headers: { 'Content-Type': 'multipart/form-data' } })).data;
  }
  async listarImagenesProductoEc(productId: string) {
    return (await this.client.get(`/ecommerce/catalogo/${productId}/imagenes`)).data;
  }
  async eliminarImagenProductoEc(mediaId: string) {
    return (await this.client.delete(`/ecommerce/catalogo/imagen/${mediaId}`)).data;
  }
  /** URL pública de una imagen de producto (sirve también en el cockpit). */
  imagenProductoUrl(mediaId: string) {
    const base = import.meta.env.VITE_API_BASE
      ? `${String(import.meta.env.VITE_API_BASE).replace(/\/+$/, '')}/api/v1`
      : '/api/v1';
    return `${base}/storefront/img/${mediaId}`;
  }
  /** Activa el cumplimiento (SAT/CSF/IMSS) en automático para TODAS las empresas,
   *  para que el barrido de los lunes 5:30 las incluya. */
  async adminActivarCumplimientoTodas() {
    const r = await this.client.post<APIResponse<{ empresas: number; configs: number }>>('/admin/companies/cumplimiento/activar-todas');
    return r.data;
  }
  /**
   * Lee el .cer (y opcionalmente comprueba el .key) SIN guardar nada.
   * Devuelve No. de certificado, vigencia, RFC y razón social para autollenar
   * el formulario: teclear 20 dígitos a mano es la forma más cara de romper
   * un timbrado.
   */
  /* ── Permisos de un usuario desde el panel de plataforma ──
   * Grupo de trabajo (qué pantallas ve) + capacidades finas (qué puede hacer).
   * Es el equivalente de /team para el SUPER_ADMIN, que no tiene empresa y por
   * eso no puede usar aquellas rutas. */
  async adminGetUserPermissions(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/admin/users/${id}/permissions`);
    return r.data;
  }
  async adminSetUserPermissions(id: string, data: { workGroup?: string; capabilities?: string[]; extraModules?: string[]; deniedModules?: string[] }) {
    const r = await this.client.put<APIResponse<any>>(`/admin/users/${id}/permissions`, data);
    return r.data;
  }
  async adminInspectCSD(id: string, data: { cerBase64: string; keyBase64?: string; keyPassword?: string }) {
    const r = await this.client.post<APIResponse<{
      no_certificado: string; rfc: string | null; razon_social: string | null;
      valid_from: string; valid_to: string;
      rfc_matches: boolean; company_rfc: string;
      expired: boolean; not_yet_valid: boolean;
      key_matches: boolean | null; key_error: string | null;
    }>>(`/admin/companies/${id}/csd/inspect`, data);
    return r.data;
  }
  async adminUploadCSD(id: string, data: { noCertificado: string; cerBase64: string;
                                            keyBase64: string; keyPassword: string;
                                            validFrom?: string; validTo?: string }) {
    const r = await this.client.post(`/admin/companies/${id}/csd`, data);
    return r.data;
  }
  async adminDeleteCSD(id: string) {
    const r = await this.client.delete(`/admin/companies/${id}/csd`);
    return r.data;
  }
  /**
   * Preview server-side de lo que se borraría (no ejecuta). Requiere el RFC
   * exacto — el backend valida y devuelve un 400 si no coincide.
   */
  async adminFullDeleteCompanyDryRun(id: string, confirmRfc: string) {
    const r = await this.client.delete(`/admin/companies/${id}/full-delete`, {
      data: { confirmRfc, dryRun: true },
    });
    return r.data;
  }
  /**
   * Borrado TOTAL — requiere confirmRfc + confirmText="ELIMINAR" en el body.
   * Doble validación server-side. No hay rollback.
   */
  async adminFullDeleteCompany(id: string, body: { confirmRfc: string; confirmText: string }) {
    const r = await this.client.delete(`/admin/companies/${id}/full-delete`, { data: body });
    return r.data;
  }
  /**
   * Reinicia la contabilidad (catálogo + pólizas + saldos) CONSERVANDO los XML,
   * para re-importar un respaldo limpio. Requiere el RFC EXACTO. Irreversible.
   */
  async adminReiniciarContabilidad(id: string, confirmarRfc: string) {
    const r = await this.client.post<APIResponse<any>>(`/admin/companies/${id}/reiniciar-contabilidad`, { confirmarRfc });
    return r.data;
  }
  /** Crea «Resultado del ejercicio {año}» (agrupador 305.03 integral) en TODAS las empresas. */
  async adminCrearResultadoIntegral(anios?: number[]) {
    const r = await this.client.post<APIResponse<any>>(`/admin/companies/resultado-integral`, { anios });
    return r.data;
  }
  /** Re-verifica la contraseña del superadmin (para armar acciones peligrosas). */
  async adminVerificarPassword(password: string) {
    const r = await this.client.post<APIResponse<any>>(`/admin/companies/verificar-password`, { password });
    return r.data;
  }
  /** Reinicia la contabilidad (conserva XML) de varias empresas; re-exige la contraseña. */
  async adminReiniciarContabilidadMasivo(companyIds: string[], password: string) {
    const r = await this.client.post<APIResponse<any>>(`/admin/companies/reiniciar-contabilidad-masivo`, { companyIds, password });
    return r.data;
  }

  /* ────── Facturación y consumo (SUPER_ADMIN) ────── */

  async adminBillingCurrentMonth() {
    const r = await this.client.get('/admin/billing/current-month');
    return r.data;
  }
  async adminBillingHistory(year: number) {
    const r = await this.client.get('/admin/billing/history', { params: { year } });
    return r.data;
  }
  async adminBillingCompanyHistory(companyId: string) {
    const r = await this.client.get(`/admin/billing/company/${companyId}/history`);
    return r.data;
  }
  async adminBillingCloseMonth(period?: string) {
    const r = await this.client.post('/admin/billing/close-month', period ? { period } : {});
    return r.data;
  }
  async adminBillingMarkPaid(invoicingId: string) {
    const r = await this.client.patch(`/admin/billing/${invoicingId}/mark-paid`);
    return r.data;
  }
  async adminBillingIssueInvoice(invoicingId: string) {
    const r = await this.client.post(`/admin/billing/${invoicingId}/issue-invoice`);
    return r.data;
  }

  /* ────── Prepago FLEX (SUPER_ADMIN) ────── */

  /* Inventario de timbres de la PLATAFORMA (super admin). Distinto de
   * getMisTimbres(), que es lo que consume UNA empresa. */
  /* ────── Antiduplicados de pólizas ────── */

  /** ¿Esta operación ya está contabilizada? Se pregunta ANTES de guardar. */
  async antidupRevisar(cand: any) {
    const r = await this.client.post('/accounting/antiduplicados/revisar', cand);
    return r.data;
  }

  async antidupBitacora(f: { desde?: string; hasta?: string; soloBloqueados?: boolean } = {}) {
    const r = await this.client.get('/accounting/antiduplicados/bitacora', { params: f });
    return r.data;
  }

  async antidupHistoricos(anio?: number) {
    const r = await this.client.get('/accounting/antiduplicados/historicos', { params: anio ? { anio } : {} });
    return r.data;
  }

  async antidupRegistro(f: { uuid?: string; rfc?: string; desde?: string; hasta?: string } = {}) {
    const r = await this.client.get('/accounting/antiduplicados/registro', { params: f });
    return r.data;
  }

  async adminTimbres() {
    const r = await this.client.get('/admin/timbres');
    return r.data;
  }

  async adminTimbresPorEmpresa(mes?: string) {
    const r = await this.client.get('/admin/timbres/empresas', { params: mes ? { mes } : {} });
    return r.data;
  }

  /* Normalizador del catalogo (Etapa 2: solo lectura). */
  async normalizadorBarrido() {
    const r = await this.client.get('/admin/normalizador/barrido');
    return r.data;
  }

  async normalizadorDiagnostico(companyId: string) {
    const r = await this.client.get(`/admin/normalizador/${companyId}`);
    return r.data;
  }

  /* Las correcciones. Cada una va en pareja: simular dice que pasaria, la otra
   * lo hace. El `confirmar: true` lo pone SOLO el metodo que ejecuta. */
  async normalizadorSimularMascara(companyId: string) {
    const r = await this.client.post(`/admin/normalizador/${companyId}/simular-mascara`, {});
    return r.data;
  }

  /** Simula renumerar una familia de cuentas (los proveedores a 2-10-05-001, 002...). */
  async normalizadorSimularSerie(companyId: string, op: { prefijo: string; base: string; desde?: number; agrupador?: string }) {
    const r = await this.client.post(`/admin/normalizador/${companyId}/simular-serie`, op);
    return r.data;
  }

  /** Vigencias de e.firma y sello de todos los clientes, el que caduca antes primero. */
  async adminVigencias(soloActivas = true) {
    const r = await this.client.get('/admin/vigencias', { params: { soloActivas } });
    return r.data;
  }

  /**
   * Sube la hoja del catalogo con la columna del codigo nuevo y devuelve el
   * plan: que se renombra, que se fusiona y que no se puede leer.
   */
  async normalizadorSimularLista(
    companyId: string, archivo: File,
    op: { incluirConcentradoras?: boolean; permitirFusiones?: boolean } = {},
  ) {
    const fd = new FormData();
    fd.append('archivo', archivo);
    if (op.incluirConcentradoras) fd.append('incluirConcentradoras', 'true');
    if (op.permitirFusiones) fd.append('permitirFusiones', 'true');
    const r = await this.client.post(`/admin/normalizador/${companyId}/simular-lista`, fd,
      { headers: { 'Content-Type': 'multipart/form-data' } });
    return r.data;
  }

  /** Aplica la lista. Los pares vuelven del plan: el archivo no se sube dos veces. */
  async normalizadorRenumerarLista(
    companyId: string,
    pares: Array<{ de: string; a: string; fila?: number }>,
    huella: string,
    op: { incluirConcentradoras?: boolean; permitirFusiones?: boolean } = {},
  ) {
    const r = await this.client.post(`/admin/normalizador/${companyId}/renumerar-lista`,
      { pares, confirmar: true, huella, ...op });
    return r.data;
  }

  /** Aplica la serie. `huella`: la del plan que se reviso. */
  async normalizadorRenumerarSerie(companyId: string, op: { prefijo: string; base: string; desde?: number; agrupador?: string }, huella: string) {
    const r = await this.client.post(`/admin/normalizador/${companyId}/renumerar-serie`,
      { ...op, confirmar: true, huella });
    return r.data;
  }

  /** Relee los conceptos del estado de cuenta y llena los RFC que el banco escribio. */
  async detectarRfcEstado(estadoId: string) {
    const r = await this.client.post(`/treasury/bancos/estados/${estadoId}/detectar-rfc`, {});
    return r.data;
  }

  /** Captura (o borra) a mano el RFC de un movimiento bancario. */
  async setRfcMovimiento(movimientoId: string, rfc: string | null) {
    const r = await this.client.put(`/treasury/bancos/movimientos/${movimientoId}/rfc`, { rfc });
    return r.data;
  }

  /** `huella`: la del plan que se reviso. El servidor se niega si el catalogo cambio. */
  async normalizadorAdoptarMascara(companyId: string, huella: string) {
    const r = await this.client.post(`/admin/normalizador/${companyId}/adoptar-mascara`,
      { confirmar: true, huella });
    return r.data;
  }

  async normalizadorSimularCodigos(companyId: string) {
    const r = await this.client.post(`/admin/normalizador/${companyId}/simular-codigos`, {});
    return r.data;
  }

  /** `huella`: la del plan que se reviso. El servidor se niega si el catalogo cambio. */
  async normalizadorNormalizarCodigos(companyId: string, huella: string) {
    const r = await this.client.post(`/admin/normalizador/${companyId}/normalizar-codigos`,
      { confirmar: true, huella });
    return r.data;
  }

  async normalizadorSimularSeparador(companyId: string, de: string, a: string) {
    const r = await this.client.post(`/admin/normalizador/${companyId}/simular-separador`, { de, a });
    return r.data;
  }

  async normalizadorRenumerarSeparador(companyId: string, de: string, a: string) {
    const r = await this.client.post(`/admin/normalizador/${companyId}/renumerar-separador`,
      { de, a, confirmar: true });
    return r.data;
  }

  async adminPrepaidBalances() {
    const r = await this.client.get('/admin/prepaid/balances');
    return r.data;
  }
  async adminPrepaidPurchases(companyId: string) {
    const r = await this.client.get(`/admin/prepaid/${companyId}/purchases`);
    return r.data;
  }
  async adminPrepaidRecharge(companyId: string, body: {
    stampsBought: number;
    unitPriceMxn?: number;
    paymentMethod?: string;
    paymentReference?: string;
    notes?: string;
  }) {
    const r = await this.client.post(`/admin/prepaid/${companyId}/recharge`, body);
    return r.data;
  }
  async adminPrepaidSetThreshold(companyId: string, threshold: number) {
    const r = await this.client.patch(`/admin/prepaid/${companyId}/threshold`, { threshold });
    return r.data;
  }

  /* ────── Manifiesto PAC (firma con e.firma) ────── */

  async getManifestStatus() {
    const r = await this.client.get('/manifest');
    return r.data;
  }
  async getManifestText() {
    const r = await this.client.get('/manifest/text');
    return r.data;
  }
  async signManifest(body: { cerB64: string; keyB64: string; password: string }) {
    const r = await this.client.post('/manifest/sign', body);
    return r.data;
  }
  async manifestPdf() {
    const r = await this.client.get('/manifest/pdf', { responseType: 'blob' });
    return r.data as Blob;
  }
  async adminCompanyUsage(id: string) {
    const r = await this.client.get(`/admin/companies/${id}/usage`);
    return r.data;
  }
  async adminAuditLog(params: { userId?: string; action?: string; limit?: number } = {}) {
    const r = await this.client.get('/admin/audit', { params });
    return r.data;
  }

  /* ─── Tipos de cambio (Banxico) ─── */
  async getExchangeRate(moneda: string, fecha?: string) {
    const r = await this.client.get<{
      moneda: string; valor: number; fecha: string;
      fechaDeterminacion?: string; fuente: string; vigente: boolean;
    }>(`/exchange-rates/${moneda}`, { params: fecha ? { fecha } : {} });
    return r.data;
  }
  async getExchangeRates(fecha?: string) {
    const r = await this.client.get<{ items: any[] }>('/exchange-rates', {
      params: fecha ? { fecha } : {},
    });
    return r.data;
  }
  async getExchangeRateHistory(moneda: string, limit = 60) {
    const r = await this.client.get<{ items: any[] }>(`/exchange-rates/${moneda}/history`, {
      params: { limit },
    });
    return r.data;
  }
  async getExchangeRateLog(limit = 50) {
    const r = await this.client.get<{ items: any[] }>('/exchange-rates/log', { params: { limit } });
    return r.data;
  }
  /** Fuerza la consulta a Banxico. Sin `moneda` actualiza USD, EUR y GBP. */
  async updateExchangeRates(moneda?: string) {
    const r = await this.client.post<{ actualizadas: any[]; fallidas: any[] }>(
      '/exchange-rates/update', moneda ? { moneda } : {},
    );
    return r.data;
  }
  /** Captura manual: la red de seguridad cuando Banxico no responde. */
  async setExchangeRateManual(moneda: string, fecha: string, valor: number) {
    const r = await this.client.post('/exchange-rates/manual', { moneda, fecha, valor });
    return r.data;
  }
  /* ─── Token de Banxico (el interruptor de la actualización automática) ───
   * El token NUNCA se devuelve: sólo si hay, de dónde sale y sus últimos 4. */
  async getBanxicoTokenEstado() {
    const r = await this.client.get<{
      hay: boolean; origen: 'base' | 'entorno' | null; cola: string | null;
      actualizado: string | null; bovedaLista: boolean;
    }>('/exchange-rates/banxico/estado');
    return r.data;
  }
  /** Lo guarda (vacío lo borra). El servidor lo PRUEBA contra Banxico antes de
   *  escribirlo: si lo rechaza responde 400 y no pisa el que ya estaba. */
  async guardarBanxicoToken(token: string) {
    const r = await this.client.put<{ ok: boolean; mensaje: string }>(
      '/exchange-rates/banxico/token', { token });
    return r.data;
  }

  /* ─── Diferencia cambiaria ─── */
  async getFxDifference(params: { desde?: string; hasta?: string; moneda?: string } = {}) {
    const r = await this.client.get<{
      periodo: any; detalle: any[]; porMoneda: any[];
      global: { diferencia: number; utilidad: number; perdida: number };
    }>('/fx-difference', { params });
    return r.data;
  }
  async getFxDifferenceByInvoice(invoiceId: string) {
    const r = await this.client.get<{ items: any[]; diferenciaAcumulada: number }>(
      `/fx-difference/por-factura/${invoiceId}`,
    );
    return r.data;
  }

  /* ─── Carta Porte 3.1 ─── */
  async searchCartaPorteCatalog(name: string, q: string, limit = 50, extra: Record<string, string> = {}) {
    const res = await this.client.get<{ items: Array<{ clave: string; descripcion: string; [k: string]: any }> }>(
      `/carta-porte/catalogs/${name}`,
      { params: { q, limit, ...extra } },
    );
    return res.data;
  }
  /** Cruces fronterizos México–EUA: ayuda de captura, no catálogo del SAT. */
  async getCPCrucesFronterizos() {
    const r = await this.client.get<{ items: Array<{
      clave: string; nombreMx: string; estadoMx: string; nombreUs: string; estadoUs: string;
    }> }>('/carta-porte/cruces-fronterizos');
    return r.data;
  }
  /**
   * Por dónde entra o sale la mercancía, según el medio: cruce carretero
   * (01 y 04), puerto (02) o aeropuerto (03).
   */
  async getCPPuntosEntradaSalida(medio: string, q = '') {
    const r = await this.client.get<{
      tipo: 'cruce' | 'puerto' | 'aeropuerto';
      items: Array<{ clave: string; descripcion: string }>;
    }>('/carta-porte/puntos-entrada-salida', { params: { medio, q } });
    return r.data;
  }
  /** Estaciones para NumEstacion/NombreEstacion de una ubicación (02, 03, 04). */
  async searchCPEstaciones(medio: string, q = '', limit = 50) {
    const r = await this.client.get<{ items: Array<{ clave: string; descripcion: string }> }>(
      '/carta-porte/estaciones', { params: { medio, q, limit } },
    );
    return r.data;
  }
  /* ─── Super lector XML (CFDI + CP + Nómina + Pagos + NC) ─── */
  async xmlSuperDetect(xml: string) {
    const r = await this.client.post<{ detection: any; duplicates: Record<string, { exists: boolean; id?: string }> }>('/xml-super-import/detect', { xml });
    return r.data;
  }
  async xmlSuperApply(payload: any) {
    const r = await this.client.post<any>('/xml-super-import/apply', payload);
    return r.data;
  }
  async xmlSuperCheckExisting(payload: any) {
    const r = await this.client.post<any>('/xml-super-import/check-existing', payload);
    return r.data;
  }
  async xmlSuperApplySelected(payload: any) {
    const r = await this.client.post<any>('/xml-super-import/apply-selected', payload);
    return r.data;
  }

  /* ─── Contrato de servicio con e.firma ─── */
  async getContract() {
    const r = await this.client.get('/contract');
    return r.data;
  }
  async signContract(body: { cerB64: string; keyB64: string; password: string }) {
    const r = await this.client.post('/contract/sign', body);
    return r.data;
  }
  async verifyContract() {
    const r = await this.client.get('/contract/verify');
    return r.data;
  }

  /* ─── Carta Porte: Resolver CP → colonias ─── */
  async resolveCP(cp: string) {
    const res = await this.client.get<{
      codigoPostal: string;
      colonias: Array<{ clave: string; descripcion: string; codigo_postal: string }>;
      estado: string | null;
      estadoDescripcion: string | null;
      municipios: Array<{ clave: string; descripcion: string }>;
      localidades: Array<{ clave: string; descripcion: string }>;
    }>(`/carta-porte/cp/${cp}`);
    return res.data;
  }

  /**
   * Domicilio extranjero: el código postal dice el ESTADO, nunca la ciudad.
   * Responde igual cuando no lo sabe — con `estado: null` y el motivo.
   */
  async resolveCPInternacional(pais: string, codigo: string) {
    const res = await this.client.get<{
      pais: string;
      codigoPostal: string;
      estado: string | null;
      estadoDescripcion: string | null;
      ciudad: null;
      mensaje: string;
    }>(`/carta-porte/cp-internacional/${pais}/${encodeURIComponent(codigo)}`);
    return res.data;
  }

  /* ─── Mercancías transportadas ─── */
  async listMercanciasCatalog(params?: { search?: string; clienteRfc?: string }) {
    const q = new URLSearchParams();
    if (params?.search) q.set('search', params.search);
    if (params?.clienteRfc) q.set('clienteRfc', params.clienteRfc);
    const r = await this.client.get<{ items: any[] }>(`/carta-porte/mercancias?${q}`);
    return r.data;
  }
  async listMercanciasBitacora(params?: { invoiceId?: string; from?: string; to?: string }) {
    const q = new URLSearchParams();
    if (params?.invoiceId) q.set('invoiceId', params.invoiceId);
    if (params?.from) q.set('from', params.from);
    if (params?.to) q.set('to', params.to);
    const r = await this.client.get<{ items: any[] }>(`/carta-porte/mercancias/bitacora?${q}`);
    return r.data;
  }
  async deleteMercanciaCatalog(id: string) {
    await this.client.delete(`/carta-porte/mercancias/${id}`);
  }

  /* ─── Carta Porte: Lugares frecuentes ─── */
  async listCPLugares(q?: string, tipo?: string) {
    const res = await this.client.get<{ items: any[] }>('/carta-porte/lugares', { params: { q, tipo } });
    return res.data.items || [];
  }
  async createCPLugar(data: any) {
    const res = await this.client.post<any>('/carta-porte/lugares', data);
    return res.data;
  }
  async updateCPLugar(id: string, data: any) {
    const res = await this.client.patch<any>(`/carta-porte/lugares/${id}`, data);
    return res.data;
  }
  async deleteCPLugar(id: string) {
    const res = await this.client.delete<{ removed: number }>(`/carta-porte/lugares/${id}`);
    return res.data;
  }

  /* ─── CP: Importador XML ─── */
  async cpImportPreview(xml: string) {
    const r = await this.client.post<any>('/carta-porte/importar-xml/preview', { xml });
    return r.data;
  }
  async cpImportApply(payload: any) {
    const r = await this.client.post<any>('/carta-porte/importar-xml/apply', payload);
    return r.data;
  }

  /* ─── CP: Vehículos ─── */
  async listCPVehiculos(q?: string) {
    const r = await this.client.get<{ items: any[] }>('/carta-porte/vehiculos', { params: { q } });
    return r.data.items || [];
  }
  async createCPVehiculo(data: any) { return (await this.client.post<any>('/carta-porte/vehiculos', data)).data; }
  async updateCPVehiculo(id: string, data: any) { return (await this.client.patch<any>(`/carta-porte/vehiculos/${id}`, data)).data; }
  async deleteCPVehiculo(id: string) { return (await this.client.delete<any>(`/carta-porte/vehiculos/${id}`)).data; }

  /* ─── CP: Aseguradoras ─── */
  async listCPAseguradoras(q?: string, tipo?: string) {
    const r = await this.client.get<{ items: any[] }>('/carta-porte/aseguradoras', { params: { q, tipo } });
    return r.data.items || [];
  }
  async createCPAseguradora(data: any) { return (await this.client.post<any>('/carta-porte/aseguradoras', data)).data; }
  async updateCPAseguradora(id: string, data: any) { return (await this.client.patch<any>(`/carta-porte/aseguradoras/${id}`, data)).data; }
  async deleteCPAseguradora(id: string) { return (await this.client.delete<any>(`/carta-porte/aseguradoras/${id}`)).data; }

  /* ─── CP: Operadores ─── */
  async listCPOperadores(q?: string, tipo?: string) {
    const r = await this.client.get<{ items: any[] }>('/carta-porte/operadores', { params: { q, tipo } });
    return r.data.items || [];
  }
  async createCPOperador(data: any) { return (await this.client.post<any>('/carta-porte/operadores', data)).data; }
  async updateCPOperador(id: string, data: any) { return (await this.client.patch<any>(`/carta-porte/operadores/${id}`, data)).data; }
  async deleteCPOperador(id: string) { return (await this.client.delete<any>(`/carta-porte/operadores/${id}`)).data; }

  async listCartaPorte() {
    const res = await this.client.get<{ items: any[] }>(`/carta-porte/list`);
    return res.data;
  }
  async getCartaPorte(invoiceId: string) {
    const res = await this.client.get<{ cartaPorte: any }>(`/invoices/${invoiceId}/carta-porte`);
    return res.data.cartaPorte;
  }
  async saveCartaPorte(invoiceId: string, data: any) {
    const res = await this.client.put<{ id: number }>(`/invoices/${invoiceId}/carta-porte`, data);
    return res.data;
  }
  async deleteCartaPorte(invoiceId: string) {
    const res = await this.client.delete<{ removed: number }>(`/invoices/${invoiceId}/carta-porte`);
    return res.data;
  }

  /**
   * Utility methods
   */
  /**
   * TODO documento que NEXO genera tiene que QUEDAR EN «Descargas».
   *
   * Varias pantallas lo abrían sólo en una pestaña (`window.open` de un blob):
   * ahí se ve, pero no se guarda en ningún lado —y cuando el usuario cierra la
   * pestaña, para archivarlo tiene que volver a generarlo—. Peor: si el
   * navegador bloquea las ventanas emergentes, el botón parecía no hacer nada.
   *
   * Por eso el orden es: SIEMPRE se descarga, y además se abre para verlo si la
   * acción es «ver». Así el archivo existe aunque la pestaña no se abra.
   *
   * La carpeta la decide el navegador (ningún sitio web puede elegirla): es
   * «Descargas» salvo que el usuario la haya cambiado, o que tenga activado
   * «Preguntar dónde guardar cada archivo».
   */
  async verYDescargar(blob: Blob, filename: string, ver = true) {
    await this.downloadFile(blob, filename);
    if (!ver) return;
    const url = window.URL.createObjectURL(blob);
    const w = window.open(url, '_blank', 'noopener');
    /* Si lo bloquearon no pasa nada: el archivo ya se descargó. */
    setTimeout(() => window.URL.revokeObjectURL(url), w ? 60_000 : 4000);
  }

  /**
   * TODA descarga de NEXO pasa por aquí — Excel, PDF, XML, ZIP.
   *
   * Si el usuario eligió una CARPETA DE REPORTES (Chrome/Edge/Vivaldi/Brave),
   * el archivo se escribe ahí directo y no pasa por la carpeta de descargas del
   * navegador. Si no eligió ninguna, si el navegador no lo soporta (Firefox,
   * Safari) o si el permiso ya no está, baja como siempre. El usuario nunca se
   * queda sin su archivo por culpa de esto.
   *
   * Devuelve dónde quedó, para que quien llame pueda decirlo.
   */
  async downloadFile(blob: Blob, filename: string): Promise<{ enCarpeta: string | null }> {
    // Aseguramos un tipo MIME válido — algunos navegadores ignoran download
    // si el Blob viene sin type (lo tratan como "navigate" en el mismo tab).
    const fixed = blob.type
      ? blob
      : new Blob([blob], {
          type: filename.endsWith('.xml')
            ? 'application/xml'
            : filename.endsWith('.pdf')
              ? 'application/pdf'
              : 'application/octet-stream',
        });

    const enCarpeta = await guardarEnCarpeta(fixed, filename);
    if (enCarpeta) return { enCarpeta };

    const url = window.URL.createObjectURL(fixed);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    // Liberamos el ObjectURL tras un breve delay para no abortar la descarga
    setTimeout(() => window.URL.revokeObjectURL(url), 4000);
    return { enCarpeta: null };
  }

  /* ─── Checador (control de asistencia) ─── */
  async getCheckadorConfig() {
    const r = await this.client.get<APIResponse<any>>('/checador/config');
    return r.data;
  }
  async setCheckadorConfig(body: any) {
    const r = await this.client.put<APIResponse<any>>('/checador/config', body);
    return r.data;
  }
  /* ── Tiempo extraordinario (Checador etapas 2/3) ── */
  async getTiempoExtraParametros() {
    const r = await this.client.get<APIResponse<any[]>>('/nomina/tiempo-extra/parametros');
    return r.data;
  }
  async guardarTiempoExtraParametros(body: any) {
    const r = await this.client.put<APIResponse<any>>('/nomina/tiempo-extra/parametros', body);
    return r.data;
  }
  async detectarTiempoExtra(periodoId: string) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/tiempo-extra/${periodoId}/detectar`, {});
    return r.data;
  }
  async getTiempoExtra(periodoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/nomina/tiempo-extra/${periodoId}`);
    return r.data;
  }
  async autorizarTiempoExtra(id: string, minutos: number | null) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/tiempo-extra/registro/${id}/autorizar`, { minutos });
    return r.data;
  }
  async rechazarTiempoExtra(id: string, motivo: string) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/tiempo-extra/registro/${id}/rechazar`, { motivo });
    return r.data;
  }
  async autorizarTodosTiempoExtra(periodoId: string) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/tiempo-extra/${periodoId}/autorizar-todos`, {});
    return r.data;
  }
  async enviarTiempoExtraANomina(periodoId: string) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/tiempo-extra/${periodoId}/a-nomina`, {});
    return r.data;
  }
  async descargarTiempoExtraExcel(periodoId: string) {
    const r = await this.client.get(`/nomina/tiempo-extra/${periodoId}/excel`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Tiempo_extra_${periodoId}.xlsx`);
  }
  async descargarTiempoExtraPdf(periodoId: string) {
    const r = await this.client.get(`/nomina/tiempo-extra/${periodoId}/pdf`, { responseType: 'blob' });
    await this.downloadFile(r.data as Blob, `Tiempo_extra_${periodoId}.pdf`);
  }
  /* ── SBC bimestral / salario variable (Checador etapa 4) ── */
  async getSbcIntegracion() {
    const r = await this.client.get<APIResponse<any[]>>('/nomina/sbc/integracion');
    return r.data;
  }
  async guardarSbcIntegracion(clave: string, integra: boolean) {
    const r = await this.client.put<APIResponse<any>>('/nomina/sbc/integracion', { clave, integra });
    return r.data;
  }
  async calcularSbcBimestral(anio: number, bimestre: number) {
    const r = await this.client.post<APIResponse<any>>(`/nomina/sbc/${anio}/${bimestre}/calcular`, {});
    return r.data;
  }

  async getCheckadorTurnos() {
    const r = await this.client.get<APIResponse<any[]>>('/checador/turnos');
    return r.data;
  }
  async crearCheckadorTurno(body: any) {
    const r = await this.client.post<APIResponse<any>>('/checador/turnos', body);
    return r.data;
  }
  async actualizarCheckadorTurno(id: string, body: any) {
    const r = await this.client.put<APIResponse<any>>(`/checador/turnos/${id}`, body);
    return r.data;
  }
  async borrarCheckadorTurno(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/checador/turnos/${id}`);
    return r.data;
  }
  /* Kioscos: ubicación fija por centro de trabajo. */
  async getCheckadorKioscos() {
    const r = await this.client.get<APIResponse<any[]>>('/checador/kioscos');
    return r.data;
  }
  async crearCheckadorKiosco(body: any) {
    const r = await this.client.post<APIResponse<any>>('/checador/kioscos', body);
    return r.data;
  }
  async actualizarCheckadorKiosco(id: string, body: any) {
    const r = await this.client.put<APIResponse<any>>(`/checador/kioscos/${id}`, body);
    return r.data;
  }
  async borrarCheckadorKiosco(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/checador/kioscos/${id}`);
    return r.data;
  }
  async getCheckadorHorario(empleadoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/checador/empleados/${empleadoId}/horario`);
    return r.data;
  }
  async setCheckadorHorario(empleadoId: string, body: any) {
    const r = await this.client.put<APIResponse<any>>(`/checador/empleados/${empleadoId}/horario`, body);
    return r.data;
  }
  /** Asigna el mismo turno (o EXENTO) a varios empleados de un golpe. */
  async asignarHorarioMasivo(empleadoIds: string[], tipo: string, turnoId?: string | null) {
    const r = await this.client.put<APIResponse<any>>('/checador/horarios/masivo',
      { empleadoIds, tipo, turno_id: turnoId ?? null });
    return r.data;
  }
  async getCheckadorConsentimiento(empleadoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/checador/empleados/${empleadoId}/consentimiento`);
    return r.data;
  }
  async setCheckadorConsentimiento(empleadoId: string, body: any) {
    const r = await this.client.put<APIResponse<any>>(`/checador/empleados/${empleadoId}/consentimiento`, body);
    return r.data;
  }
  /** Foto del convenio FIRMADO (aparte: pesa y no debe viajar en cada consulta). */
  async getCheckadorConvenioFirmado(empleadoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/checador/empleados/${empleadoId}/consentimiento/documento`);
    return r.data;
  }
  async getCheckadorEnrolamiento(empleadoId: string) {
    const r = await this.client.get<APIResponse<any>>(`/checador/empleados/${empleadoId}/enrolamiento`);
    return r.data;
  }
  /* ── Kiosco / enrolamiento facial (PWA) ── */
  async checadorEmpleadosEnrolar() {
    const r = await this.client.get<APIResponse<any[]>>('/checador/empleados-enrolar');
    return r.data;
  }
  async checadorEnrolar(empleadoId: string, descriptores: number[][]) {
    const r = await this.client.post<APIResponse<any>>(`/checador/empleados/${empleadoId}/enrolar`, { descriptores });
    return r.data;
  }
  async checadorChecada(payload: { descriptor: number[]; lat?: number | null; lng?: number | null; origen?: string; device?: any; kioscoId?: string | null }) {
    const r = await this.client.post<APIResponse<any>>('/checador/checada', payload);
    return r.data;
  }
  /** Registro del día: por trabajador, entrada/salida (hora de México). */
  async checadorAsistenciaDia(fecha?: string) {
    const r = await this.client.get<APIResponse<any>>('/checador/asistencia/dia', { params: fecha ? { fecha } : {} });
    return r.data;
  }
  /** Historial (registro electrónico legal) de checadas, filtrable. */
  async checadorHistorial(f: { desde?: string; hasta?: string; empleadoId?: string; limit?: number } = {}) {
    const r = await this.client.get<APIResponse<any[]>>('/checador/asistencia/historial', { params: f });
    return r.data;
  }
  /** Descarga el historial en Excel o PDF (con token; dispara la descarga). */
  async descargarHistorialChecador(f: { desde?: string; hasta?: string; empleadoId?: string }, formato: 'xlsx' | 'pdf') {
    const r = await this.client.get(`/checador/asistencia/historial.${formato}`, { params: f, responseType: 'blob' });
    const tipo = formato === 'pdf'
      ? 'application/pdf'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    await this.downloadFile(new Blob([r.data], { type: tipo }), `Registro_asistencia.${formato}`);
  }

  /* ── Cotizaciones ─────────────────────────────────────────────────────── */

  /** Los tres combos del encabezado: vigencias, condiciones y vendedores. */
  async getCatalogosCotizacion() {
    const r = await this.client.get<APIResponse<any>>('/cotizaciones/catalogos');
    return r.data;
  }
  /** Agrega al catálogo lo que no estaba y lo devuelve ya guardado. */
  async agregarCatalogoCotizacion(tipo: 'VIGENCIA' | 'CONDICIONES' | 'VENDEDOR', nombre: string) {
    const r = await this.client.post<APIResponse<any>>('/cotizaciones/catalogos', { tipo, nombre });
    return r.data;
  }
  /** El pie del formato (condiciones de venta, firma y datos bancarios). */
  async getConfigCotizacion() {
    const r = await this.client.get<APIResponse<any>>('/cotizaciones/config');
    return r.data;
  }
  async setConfigCotizacion(data: any) {
    const r = await this.client.put<APIResponse<any>>('/cotizaciones/config', data);
    return r.data;
  }
  async getCotizaciones(params: { estado?: string; texto?: string } = {}) {
    const r = await this.client.get<APIResponse<any>>('/cotizaciones', { params });
    return r.data;
  }
  async getCotizacion(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/cotizaciones/${id}`);
    return r.data;
  }
  async guardarCotizacion(data: any) {
    const r = data?.id
      ? await this.client.put<APIResponse<any>>(`/cotizaciones/${data.id}`, data)
      : await this.client.post<APIResponse<any>>('/cotizaciones', data);
    return r.data;
  }
  async cancelarCotizacion(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/cotizaciones/${id}/cancelar`, {});
    return r.data;
  }
  async borrarCotizacion(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/cotizaciones/${id}`);
    return r.data;
  }
  /** Convierte los renglones elegidos en una factura BORRADOR (no timbra). */
  async facturarCotizacion(id: string, data: { customerId: string; lineas?: number[];
      paymentForm?: string; paymentMethod?: string; cfdiUse?: string }) {
    const r = await this.client.post<APIResponse<any>>(`/cotizaciones/${id}/facturar`, data);
    return r.data;
  }
  /** Abre el PDF del formato en otra pestaña. */
  async abrirPdfCotizacion(id: string, nombre: string) {
    const r = await this.client.get(`/cotizaciones/${id}/pdf`, { responseType: 'blob' });
    await this.downloadFile(new Blob([r.data], { type: 'application/pdf' }), `${nombre}.pdf`);
  }

  /** La misma cotización en Excel, con las cifras como números. */
  async bajarExcelCotizacion(id: string, nombre: string) {
    const r = await this.client.get(`/cotizaciones/${id}/excel`, { responseType: 'blob' });
    await this.downloadFile(
      new Blob([r.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      `${nombre}.xlsx`,
    );
  }

  /* ── Catálogo web (el enlace público que acaba en cotización) ──────────── */

  /** La dirección pública, si está prendido y lo que dice su portada. */
  async getCatalogoWeb() {
    const r = await this.client.get<APIResponse<any>>('/products/catalogo-web');
    return r.data;
  }
  async setCatalogoWeb(data: {
    slug: string; activo: boolean; titulo?: string | null;
    mensaje?: string | null; mostrarPrecios?: boolean;
  }) {
    const r = await this.client.put<APIResponse<any>>('/products/catalogo-web', data);
    return r.data;
  }

  /* ── Fotos del producto (desde el menú de Productos) ───────────────────── */

  /** Todas las fotos del catálogo, agrupadas por producto (sólo ids). Una
   *  petición para pintar una tabla de 500 renglones. */
  async getProductosFotos() {
    const r = await this.client.get<APIResponse<any>>('/products/fotos');
    return r.data;
  }
  async getFotosProducto(productId: string) {
    const r = await this.client.get<APIResponse<any>>(`/products/${productId}/fotos`);
    return r.data;
  }
  async subirFotoProducto(productId: string, file: File) {
    const fd = new FormData();
    fd.append('file', file);
    const r = await this.client.post<APIResponse<any>>(`/products/${productId}/fotos`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return r.data;
  }
  async borrarFotoProducto(mediaId: string) {
    const r = await this.client.delete<APIResponse<any>>(`/products/fotos/${mediaId}`);
    return r.data;
  }
  /**
   * La URL de una foto. `mini` para las rejillas (~10 KB) y la grande para el
   * clic. Van por el endpoint PÚBLICO del catálogo a propósito: un `<img>` no
   * manda cabeceras, así que no puede llevar el token de la sesión.
   */
  // ===================================================================
  // PRODUCCION — FASE 1: unidades, equivalencias y presentaciones
  // ===================================================================

  /** El catalogo global de unidades, agrupado por magnitud. */
  async unidadesCatalogo() {
    const r = await this.client.get<APIResponse<any>>('/produccion/unidades');
    return r.data;
  }

  /** Todo lo de un producto: su unidad, equivalencias y presentaciones. */
  async unidadesDeProducto(productId: string) {
    const r = await this.client.get<APIResponse<any>>(`/produccion/unidades/producto/${productId}`);
    return r.data;
  }

  /** Las equivalencias. Con historial incluye las ya cerradas. */
  async equivalenciasDeProducto(productId: string, historial = false) {
    const r = await this.client.get<APIResponse<any>>(
      `/produccion/unidades/producto/${productId}/equivalencias`,
      { params: historial ? { historial: 'true' } : {} });
    return r.data;
  }

  /**
   * Revisa un factor SIN guardarlo: devuelve el aviso de orden de magnitud y
   * la frase de comprobacion. Es lo que se llama al teclear.
   */
  async revisarFactor(body: {
    magnitudDe: string; magnitudA: string; factor: string | number;
    ejemplo?: { cantidad: string | number; unidad: string; nombre?: string };
  }) {
    const r = await this.client.post<APIResponse<any>>('/produccion/unidades/revisar', body);
    return r.data;
  }

  /**
   * Guarda una equivalencia. Si el factor sale de rango y no va `confirmado`,
   * responde con `guardada: false` y el aviso: NO es un error, es la pregunta.
   */
  async guardarEquivalencia(productId: string, body: any) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/unidades/producto/${productId}/equivalencias`, body);
    return r.data;
  }

  async presentacionesDeProducto(productId: string) {
    const r = await this.client.get<APIResponse<any>>(
      `/produccion/unidades/producto/${productId}/presentaciones`);
    return r.data;
  }

  async guardarPresentacion(productId: string, body: any) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/unidades/producto/${productId}/presentaciones`, body);
    return r.data;
  }

  async borrarPresentacion(presentacionId: string) {
    const r = await this.client.delete<APIResponse<any>>(
      `/produccion/unidades/presentaciones/${presentacionId}`);
    return r.data;
  }

  /**
   * Convierte una cantidad entre dos unidades de un producto.
   * Si falta la equivalencia responde 422 y el interceptor lanza: hay que
   * atrapar y leer `faltaEquivalencia` para ofrecer capturarla.
   */
  async convertirUnidad(productId: string, body: {
    cantidad: string | number; desde: string; hasta: string; decimales?: number;
  }) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/unidades/producto/${productId}/convertir`, body);
    return r.data;
  }

  // ===================================================================
  // PRODUCCION — FASE 2: recetas y simulador
  // ===================================================================

  async recetas(productId?: string) {
    const r = await this.client.get<APIResponse<any>>('/produccion/recetas',
      { params: productId ? { productId } : {} });
    return r.data;
  }

  async crearReceta(body: {
    productId: string; nombre: string; cantidadBase: string | number;
    unidadBase: string; notas?: string;
  }) {
    const r = await this.client.post<APIResponse<any>>('/produccion/recetas', body);
    return r.data;
  }

  async versionesDeReceta(recetaId: string) {
    const r = await this.client.get<APIResponse<any>>(`/produccion/recetas/${recetaId}/versiones`);
    return r.data;
  }

  /** El contenido completo de una version: insumos, salidas y operaciones. */
  async versionDeReceta(versionId: string) {
    const r = await this.client.get<APIResponse<any>>(`/produccion/recetas/versiones/${versionId}`);
    return r.data;
  }

  async agregarInsumoReceta(versionId: string, body: any) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/recetas/versiones/${versionId}/insumos`, body);
    return r.data;
  }

  async quitarInsumoReceta(versionId: string, insumoId: string) {
    const r = await this.client.delete<APIResponse<any>>(
      `/produccion/recetas/versiones/${versionId}/insumos/${insumoId}`);
    return r.data;
  }

  async agregarSalidaReceta(versionId: string, body: any) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/recetas/versiones/${versionId}/salidas`, body);
    return r.data;
  }

  async quitarSalidaReceta(versionId: string, salidaId: string) {
    const r = await this.client.delete<APIResponse<any>>(
      `/produccion/recetas/versiones/${versionId}/salidas/${salidaId}`);
    return r.data;
  }

  async guardarOperacionReceta(versionId: string, body: any) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/recetas/versiones/${versionId}/operaciones`, body);
    return r.data;
  }

  async quitarOperacionReceta(versionId: string, operacionId: string) {
    const r = await this.client.delete<APIResponse<any>>(
      `/produccion/recetas/versiones/${versionId}/operaciones/${operacionId}`);
    return r.data;
  }

  /** Deja de ser borrador: se puede producir con ella y cierra la anterior. */
  async autorizarVersionReceta(versionId: string) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/recetas/versiones/${versionId}/autorizar`, {});
    return r.data;
  }

  /** Saca una version nueva copiando esta. */
  async nuevaVersionReceta(versionId: string) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/recetas/versiones/${versionId}/nueva`, {});
    return r.data;
  }

  /**
   * Simula el costo de un lote. No guarda nada.
   * Si falta una equivalencia responde 422 con `faltaEquivalencia`.
   */
  async simularReceta(versionId: string, body: { cantidad: string | number; unidad?: string }) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/recetas/versiones/${versionId}/simular`, body);
    return r.data;
  }

  // ===================================================================
  // PRODUCCION — FASE 3: centros de costo, recursos, tarifas y energia
  // ===================================================================

  async centrosCosto() {
    const r = await this.client.get<APIResponse<any>>('/produccion/recursos/centros');
    return r.data;
  }

  async guardarCentroCosto(body: any) {
    const r = await this.client.post<APIResponse<any>>('/produccion/recursos/centros', body);
    return r.data;
  }

  async borrarCentroCosto(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/produccion/recursos/centros/${id}`);
    return r.data;
  }

  async recursos(centroId?: string) {
    const r = await this.client.get<APIResponse<any>>('/produccion/recursos',
      { params: centroId ? { centroId } : {} });
    return r.data;
  }

  async guardarRecurso(body: any) {
    const r = await this.client.post<APIResponse<any>>('/produccion/recursos', body);
    return r.data;
  }

  /** Trabajadores de nomina que se pueden ligar a una persona de produccion. */
  async empleadosParaRecurso() {
    const r = await this.client.get<APIResponse<any>>('/produccion/recursos/empleados');
    return r.data;
  }

  async ligarEmpleadoRecurso(recursoId: string, empleadoId: string | null) {
    const r = await this.client.put<APIResponse<any>>(`/produccion/recursos/${recursoId}/empleado`, { empleadoId });
    return r.data;
  }

  async borrarRecurso(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/produccion/recursos/${id}`);
    return r.data;
  }

  /** Lo que la depreciacion del activo ligado aporta por hora. Se SUGIERE. */
  async depreciacionSugerida(recursoId: string) {
    const r = await this.client.get<APIResponse<any>>(
      `/produccion/recursos/${recursoId}/depreciacion`);
    return r.data;
  }

  async tarifasRecurso(recursoId: string) {
    const r = await this.client.get<APIResponse<any>>(
      `/produccion/recursos/${recursoId}/tarifas`);
    return r.data;
  }

  async guardarTarifaRecurso(recursoId: string, body: any) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/recursos/${recursoId}/tarifas`, body);
    return r.data;
  }

  /** Lo que absorbio y lo que se quedo sin absorber un recurso. */
  async absorcionRecurso(recursoId: string, horas: string | number) {
    const r = await this.client.get<APIResponse<any>>(
      `/produccion/recursos/${recursoId}/absorcion`, { params: { horas } });
    return r.data;
  }

  /** Valores fisicos de referencia. SE SUGIEREN, los confirma la empresa. */
  async referenciasEnergia() {
    const r = await this.client.get<APIResponse<any>>(
      '/produccion/recursos/energia/referencias');
    return r.data;
  }

  async fuentesEnergia() {
    const r = await this.client.get<APIResponse<any>>(
      '/produccion/recursos/energia/fuentes');
    return r.data;
  }

  async guardarFuenteEnergia(body: any) {
    const r = await this.client.post<APIResponse<any>>(
      '/produccion/recursos/energia/fuentes', body);
    return r.data;
  }

  async guardarTarifaEnergia(fuenteId: string, body: any) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/recursos/energia/fuentes/${fuenteId}/tarifa`, body);
    return r.data;
  }

  /** Las fuentes comparadas por lo que cuesta su kWh. */
  async compararFuentesEnergia() {
    const r = await this.client.get<APIResponse<any>>(
      '/produccion/recursos/energia/comparar');
    return r.data;
  }

  async consumosEnergia(fuenteId?: string, anio?: number) {
    const r = await this.client.get<APIResponse<any>>(
      '/produccion/recursos/energia/consumos',
      { params: { ...(fuenteId ? { fuenteId } : {}), ...(anio ? { anio } : {}) } });
    return r.data;
  }

  async guardarConsumoEnergia(body: any) {
    const r = await this.client.post<APIResponse<any>>(
      '/produccion/recursos/energia/consumos', body);
    return r.data;
  }

  async borrarConsumoEnergia(id: string) {
    const r = await this.client.delete<APIResponse<any>>(
      `/produccion/recursos/energia/consumos/${id}`);
    return r.data;
  }

  /** Lo estimado contra la factura. NO reparte: enseña y pide decidir. */
  async conciliacionEnergia(fuenteId: string, anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>(
      `/produccion/recursos/energia/fuentes/${fuenteId}/conciliacion`,
      { params: { anio, mes } });
    return r.data;
  }

  async decidirConciliacionEnergia(fuenteId: string, body: any) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/recursos/energia/fuentes/${fuenteId}/conciliacion`, body);
    return r.data;
  }

  async energiaDeRecurso(recursoId: string) {
    const r = await this.client.get<APIResponse<any>>(
      `/produccion/recursos/${recursoId}/energia`);
    return r.data;
  }

  async guardarEnergiaDeRecurso(recursoId: string, body: any) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/recursos/${recursoId}/energia`, body);
    return r.data;
  }

  async borrarEnergiaDeRecurso(id: string) {
    const r = await this.client.delete<APIResponse<any>>(
      `/produccion/recursos/energia/recurso-consumo/${id}`);
    return r.data;
  }

  /** Los dos metodos de estimar, para ver la diferencia antes de elegir. */
  async estimarConsumoEnergia(body: any) {
    const r = await this.client.post<APIResponse<any>>(
      '/produccion/recursos/energia/estimar', body);
    return r.data;
  }

  // ===================================================================
  // PRODUCCION — FASE 4: ordenes, reservas y consumos
  // ===================================================================

  async ordenesProduccion(p: { estado?: string; productId?: string } = {}) {
    const r = await this.client.get<APIResponse<any>>('/produccion/ordenes', { params: p });
    return r.data;
  }

  /** Que significa cada estado. La pantalla lo usa para explicarse sola. */
  async estadosOrden() {
    const r = await this.client.get<APIResponse<any>>('/produccion/ordenes/estados');
    return r.data;
  }

  async ordenProduccion(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/produccion/ordenes/${id}`);
    return r.data;
  }

  /** Lo disponible de un producto: fisico menos lo apartado por otras ordenes
   *  y por la tienda. */
  async disponibleProducto(p: { warehouseId: string; productId: string; pedido?: string }) {
    const r = await this.client.get<APIResponse<any>>('/produccion/ordenes/disponible',
      { params: p });
    return r.data;
  }

  /** El repaso ANTES de liberar: que conversiones faltan y que material no
   *  alcanza. Se enseña en la pantalla para que el boton no sea una sorpresa. */
  async revisarLiberacionOrden(id: string) {
    const r = await this.client.get<APIResponse<any>>(
      `/produccion/ordenes/${id}/revisar-liberacion`);
    return r.data;
  }

  async crearOrdenProduccion(body: any) {
    const r = await this.client.post<APIResponse<any>>('/produccion/ordenes', body);
    return r.data;
  }

  async editarOrdenProduccion(id: string, body: any) {
    const r = await this.client.put<APIResponse<any>>(`/produccion/ordenes/${id}`, body);
    return r.data;
  }

  async autorizarOrdenProduccion(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/produccion/ordenes/${id}/autorizar`, {});
    return r.data;
  }

  async regresarOrdenABorrador(id: string) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/ordenes/${id}/regresar-borrador`, {});
    return r.data;
  }

  async liberarOrdenProduccion(id: string, aunqueFalteMaterial = false) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/ordenes/${id}/liberar`, { aunqueFalteMaterial });
    return r.data;
  }

  async cancelarOrdenProduccion(id: string, motivo: string) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/ordenes/${id}/cancelar`, { motivo });
    return r.data;
  }

  /** OJO: `clave` es lo que impide que reintentar duplique el consumo. La
   *  pantalla la genera UNA vez por captura y la reenvia igual si falla. */
  async consumirEnOrden(id: string, lineas: any[], claveEvento: string) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/ordenes/${id}/consumir`, { lineas, claveEvento });
    return r.data;
  }

  async devolverDeOrden(id: string, lineas: any[], claveEvento: string) {
    const r = await this.client.post<APIResponse<any>>(
      `/produccion/ordenes/${id}/devolver`, { lineas, claveEvento });
    return r.data;
  }

  async soltarReservaOrden(reservaId: string) {
    const r = await this.client.delete<APIResponse<any>>(
      `/produccion/ordenes/reservas/${reservaId}`);
    return r.data;
  }

  // --- Produccion: entregar, terminar y cerrar (fase 6) ---------------------
  /** Lo entregado, el estandar, el costo real hasta hoy y la foto si ya cerro. */
  async cierreOrden(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/produccion/ordenes/${id}/cierre`);
    return r.data;
  }

  /** Entrega parcial: entra al almacen al costo estandar. `claveEvento` evita duplicar. */
  async entregarOrden(id: string, body: {
    buenas?: string; merma?: string; subproductos?: Array<{ productId: string; cantidad: string }>;
    nota?: string; claveEvento: string;
  }) {
    const r = await this.client.post<APIResponse<any>>(`/produccion/ordenes/${id}/entregar`, body);
    return r.data;
  }

  async terminarOrden(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/produccion/ordenes/${id}/terminar`, {});
    return r.data;
  }

  async reanudarOrden(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/produccion/ordenes/${id}/reanudar`, {});
    return r.data;
  }

  /** Con `vistaPrevia: true` solo calcula: no escribe nada. */
  async cerrarOrden(id: string, body: {
    buenas?: string; merma?: string; subproductos?: Array<{ productId: string; cantidad: string }>;
    nota?: string; motivo?: string; claveEvento?: string; vistaPrevia?: boolean;
  }) {
    const r = await this.client.post<APIResponse<any>>(`/produccion/ordenes/${id}/cerrar`, body);
    return r.data;
  }

  // --- Plantillas de cuentas (viajan por nombre y agrupador) -----------------
  async getPlantillaCuentas(clave: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/plantillas-cuentas/${clave}`);
    return r.data;
  }
  async getPropuestaPlantilla(clave: string) {
    const r = await this.client.get<APIResponse<any>>(`/accounting/plantillas-cuentas/${clave}/propuesta`);
    return r.data;
  }
  async aplicarPlantillaCuentas(clave: string, decisiones: any[]) {
    const r = await this.client.post<APIResponse<any>>(`/accounting/plantillas-cuentas/${clave}/aplicar`, { decisiones });
    return r.data;
  }
  async guardarPlantillaCuentas(clave: string) {
    const r = await this.client.post<APIResponse<any>>(`/accounting/plantillas-cuentas/${clave}/guardar`, {});
    return r.data;
  }

  // --- Produccion: contabilizacion (fase 7) ----------------------------------
  /** Los papeles PROD_* y la cuenta que la empresa eligio para cada uno. */
  async cuentasProduccion() {
    const r = await this.client.get<APIResponse<any>>('/produccion/contabilidad/cuentas');
    return r.data;
  }

  /** Las ordenes cerradas que aun no tienen poliza, con el motivo. */
  async polizasProduccionPendientes() {
    const r = await this.client.get<APIResponse<any>>('/produccion/contabilidad/pendientes');
    return r.data;
  }

  async contabilizarProduccionPendientes() {
    const r = await this.client.post<APIResponse<any>>('/produccion/contabilidad/pendientes', {});
    return r.data;
  }

  /** Los renglones que llevaria la poliza de una orden cerrada. */
  async asientoOrdenProduccion(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/produccion/contabilidad/ordenes/${id}/asiento`);
    return r.data;
  }

  async contabilizarOrdenProduccion(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/produccion/contabilidad/ordenes/${id}`, {});
    return r.data;
  }

  async costoVentasProduccion(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>('/produccion/contabilidad/costo-ventas', { params: { anio, mes } });
    return r.data;
  }

  async contabilizarCostoVentasProduccion(anio: number, mes: number) {
    const r = await this.client.post<APIResponse<any>>('/produccion/contabilidad/costo-ventas', { anio, mes });
    return r.data;
  }

  async conciliacionPuentesProduccion(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>('/produccion/contabilidad/conciliacion', { params: { anio, mes } });
    return r.data;
  }

  async saldarPuenteProduccion(anio: number, mes: number, puente: 'MO' | 'IND') {
    const r = await this.client.post<APIResponse<any>>('/produccion/contabilidad/conciliacion', { anio, mes, puente });
    return r.data;
  }

  async cuadreProduccion(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>('/produccion/contabilidad/cuadre', { params: { anio, mes } });
    return r.data;
  }

  /** La merma normal de la receta (%). null la borra. Solo en borrador. */
  async guardarToleranciaReceta(versionId: string, mermaNormalPct: string | null) {
    const r = await this.client.put<APIResponse<any>>(
      `/produccion/recetas/versiones/${versionId}/tolerancia`, { mermaNormalPct });
    return r.data;
  }

  // --- Produccion: mano de obra, maquina y energia (fase 5) -------------------
  /** Lo que lleva una orden: material, gente aplicada, maquina y energia estandar. */
  async conversionOrden(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/produccion/ordenes/${id}/conversion`);
    return r.data;
  }

  /** Fase 8: el papel de trabajo del mes (Excel con formulas para cuadrar a mano). */
  async papelTrabajoProduccion(anio: number, mes: number) {
    const r = await this.client.get('/produccion/contabilidad/papel-trabajo', {
      params: { anio, mes }, responseType: 'blob',
    });
    const blob = new Blob([r.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    await this.downloadFile(blob, `papel-trabajo-produccion-${anio}-${String(mes).padStart(2, '0')}.xlsx`);
  }

  // --- Produccion: revision del cierre (fase 8, agentes A4 y A5) --------------
  async revisionCierreOrden(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/produccion/ordenes/${id}/revision`);
    return r.data;
  }

  async revisionesCierres(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>('/produccion/ordenes/revision-cierres', { params: { anio, mes } });
    return r.data;
  }

  async repartosManoObra() {
    const r = await this.client.get<APIResponse<any>>('/produccion/mano-obra');
    return r.data;
  }

  async repartoManoObra(id: string) {
    const r = await this.client.get<APIResponse<any>>(`/produccion/mano-obra/${id}`);
    return r.data;
  }

  async proponerReparto(body: { centroId: string; desde: string; hasta: string; notas?: string }) {
    const r = await this.client.post<APIResponse<any>>('/produccion/mano-obra', body);
    return r.data;
  }

  async ajustarLineaReparto(id: string, body: { recursoId: string; fecha: string; ordenId: string | null; horas: string }) {
    const r = await this.client.put<APIResponse<any>>(`/produccion/mano-obra/${id}/lineas`, body);
    return r.data;
  }

  async aplicarReparto(id: string) {
    const r = await this.client.post<APIResponse<any>>(`/produccion/mano-obra/${id}/aplicar`, {});
    return r.data;
  }

  async anularReparto(id: string, motivo: string) {
    const r = await this.client.post<APIResponse<any>>(`/produccion/mano-obra/${id}/anular`, { motivo });
    return r.data;
  }

  async descartarReparto(id: string) {
    const r = await this.client.delete<APIResponse<any>>(`/produccion/mano-obra/${id}`);
    return r.data;
  }

  async capacidadDelMes(anio: number, mes: number) {
    const r = await this.client.get<APIResponse<any>>('/produccion/mano-obra/capacidad',
      { params: { anio, mes } });
    return r.data;
  }

  urlFotoProducto(mediaId: string, mini = false) {
    const base = import.meta.env.VITE_API_BASE
      ? `${String(import.meta.env.VITE_API_BASE).replace(/\/+$/, '')}/api/v1`
      : '/api/v1';
    return `${base}/catalogo-web/${mini ? 'mini' : 'img'}/${mediaId}`;
  }
}

export const api = new APIClient();
export default api;
