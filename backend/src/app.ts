/**
 * Express Application Setup
 * Configures middleware and routes
 */

import express, { Express, Request, Response } from 'express';
import cors from 'cors';
import { config } from './config/environment';
import logger from './middleware/logger';
import {
  errorHandler,
  notFoundHandler,
  asyncHandler,
} from './middleware/errorHandler';

// Module routes
import authRoutes from './modules/auth/auth.routes';
import companiesRoutes from './modules/companies/companies.routes';
import companiesUploadsRoutes, { publicLogoRouter } from './modules/companies/companies-uploads.routes';
import customersRoutes from './modules/customers/customers.routes';
import productsRoutes from './modules/products/products.routes';
import productsImportRoutes from './modules/products/products-import.routes';
import invoicesRoutes from './modules/invoices/invoices.routes';
import cfdiRoutes from './modules/cfdi/cfdi.routes';
import cfdiParserRoutes from './modules/cfdi-parser/cfdi-parser.routes';
import satValidatorRoutes from './modules/sat-validator/sat-validator.routes';
import reportsRoutes from './modules/reports/reports.routes';
import pacRoutes from './modules/pac/pac.routes';
import catalogsRoutes from './modules/catalogs/catalogs.routes';
import csfRoutes from './modules/csf/csf.routes';
import mailerRoutes from './modules/mailer/mailer.routes';
import paymentsRoutes from './modules/payments/payments.routes';
import creditNotesRoutes from './modules/credit-notes/credit-notes.routes';
import archiveRoutes from './modules/archive/archive.routes';
import teamRoutes from './modules/team/team.routes';
import contractsRoutes, { publicLegalRouter } from './modules/contracts/contracts.routes';
import activityLog from './middleware/activity-log';
import adminUsersRoutes     from './modules/admin/admin-users.routes';
import adminCompaniesRoutes from './modules/admin/admin-companies.routes';
import adminAuditRoutes     from './modules/admin/admin-audit.routes';
import adminRendimientoRoutes from './modules/admin/admin-rendimiento.routes';
import adminVigenciasRoutes from './modules/admin/admin-vigencias.routes';
import adminBillingRoutes   from './modules/admin/admin-billing.routes';
import adminFacturacionRoutes from './modules/admin/admin-facturacion.routes';
import adminEmisoresRoutes from './modules/admin/admin-emisores.routes';
import adminDespachosRoutes from './modules/admin/admin-despachos.routes';
import satgoRoutes from './modules/satgo/satgo.routes';
import satgoConsultasRoutes from './modules/satgo/satgo.consultas.routes';
import onboardingRoutes from './modules/onboarding/onboarding.routes';
import ivaIntegracionRoutes from './modules/integracion/iva-integracion.routes';
import vigenciasRoutes from './modules/vigencias/vigencias.routes';
import pldRoutes from './modules/pld/pld.routes';
import adminPrepaidRoutes   from './modules/admin/admin-prepaid.routes';
import adminTimbresRoutes   from './modules/admin/admin-timbres.routes';
import adminNormalizadorRoutes from './modules/admin/admin-normalizador.routes';
import adminPromocionRoutes from './modules/admin/admin-promocion.routes';
import adminEstimulosRoutes from './modules/fiscal-dof/admin-estimulos.routes';
import manifestRoutes       from './modules/manifest/manifest.routes';
import posRoutes            from './modules/pos/pos.routes';
import cfdiImportRoutes     from './modules/cfdi-import/cfdi-import.routes';
import suppliersRoutes      from './modules/suppliers/suppliers.routes';
import cartaPorteRoutes     from './modules/carta-porte/carta-porte.routes';
import cartaPorteCatalogsRoutes from './modules/carta-porte/carta-porte-catalogs.routes';
import cartaPorteLugaresRoutes from './modules/carta-porte/lugares.routes';
import cartaPorteCatalogosEmpresaRoutes from './modules/carta-porte/catalogos-empresa.routes';
import cartaPorteImportarXmlRoutes from './modules/carta-porte/importar-xml.routes';
import cartaPorteMercanciasRoutes from './modules/carta-porte/mercancias.routes';
import exchangeRateRoutes    from './modules/exchange-rates/exchange-rate.routes';
import fxDifferenceRoutes    from './modules/exchange-rates/fx-difference.routes';
// ─── Portados desde GDM Almacén (fusión ERP, fase 0) ──────────────
import warehousesRoutes      from './modules/warehouses/warehouses.routes';
import inventoryRoutes       from './modules/inventory/inventory.routes';
import inventoryReportsRoutes from './modules/inventory/inventory-reports.routes';
import produccionUnidadesRoutes from './modules/produccion/unidades.routes';
import produccionRecetasRoutes from './modules/produccion/recetas.routes';
import produccionRecursosRoutes from './modules/produccion/recursos.routes';
import produccionOrdenesRoutes from './modules/produccion/ordenes.routes';
import produccionManoObraRoutes from './modules/produccion/conversion.routes';
import produccionContabilidadRoutes from './modules/produccion/contabilidad.routes';
import { ocultarCostosSinPermiso } from './modules/produccion/costos-visibles';
import purchasingRoutes      from './modules/purchasing/purchasing.routes';
import suministrosRoutes     from './modules/purchasing/suministros.routes';
import treasuryRoutes        from './modules/treasury/treasury.routes';
import auditoriaRoutes       from './modules/auditoria/auditoria.routes';
import presenciaRoutes       from './modules/presencia/presencia.routes';
import mensajesRoutes        from './modules/mensajes/mensajes.routes';
import satDescargaRoutes     from './modules/sat-descarga/descarga.routes';
import physicalCountRoutes   from './modules/physical-count/physical-count.routes';
import xmlSuperImportRoutes from './modules/xml-super-import/xml-super-import.routes';
import { authenticateToken } from './middleware/authentication';
import { requireModule, ModuleKey } from './middleware/permissions';
// Blindaje por grupo: exige token + que el grupo tenga el módulo. El router
// re-ejecuta authenticateToken (costo despreciable). Se aplica SOLO a módulos
// AISLADOS de back-office; gatear rutas leídas entre módulos (products,
// customers, invoices…) rompería POS/facturas con un 403.
const gated = (mod: ModuleKey) => [authenticateToken, requireModule(mod)];
import nominaRoutes          from './modules/nomina/nomina.routes';
import checadorRoutes        from './modules/checador/checador.routes';
import ecommerceRoutes       from './modules/ecommerce/ecommerce.routes';
import storefrontRoutes      from './modules/ecommerce/ecommerce-storefront.routes';
import accountingRoutes      from './modules/accounting/accounting.routes';
import autofacturaRoutes     from './modules/autofactura/autofactura.routes';
import cotizacionesRoutes   from './modules/cotizaciones/cotizaciones.routes';
import catalogoWebRoutes    from './modules/cotizaciones/catalogo-web.routes';
import productsFotosRoutes  from './modules/products/products-fotos.routes';
import productsCatalogoWebRoutes from './modules/products/products-catalogo-web.routes';

export function createApp(): Express {
  const app = express();

  // Middleware: Body parsing. 25 MB para que una carga de 20 MB (p. ej. un libro
  // de pólizas en base64) no se corte antes de llegar al handler.
  app.use(express.json({ limit: '25mb' }));
  app.use(express.urlencoded({ limit: '25mb', extended: true }));

  // Middleware: CORS
  app.use(
    cors({
      origin: config.cors.origin,
      credentials: config.cors.credentials,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );

  // Middleware: Request logging
  app.use((req: Request, res: Response, next) => {
    const start = Date.now();

    res.on('finish', () => {
      const duration = Date.now() - start;
      logger.http(
        `${req.method} ${req.path} - ${res.statusCode} (${duration}ms)`
      );
    });

    next();
  });

  // Routes: Health check
  /* /health dice QUÉ VERSIÓN está viva, no sólo que responde.
   *
   * Sin esto no había forma de saber si el backend traía un cambio o no. Se
   * perdieron días diagnosticando "no veo los cambios" cuando el frontend nuevo
   * hablaba con un backend viejo: la pantalla se veía actualizada y el endpoint
   * devolvía 404, y las dos cosas eran ciertas.
   *
   * Render expone el commit desplegado en RENDER_GIT_COMMIT. En local no
   * existe, así que se dice "local" — que también es información. */
  const versionViva = {
    commit: (process.env.RENDER_GIT_COMMIT || '').slice(0, 7) || 'local',
    rama: process.env.RENDER_GIT_BRANCH || '(local)',
    arrancado: new Date().toISOString(),
  };

  app.get('/health', (req: Request, res: Response) => {
    res.json({
      status: 'OK',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      ...versionViva,
    });
  });

  // Routes: API version
  app.get(`/api/${config.apiVersion}`, (req: Request, res: Response) => {
    res.json({
      name: config.appName,
      version: '0.1.0',
      apiVersion: config.apiVersion,
      environment: config.nodeEnv,
      status: 'running',
    });
  });

  // Routes: API info (temporary, for testing)
  app.get(`/api/${config.apiVersion}/health`, (req: Request, res: Response) => {
    res.json({
      status: 'OK',
      service: 'Backend API',
      timestamp: new Date().toISOString(),
      apiVersion: config.apiVersion,
    });
  });

  // Module routes
  // TODO: Add more routes as modules are created
  // import customerRoutes from './modules/customers/customers.routes';
  // import productRoutes from './modules/products/products.routes';
  // import invoiceRoutes from './modules/invoices/invoices.routes';
  // import paymentRoutes from './modules/payments/payments.routes';
  // import reportRoutes from './modules/reports/reports.routes';

  // Bitácora de actividad (cláusula SEXTA del contrato). Va ANTES de las rutas
  // aunque necesite req.user: registra dentro de res.on('finish'), que corre
  // cuando el authenticateToken de cada router ya pobló req.user.
  app.use(`/api/${config.apiVersion}`, activityLog);

  // Documentos legales públicos (SIN auth) — DEBE ir ANTES de mailerRoutes,
  // que se monta en /api/v1 (wildcard) con authenticateToken y bloquearía
  // cualquier request posterior al no encontrar Bearer token.
  app.use(`/api/${config.apiVersion}/legal`, publicLegalRouter);

  app.use(`/api/${config.apiVersion}/auth`, authRoutes);
  app.use(`/api/${config.apiVersion}/onboarding`, onboardingRoutes);
  // Puente servidor-a-servidor con IVA.HTML (auth por token propio, sin JWT).
  app.use(`/api/${config.apiVersion}/integracion/iva`, ivaIntegracionRoutes);
  app.use(`/api/${config.apiVersion}/vigencias`, vigenciasRoutes);
  // Uploads de CSD + logo (montar ANTES de companiesRoutes para que /:id/csd
  // y /:id/logo se matcheen antes de /:id genérico).
  app.use(`/api/${config.apiVersion}/companies`, companiesUploadsRoutes);
  app.use(`/api/${config.apiVersion}/companies`, companiesRoutes);
  // Logo público (para <img src>): /public/companies/:id/logo
  app.use(`/api/${config.apiVersion}/public/companies`, publicLogoRouter);
  app.use(`/api/${config.apiVersion}/customers`, customersRoutes);
  // OJO: products-import debe ir ANTES de productsRoutes para que /products/import-xml
  // se matchee antes de la ruta /:id de products.
  app.use(`/api/${config.apiVersion}/products`, productsImportRoutes);
  // fotos y catalogo web ANTES de productsRoutes: /products/:id no debe
  // comerse /products/:id/fotos ni /products/catalogo-web.
  app.use(`/api/${config.apiVersion}/products`, productsFotosRoutes);
  app.use(`/api/${config.apiVersion}/products`, productsCatalogoWebRoutes);
  app.use(`/api/${config.apiVersion}/products`, productsRoutes);
  app.use(`/api/${config.apiVersion}/invoices`, invoicesRoutes);
  app.use(`/api/${config.apiVersion}/cfdi`, cfdiRoutes);
  app.use(`/api/${config.apiVersion}/cfdi-parser`, cfdiParserRoutes);
  app.use(`/api/${config.apiVersion}/sat-validator`, satValidatorRoutes);
  app.use(`/api/${config.apiVersion}/reports`, reportsRoutes);
  app.use(`/api/${config.apiVersion}/pac`, pacRoutes);
  app.use(`/api/${config.apiVersion}/catalogs`, catalogsRoutes);
  app.use(`/api/${config.apiVersion}/csf`, csfRoutes);
  // Mailer expone POST /invoices/:id/send-email — se monta en la raíz para
  // que la ruta llegue sin conflicto con el módulo de invoices.
  // OJO: un router montado en la RAÍZ ve TODO lo que entra a /api/v1. Su auth
  // tiene que ir ruta por ruta, nunca con router.use(authenticateToken), o
  // mata con 401 a todo lo que se monte después (pasó con el storefront).
  app.use(`/api/${config.apiVersion}`, mailerRoutes);
  app.use(`/api/${config.apiVersion}/payments`, paymentsRoutes);
  app.use(`/api/${config.apiVersion}/credit-notes`, creditNotesRoutes);
  app.use(`/api/${config.apiVersion}/archive`, archiveRoutes);
  app.use(`/api/${config.apiVersion}/team`, teamRoutes);
  app.use(`/api/${config.apiVersion}/contract`, contractsRoutes);
  app.use(`/api/${config.apiVersion}/admin/users`,     adminUsersRoutes);
  app.use(`/api/${config.apiVersion}/admin/companies`, adminCompaniesRoutes);
  app.use(`/api/${config.apiVersion}/admin/audit`,     adminAuditRoutes);
  app.use(`/api/${config.apiVersion}/admin/rendimiento`, adminRendimientoRoutes);
  app.use(`/api/${config.apiVersion}/admin/vigencias`, adminVigenciasRoutes);
  app.use(`/api/${config.apiVersion}/admin/billing`,   adminBillingRoutes);
  app.use(`/api/${config.apiVersion}/admin/facturacion`, adminFacturacionRoutes);
  app.use(`/api/${config.apiVersion}/admin/emisores`, adminEmisoresRoutes);
  app.use(`/api/${config.apiVersion}/admin/despachos`, adminDespachosRoutes);
  app.use(`/api/${config.apiVersion}/admin/satgo`, satgoRoutes);
  app.use(`/api/${config.apiVersion}/admin/prepaid`,   adminPrepaidRoutes);
  app.use(`/api/${config.apiVersion}/admin/timbres`,   adminTimbresRoutes);
  app.use(`/api/${config.apiVersion}/admin/normalizador`, adminNormalizadorRoutes);
  app.use(`/api/${config.apiVersion}/admin/promocion`, adminPromocionRoutes);
  app.use(`/api/${config.apiVersion}/admin/estimulos-combustibles`, adminEstimulosRoutes);
  app.use(`/api/${config.apiVersion}/manifest`,        manifestRoutes);
  app.use(`/api/${config.apiVersion}/pos`,             posRoutes);
  app.use(`/api/${config.apiVersion}/cfdi-import`,     cfdiImportRoutes);
  app.use(`/api/${config.apiVersion}/suppliers`,       suppliersRoutes);
  // ─── Carta Porte 3.1 + Super Lector XML ────────────────────────────
  app.use(`/api/${config.apiVersion}/carta-porte/lugares`, cartaPorteLugaresRoutes);
  app.use(`/api/${config.apiVersion}/carta-porte`,     cartaPorteCatalogosEmpresaRoutes);
  app.use(`/api/${config.apiVersion}/carta-porte/importar-xml`, cartaPorteImportarXmlRoutes);
  app.use(`/api/${config.apiVersion}/carta-porte/mercancias`, cartaPorteMercanciasRoutes);
  app.use(`/api/${config.apiVersion}/xml-super-import`, xmlSuperImportRoutes);
  app.use(`/api/${config.apiVersion}/carta-porte`,     cartaPorteCatalogsRoutes);
  app.use(`/api/${config.apiVersion}`,                 cartaPorteRoutes);
  // ─── Tipos de cambio (Banxico) ─────────────────────────────────────
  app.use(`/api/${config.apiVersion}/exchange-rates`,  exchangeRateRoutes);
  app.use(`/api/${config.apiVersion}/fx-difference`,   fxDifferenceRoutes);
  // ─── Inventarios, compras y tesorería (fusión ERP) ─────────────────
  app.use(`/api/${config.apiVersion}/warehouses`,      warehousesRoutes);
  // reports ANTES que inventoryRoutes: si no, /inventory/reports/* cae en
  // una ruta genérica del módulo inventory y nunca llega al reporte.
  app.use(`/api/${config.apiVersion}/inventory/reports`, inventoryReportsRoutes);
  app.use(`/api/${config.apiVersion}/inventory`,       inventoryRoutes);
  // Con el modulo exigido aqui: enseña costos y lo que cuesta la hora de la gente.
  /* Produccion es su propio modulo contratable (28/12/2026). Las respuestas
   * pasan por `ocultarCostosSinPermiso`: sin `produccion:costos` no viaja ni un
   * importe.
   *
   * UNIDADES SE QUEDA EN PRODUCTOS: vender por kilo y por caja no es fabricar,
   * y quien no contrata Produccion tambien necesita sus equivalencias. Tampoco
   * lleva el filtro: ahi no hay pesos, y su «peso» son gramos. */
  const costosVisibles = ocultarCostosSinPermiso();
  app.use(`/api/${config.apiVersion}/produccion/unidades`, ...gated('products'), produccionUnidadesRoutes);
  app.use(`/api/${config.apiVersion}/produccion/recetas`,  ...gated('produccion'), costosVisibles, produccionRecetasRoutes);
  app.use(`/api/${config.apiVersion}/produccion/recursos`, ...gated('produccion'), costosVisibles, produccionRecursosRoutes);
  app.use(`/api/${config.apiVersion}/produccion/ordenes`,  ...gated('produccion'), costosVisibles, produccionOrdenesRoutes);
  app.use(`/api/${config.apiVersion}/produccion/mano-obra`, ...gated('produccion'), costosVisibles, produccionManoObraRoutes);
  app.use(`/api/${config.apiVersion}/produccion/contabilidad`, ...gated('produccion'), costosVisibles, produccionContabilidadRoutes);
  app.use(`/api/${config.apiVersion}/purchase-orders`, purchasingRoutes);
  app.use(`/api/${config.apiVersion}/suministros`,     ...gated('purchasing'), suministrosRoutes);
  app.use(`/api/${config.apiVersion}/treasury`,        treasuryRoutes);
  app.use(`/api/${config.apiVersion}/auditoria`,       ...gated('auditoria'), auditoriaRoutes);
  app.use(`/api/${config.apiVersion}/presencia`,       presenciaRoutes);
  app.use(`/api/${config.apiVersion}/mensajes`,        mensajesRoutes);
  app.use(`/api/${config.apiVersion}/sat-descarga`,    ...gated('auditoria'), satDescargaRoutes);
  app.use(`/api/${config.apiVersion}/physical-counts`, physicalCountRoutes);
  app.use(`/api/${config.apiVersion}/nomina`,          ...gated('nomina'), nominaRoutes);
  app.use(`/api/${config.apiVersion}/checador`,        ...gated('checador'), checadorRoutes);
  app.use(`/api/${config.apiVersion}/ecommerce`,       ...gated('ecommerce'), ecommerceRoutes);
  // Storefront PÚBLICO (la tienda del comprador): SIN login, acotado por slug.
  app.use(`/api/${config.apiVersion}/storefront`,      storefrontRoutes);
  app.use(`/api/${config.apiVersion}/accounting`,      ...gated('contabilidad'), accountingRoutes);
  app.use(`/api/${config.apiVersion}/satgo/consultas`, ...gated('contabilidad'), satgoConsultasRoutes);
  app.use(`/api/${config.apiVersion}/pld`,             ...gated('contabilidad'), pldRoutes);
  app.use(`/api/${config.apiVersion}/autofactura`,     ...gated('invoices'), autofacturaRoutes);
  app.use(`/api/${config.apiVersion}/cotizaciones`,    ...gated('invoices'), cotizacionesRoutes);
  // Catalogo web PUBLICO (el enlace que la empresa reparte): SIN login, por slug.
  // No va gated: quien lo abre no tiene sesion ni empresa, y el slug es el que
  // dice de que empresa es el catalogo.
  app.use(`/api/${config.apiVersion}/catalogo-web`,    catalogoWebRoutes);
  // app.use(`/api/${config.apiVersion}/payments`, paymentRoutes);
  // app.use(`/api/${config.apiVersion}/reports`, reportRoutes);

  // Error handling middleware (must be last)
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export default createApp;
