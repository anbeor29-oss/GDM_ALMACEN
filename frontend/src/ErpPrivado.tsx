/**
 * ErpPrivado — TODO el ERP de escritorio (bajo el Layout), en un módulo que se
 * carga PEREZOSO (lazy) desde App.
 *
 * POR QUÉ EXISTE
 * El checador corre en tabletas/celulares modestos, y cargar todo el ERP (~2 MB
 * de JS) sólo para pintar el kiosco era pesado. Al mover el ERP aquí, el kiosco
 * y las pantallas del checador ya no lo arrastran: sólo se descarga este pedazo
 * cuando alguien entra al ERP de verdad.
 *
 * Los guards (ProtectedRoute, ModuleRoute, …) siguen viviendo en App y se
 * importan de ahí, para no duplicarlos.
 */
import { Routes, Route, Navigate } from 'react-router-dom';
import { ProtectedRoute, ModuleRoute, CompanyOnlyRoute, CompanyAdminRoute, SuperAdminRoute } from './App';

import { Layout } from '@/components/Layout';
import { DashboardPage } from '@/pages/Dashboard';
import { InvoicesPage } from '@/pages/Invoices';
import { NewInvoicePage } from '@/pages/NewInvoice';
import { CustomersPage } from '@/pages/Customers';
import { ProductsPage } from '@/pages/Products';
import { ReportsPage } from '@/pages/Reports';
import { CobranzaDetalladaPage } from '@/pages/CobranzaDetallada';
import { CreditNotesPage } from '@/pages/CreditNotes';
import PaymentsPage from '@/pages/Payments';
import { AdminPackagesPage } from '@/pages/AdminPackages';
import { AdminTimbresPage } from '@/pages/AdminTimbres';
import AdminNormalizadorPage from '@/pages/AdminNormalizador';
import AdminVigenciasPage from '@/pages/AdminVigencias';
import AdminEstimulosPage from '@/pages/AdminEstimulos';
import { AdminUsersPage }    from '@/pages/AdminUsers';
import { AdminCompaniesPage } from '@/pages/AdminCompanies';
import { AdminFacturacionPage } from '@/pages/AdminFacturacion';
import { AdminEmisoresPage } from '@/pages/AdminEmisores';
import { AdminDespachosPage } from '@/pages/AdminDespachos';
import { EcommerceHubPage } from '@/pages/ecommerce/EcommerceHub';
import { TiendasPage } from '@/pages/ecommerce/Tiendas';
import { ProductosEcPage } from '@/pages/ecommerce/Productos';
import { InventarioEcPage } from '@/pages/ecommerce/Inventario';
import { CatalogoWebPage } from '@/pages/ecommerce/CatalogoWeb';
import { PedidosEcPage } from '@/pages/ecommerce/Pedidos';
import { CuponesEcPage } from '@/pages/ecommerce/Cupones';
import { CompradoresEcPage } from '@/pages/ecommerce/Compradores';
import { ReportesEcPage } from '@/pages/ecommerce/ReportesEc';
import { ClientesEcPage } from '@/pages/ecommerce/ClientesEc';
import { EmisorEcPage } from '@/pages/ecommerce/EmisorEc';
import { AdminSatgoPage } from '@/pages/AdminSatgo';
import { AdminRendimientoPage } from '@/pages/AdminRendimiento';
import { AdminDemosPage } from '@/pages/AdminDemos';
import { AdminPromocionPage } from '@/pages/AdminPromocion';
import AdminAccesosPage from '@/pages/AdminAccesos';
import { ImportXMLWizardPage } from '@/pages/ImportXMLWizard';
import { SuppliersPage }      from '@/pages/Suppliers';
import { TeamPage }           from '@/pages/Team';
import { ContractPage }       from '@/pages/Contract';
import { CartaPortePage }             from '@/pages/CartaPorte';
import { CartaPorteFormPage }         from '@/pages/CartaPorteForm';
import { CartaPorteLugaresPage }      from '@/pages/CartaPorteLugares';
import { CartaPorteVehiculosPage }    from '@/pages/CartaPorteVehiculos';
import { CartaPorteAseguradorasPage } from '@/pages/CartaPorteAseguradoras';
import { CartaPorteOperadoresPage }   from '@/pages/CartaPorteOperadores';
import { CartaPorteImportarXmlPage }  from '@/pages/CartaPorteImportarXml';
import { CartaPorteMercanciasPage }   from '@/pages/CartaPorteMercancias';
import { TiposDeCambioPage }          from '@/pages/TiposDeCambio';
import { DiferenciaCambiariaPage }    from '@/pages/DiferenciaCambiaria';
import { WarehousesPage }             from '@/pages/Warehouses';
import { ComprasXMLPage }             from '@/pages/ComprasXML';
import { InventoryPage }              from '@/pages/Inventory';
import { PurchaseOrdersPage }         from '@/pages/PurchaseOrders';
import { PointOfSalePage }            from '@/pages/PointOfSale';
import { TreasuryPage }               from '@/pages/Treasury';
import { AuditoriaPage }              from '@/pages/Auditoria';
import { XmlDelSatPage }             from '@/pages/XmlDelSat';
import { MensajesPage }               from '@/pages/Mensajes';
import { NominaDashboardPage }        from '@/pages/nomina/NominaDashboard';
import { EmpleadosPage }              from '@/pages/nomina/Empleados';
import { NominaParametrosPage }       from '@/pages/nomina/NominaParametros';
import { NominaGuard }                from '@/pages/nomina/NominaGuard';
import { NominaCalculoPage } from '@/pages/nomina/NominaCalculo';
import { NominaCFDIPage } from '@/pages/nomina/NominaCFDI';
import { RevisionNominaPage } from '@/pages/nomina/RevisionNomina';
import { NominaReportesPage } from '@/pages/nomina/NominaReportes';
import { NominaImportarPage } from '@/pages/nomina/NominaImportar';
import { ImportarRespaldoNominaPage } from '@/pages/nomina/ImportarRespaldoNomina';
import { ChecadorPage } from '@/pages/nomina/Checador';
import { MotorImssIdsePage } from '@/pages/nomina/MotorImssIdse';
import { SuaImportacionPage } from '@/pages/nomina/SuaImportacion';
import { CatalogoCuentasPage } from '@/pages/contabilidad/CatalogoCuentas';
import { AsignacionCuentasPage } from '@/pages/contabilidad/AsignacionCuentas';
import { ConciliacionContablePage } from '@/pages/contabilidad/ConciliacionContable';
import { AuxiliarCuentasPage } from '@/pages/contabilidad/AuxiliarCuentas';
import { CierreCuadrePage } from '@/pages/contabilidad/CierreCuadre';
import { ReportesEspecialesPage } from '@/pages/contabilidad/ReportesEspeciales';
import { ReportesFiscalesPage } from '@/pages/contabilidad/ReportesFiscales';
import { PolizaManualPage } from '@/pages/contabilidad/PolizaManual';
import { PolizasHubPage } from '@/pages/contabilidad/PolizasHub';
import { ActivoFijoPage } from '@/pages/contabilidad/ActivoFijo';
import { ImportarContpaqiPage } from '@/pages/contabilidad/ImportarContpaqi';
import { CfdiContabilidadPage } from '@/pages/contabilidad/CfdiContabilidad';
import { AntiduplicadosPage } from '@/pages/contabilidad/Antiduplicados';
import { AutofacturacionPage } from '@/pages/contabilidad/Autofacturacion';
import { CotizacionesPage } from '@/pages/Cotizaciones';
import { CatalogoWebAdminPage } from '@/pages/catalogo/CatalogoWebAdmin';
import { ClavesVentaRapidaPage } from '@/pages/productos/ClavesVentaRapida';
import { DescuentosNivelesPage } from '@/pages/productos/DescuentosNiveles';
import { UnidadesEquivalenciasPage } from '@/pages/productos/UnidadesEquivalencias';
import { RecetasPage } from '@/pages/productos/Recetas';
import { CentrosYRecursosPage } from '@/pages/productos/CentrosYRecursos';
import { EnergiaPage } from '@/pages/productos/Energia';
import { ManoObraCapacidadPage } from '@/pages/productos/ManoObraCapacidad';
import { ContabilidadProduccionPage } from '@/pages/productos/ContabilidadProduccion';
import { OrdenesProduccionPage } from '@/pages/productos/OrdenesProduccion';
import { PanelFiscalPage } from '@/pages/contabilidad/PanelFiscal';
import { PldPage } from '@/pages/contabilidad/PLD';
import { CedulasFiscalesPage } from '@/pages/contabilidad/CedulasFiscales';
import { ValidarCfdiPage } from '@/pages/contabilidad/ValidarCfdi';
import { CambioCuentaPage } from '@/pages/contabilidad/CambioCuenta';
import {
  BalanzaPage, SituacionFinancieraPage, ResultadoIntegralPage, EstadoResultadosPage,
  FlujoEfectivoPage, CambiosCapitalPage, RazonesPage,
} from '@/pages/contabilidad/Estados';
import { BalanceGeneralPage } from '@/pages/contabilidad/BalanceGeneral';
import { EstadoResultadosContablePage } from '@/pages/contabilidad/EstadoResultadosContable';
import { NifReportesPage, EstadosFinancierosPage } from '@/pages/contabilidad/ReportesHubs';
import { CuentasHubPage } from '@/pages/contabilidad/CuentasHub';
import { IndicadoresPage } from '@/pages/contabilidad/Indicadores';
import { PeriodosPage } from '@/pages/contabilidad/Periodos';
import { PhysicalCountPage }          from '@/pages/PhysicalCount';
import { KardexPage }                 from '@/pages/Kardex';
import { FaltantesPage }              from '@/pages/Faltantes';
import { SuperXMLImportPage }         from '@/pages/SuperXMLImport';
import { CompanyProfilePage }         from '@/pages/CompanyProfile';

export default function ErpPrivado() {
  return (
    <Routes>
      {/* Layout privado — bajo "/" */}
      <Route
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route path="dashboard"    element={<ModuleRoute module="dashboard"><DashboardPage /></ModuleRoute>} />
        <Route path="invoices"     element={<ModuleRoute module="invoices"><InvoicesPage /></ModuleRoute>} />
        <Route path="contabilidad/polizas"   element={<ModuleRoute module="contabilidad"><PolizasHubPage /></ModuleRoute>} />
        <Route path="invoices/new"       element={<ModuleRoute module="invoices"><NewInvoicePage /></ModuleRoute>} />
        <Route path="invoices/:id/edit"  element={<ModuleRoute module="invoices"><NewInvoicePage /></ModuleRoute>} />
        <Route path="credit-notes" element={<ModuleRoute module="credit_notes"><CreditNotesPage /></ModuleRoute>} />
        <Route path="payments" element={<ModuleRoute module="credit_notes"><PaymentsPage /></ModuleRoute>} />
        <Route path="customers"    element={<ModuleRoute module="customers"><CustomersPage /></ModuleRoute>} />
        <Route path="invoices/cobranza-detallada" element={<ModuleRoute module="invoices"><CobranzaDetalladaPage /></ModuleRoute>} />
        <Route path="reports"      element={<ModuleRoute module="reports"><ReportsPage /></ModuleRoute>} />
        <Route path="products" element={<ModuleRoute module="products"><ProductsPage /></ModuleRoute>} />
        <Route path="ecommerce" element={<ModuleRoute module="ecommerce"><EcommerceHubPage /></ModuleRoute>} />
        <Route path="ecommerce/tiendas" element={<ModuleRoute module="ecommerce"><TiendasPage /></ModuleRoute>} />
        <Route path="ecommerce/productos" element={<ModuleRoute module="ecommerce"><ProductosEcPage /></ModuleRoute>} />
        <Route path="ecommerce/inventario" element={<ModuleRoute module="ecommerce"><InventarioEcPage /></ModuleRoute>} />
        <Route path="ecommerce/catalogo" element={<ModuleRoute module="ecommerce"><CatalogoWebPage /></ModuleRoute>} />
        <Route path="ecommerce/pedidos" element={<ModuleRoute module="ecommerce"><PedidosEcPage /></ModuleRoute>} />
        <Route path="ecommerce/cupones" element={<ModuleRoute module="ecommerce"><CuponesEcPage /></ModuleRoute>} />
        <Route path="ecommerce/compradores" element={<ModuleRoute module="ecommerce"><CompradoresEcPage /></ModuleRoute>} />
        <Route path="ecommerce/reportes" element={<ModuleRoute module="ecommerce"><ReportesEcPage /></ModuleRoute>} />
        {/* Clientes y Emisor DENTRO del modulo: el inquilino de solo-ecommerce
            factura con CSD igual que cualquiera, pero su sidebar es unicamente
            la tienda, asi que no llegaba a /customers ni al modal del Emisor. */}
        <Route path="ecommerce/clientes" element={<ModuleRoute module="ecommerce"><ClientesEcPage /></ModuleRoute>} />
        <Route path="ecommerce/emisor" element={<ModuleRoute module="ecommerce"><EmisorEcPage /></ModuleRoute>} />
        <Route path="team" element={<CompanyOnlyRoute><CompanyAdminRoute><TeamPage /></CompanyAdminRoute></CompanyOnlyRoute>} />
        <Route path="contract" element={<CompanyOnlyRoute><CompanyAdminRoute><ModuleRoute module="dashboard"><ContractPage /></ModuleRoute></CompanyAdminRoute></CompanyOnlyRoute>} />
        <Route path="carta-porte"                     element={<ModuleRoute module="carta_porte"><CartaPortePage /></ModuleRoute>} />
        <Route path="invoices/:invoiceId/carta-porte" element={<ModuleRoute module="carta_porte"><CartaPorteFormPage /></ModuleRoute>} />
        <Route path="carta-porte/lugares"             element={<ModuleRoute module="carta_porte"><CartaPorteLugaresPage /></ModuleRoute>} />
        <Route path="carta-porte/vehiculos"           element={<ModuleRoute module="carta_porte"><CartaPorteVehiculosPage /></ModuleRoute>} />
        <Route path="carta-porte/aseguradoras"        element={<ModuleRoute module="carta_porte"><CartaPorteAseguradorasPage /></ModuleRoute>} />
        <Route path="carta-porte/operadores"          element={<ModuleRoute module="carta_porte"><CartaPorteOperadoresPage /></ModuleRoute>} />
        <Route path="carta-porte/importar-xml"        element={<ModuleRoute module="carta_porte"><CartaPorteImportarXmlPage /></ModuleRoute>} />
        <Route path="carta-porte/mercancias"          element={<ModuleRoute module="carta_porte"><CartaPorteMercanciasPage /></ModuleRoute>} />
        <Route path="carta-porte/lector-xml"          element={<ModuleRoute module="carta_porte"><SuperXMLImportPage soloCartaPorte /></ModuleRoute>} />
        <Route path="xml-super-import"                element={<ModuleRoute module="xml_reader"><SuperXMLImportPage /></ModuleRoute>} />
        <Route path="tipos-de-cambio"                 element={<ModuleRoute module="exchange_rates"><TiposDeCambioPage /></ModuleRoute>} />
        <Route path="diferencia-cambiaria"            element={<ModuleRoute module="exchange_rates"><DiferenciaCambiariaPage /></ModuleRoute>} />
        <Route path="warehouses"                      element={<ModuleRoute module="inventory"><WarehousesPage /></ModuleRoute>} />
        <Route path="inventory"                       element={<ModuleRoute module="inventory"><InventoryPage /></ModuleRoute>} />
        <Route path="physical-counts"                 element={<ModuleRoute module="inventory"><PhysicalCountPage /></ModuleRoute>} />
        <Route path="kardex"                          element={<ModuleRoute module="inventory"><KardexPage /></ModuleRoute>} />
        <Route path="faltantes"                       element={<ModuleRoute module="purchasing"><FaltantesPage /></ModuleRoute>} />
        <Route path="purchase-orders"                 element={<ModuleRoute module="purchasing"><PurchaseOrdersPage /></ModuleRoute>} />
        <Route path="compras/xml"                     element={<ModuleRoute module="purchasing"><ComprasXMLPage /></ModuleRoute>} />
        <Route path="suppliers"                       element={<ModuleRoute module="suppliers"><SuppliersPage /></ModuleRoute>} />
        <Route path="pos"                             element={<ModuleRoute module="pos"><PointOfSalePage /></ModuleRoute>} />
        <Route path="treasury"                        element={<ModuleRoute module="treasury"><TreasuryPage /></ModuleRoute>} />
        <Route path="auditoria"                       element={<ModuleRoute module="auditoria"><AuditoriaPage /></ModuleRoute>} />
        <Route path="xml-sat"                         element={<ModuleRoute module="auditoria"><XmlDelSatPage /></ModuleRoute>} />
        <Route path="xml-sat/recibidos"               element={<ModuleRoute module="auditoria"><XmlDelSatPage /></ModuleRoute>} />
        <Route path="xml-sat/emitidos"                element={<ModuleRoute module="auditoria"><XmlDelSatPage /></ModuleRoute>} />
        <Route path="xml-sat/calendario"              element={<ModuleRoute module="auditoria"><XmlDelSatPage /></ModuleRoute>} />
        <Route path="xml-sat/respaldo"                element={<ModuleRoute module="auditoria"><XmlDelSatPage /></ModuleRoute>} />
        <Route path="xml-sat/nomina-pf"               element={<ModuleRoute module="auditoria"><XmlDelSatPage /></ModuleRoute>} />
        <Route path="mensajes"                        element={<ModuleRoute module="mensajes"><MensajesPage /></ModuleRoute>} />
        <Route path="nomina"                          element={<ModuleRoute module="nomina"><NominaGuard><NominaDashboardPage /></NominaGuard></ModuleRoute>} />
        <Route path="nomina/empleados"                element={<ModuleRoute module="nomina"><NominaGuard><EmpleadosPage /></NominaGuard></ModuleRoute>} />
        <Route path="nomina/calculo"                  element={<ModuleRoute module="nomina"><NominaGuard><NominaCalculoPage /></NominaGuard></ModuleRoute>} />
        <Route path="nomina/cfdi"                     element={<ModuleRoute module="nomina"><NominaGuard><NominaCFDIPage /></NominaGuard></ModuleRoute>} />
        <Route path="nomina/revision"                 element={<ModuleRoute module="nomina"><NominaGuard><RevisionNominaPage /></NominaGuard></ModuleRoute>} />
        <Route path="nomina/imss"                     element={<ModuleRoute module="nomina"><NominaGuard><MotorImssIdsePage /></NominaGuard></ModuleRoute>} />
        <Route path="nomina/sua"                      element={<ModuleRoute module="nomina"><NominaGuard><SuaImportacionPage /></NominaGuard></ModuleRoute>} />
        <Route path="nomina/parametros"               element={<ModuleRoute module="nomina"><NominaParametrosPage /></ModuleRoute>} />
        <Route path="nomina/reportes"                 element={<ModuleRoute module="nomina"><NominaGuard><NominaReportesPage /></NominaGuard></ModuleRoute>} />
        <Route path="nomina/importar"                 element={<ModuleRoute module="nomina"><NominaGuard><NominaImportarPage /></NominaGuard></ModuleRoute>} />
        <Route path="nomina/importar-respaldo"        element={<ModuleRoute module="nomina"><NominaGuard><ImportarRespaldoNominaPage /></NominaGuard></ModuleRoute>} />
        <Route path="checador"                        element={<ModuleRoute module="nomina"><NominaGuard><ChecadorPage /></NominaGuard></ModuleRoute>} />
        <Route path="contabilidad/catalogo"           element={<ModuleRoute module="contabilidad"><CuentasHubPage /></ModuleRoute>} />
        <Route path="contabilidad/cuentas"            element={<ModuleRoute module="contabilidad"><CatalogoCuentasPage /></ModuleRoute>} />
        <Route path="contabilidad/asignacion"         element={<ModuleRoute module="contabilidad"><AsignacionCuentasPage /></ModuleRoute>} />
        <Route path="contabilidad/poliza-manual"      element={<ModuleRoute module="contabilidad"><PolizaManualPage /></ModuleRoute>} />
        <Route path="contabilidad/activo-fijo"        element={<ModuleRoute module="contabilidad"><ActivoFijoPage /></ModuleRoute>} />
        <Route path="contabilidad/importar-contpaqi"  element={<ModuleRoute module="contabilidad"><ImportarContpaqiPage /></ModuleRoute>} />
        <Route path="contabilidad/cfdi"               element={<ModuleRoute module="contabilidad"><CfdiContabilidadPage /></ModuleRoute>} />
        <Route path="invoices/cotizaciones"          element={<ModuleRoute module="invoices"><CotizacionesPage /></ModuleRoute>} />
        {/* El catálogo web: la configuración del enlace público y las fotos.
            Va bajo `products` —es el catálogo de productos— aunque lo que
            devuelva sean cotizaciones. La página pública es /c/:slug y vive
            fuera de aquí, sin login. */}
        <Route path="products/catalogo-web"          element={<ModuleRoute module="products"><CatalogoWebAdminPage /></ModuleRoute>} />
        <Route path="products/claves-sat"           element={<ModuleRoute module="products"><ClavesVentaRapidaPage /></ModuleRoute>} />
        <Route path="products/descuentos"           element={<ModuleRoute module="products"><DescuentosNivelesPage /></ModuleRoute>} />
        {/* PRODUCCIÓN. Tiene menú propio y por eso dirección propia: el grupo del
            menú sólo se abre solo si la ruta empieza igual que él. El permiso
            sigue siendo el de Productos. */}
        <Route path="produccion"                    element={<Navigate to="/produccion/ordenes" replace />} />
        <Route path="produccion/ordenes"            element={<ModuleRoute module="produccion"><OrdenesProduccionPage /></ModuleRoute>} />
        <Route path="produccion/recetas"            element={<ModuleRoute module="produccion"><RecetasPage /></ModuleRoute>} />
        <Route path="produccion/recursos"           element={<ModuleRoute module="produccion"><CentrosYRecursosPage /></ModuleRoute>} />
        <Route path="produccion/energia"            element={<ModuleRoute module="produccion"><EnergiaPage /></ModuleRoute>} />
        <Route path="produccion/mano-obra"          element={<ModuleRoute module="produccion"><ManoObraCapacidadPage /></ModuleRoute>} />
        <Route path="produccion/contabilidad"       element={<ModuleRoute module="produccion"><ContabilidadProduccionPage /></ModuleRoute>} />
        <Route path="produccion/unidades"           element={<ModuleRoute module="products"><UnidadesEquivalenciasPage /></ModuleRoute>} />
        {/* Nacieron colgadas de Productos. Quien guardó esas direcciones llega igual. */}
        <Route path="products/ordenes"              element={<Navigate to="/produccion/ordenes" replace />} />
        <Route path="products/recetas"              element={<Navigate to="/produccion/recetas" replace />} />
        <Route path="products/recursos"             element={<Navigate to="/produccion/recursos" replace />} />
        <Route path="products/energia"              element={<Navigate to="/produccion/energia" replace />} />
        <Route path="products/unidades"             element={<Navigate to="/produccion/unidades" replace />} />
        <Route path="invoices/autofactura"            element={<ModuleRoute module="invoices"><AutofacturacionPage /></ModuleRoute>} />
        <Route path="contabilidad/panel-fiscal"       element={<ModuleRoute module="contabilidad"><PanelFiscalPage /></ModuleRoute>} />
        <Route path="contabilidad/pld"                 element={<ModuleRoute module="contabilidad"><PldPage /></ModuleRoute>} />
        {/* El hub «Cumplimiento fiscal» se RETIRÓ: todo vive en el Panel fiscal. Las rutas viejas redirigen ahí. */}
        <Route path="contabilidad/servicios-sat"            element={<Navigate to="/contabilidad/panel-fiscal" replace />} />
        <Route path="contabilidad/cumplimiento-organismos"  element={<Navigate to="/contabilidad/panel-fiscal" replace />} />
        <Route path="contabilidad/opinion-cumplimiento"     element={<Navigate to="/contabilidad/panel-fiscal" replace />} />
        <Route path="contabilidad/cumplimiento-imss"        element={<Navigate to="/contabilidad/panel-fiscal" replace />} />
        <Route path="contabilidad/cumplimiento-infonavit"   element={<Navigate to="/contabilidad/panel-fiscal" replace />} />
        <Route path="contabilidad/validar-cfdi"       element={<ModuleRoute module="contabilidad"><ValidarCfdiPage /></ModuleRoute>} />
        <Route path="contabilidad/cedulas"            element={<ModuleRoute module="contabilidad"><CedulasFiscalesPage /></ModuleRoute>} />
        <Route path="contabilidad/cambio-cuenta"      element={<ModuleRoute module="contabilidad"><CambioCuentaPage /></ModuleRoute>} />
        <Route path="contabilidad/conciliacion"       element={<ModuleRoute module="contabilidad"><ConciliacionContablePage /></ModuleRoute>} />
        <Route path="contabilidad/auxiliar"           element={<ModuleRoute module="contabilidad"><AuxiliarCuentasPage /></ModuleRoute>} />
        <Route path="contabilidad/validacion"         element={<Navigate to="/contabilidad/cierre" replace />} />
        <Route path="contabilidad/reportes-especiales" element={<ModuleRoute module="contabilidad"><ReportesEspecialesPage /></ModuleRoute>} />
        <Route path="contabilidad/reportes-fiscales"  element={<ModuleRoute module="contabilidad"><ReportesFiscalesPage /></ModuleRoute>} />
        <Route path="contabilidad/periodos"           element={<ModuleRoute module="contabilidad"><PeriodosPage /></ModuleRoute>} />
        <Route path="contabilidad/cierre"             element={<ModuleRoute module="contabilidad"><CierreCuadrePage /></ModuleRoute>} />
        <Route path="contabilidad/antiduplicados" element={<ModuleRoute module="contabilidad"><AntiduplicadosPage /></ModuleRoute>} />
        <Route path="contabilidad/nif"                element={<ModuleRoute module="contabilidad"><NifReportesPage /></ModuleRoute>} />
        <Route path="contabilidad/estados-financieros" element={<ModuleRoute module="contabilidad"><EstadosFinancierosPage /></ModuleRoute>} />
        <Route path="contabilidad/indicadores"        element={<ModuleRoute module="contabilidad"><IndicadoresPage /></ModuleRoute>} />
        <Route path="contabilidad/balanza"            element={<ModuleRoute module="contabilidad"><BalanzaPage /></ModuleRoute>} />
        <Route path="contabilidad/situacion"          element={<ModuleRoute module="contabilidad"><SituacionFinancieraPage /></ModuleRoute>} />
        <Route path="contabilidad/balance-general"    element={<ModuleRoute module="contabilidad"><BalanceGeneralPage /></ModuleRoute>} />
        <Route path="contabilidad/estado-resultados-contable" element={<ModuleRoute module="contabilidad"><EstadoResultadosContablePage /></ModuleRoute>} />
        <Route path="contabilidad/resultados"         element={<ModuleRoute module="contabilidad"><ResultadoIntegralPage /></ModuleRoute>} />
        <Route path="contabilidad/estado-resultados"  element={<ModuleRoute module="contabilidad"><EstadoResultadosPage /></ModuleRoute>} />
        <Route path="contabilidad/flujo"              element={<ModuleRoute module="contabilidad"><FlujoEfectivoPage /></ModuleRoute>} />
        <Route path="contabilidad/capital"            element={<ModuleRoute module="contabilidad"><CambiosCapitalPage /></ModuleRoute>} />
        <Route path="contabilidad/razones"            element={<ModuleRoute module="contabilidad"><RazonesPage /></ModuleRoute>} />
        <Route path="company"                         element={<CompanyOnlyRoute><CompanyProfilePage /></CompanyOnlyRoute>} />

        {/* Plataforma — SOLO SUPER_ADMIN */}
        <Route path="admin/packages"  element={<SuperAdminRoute><AdminPackagesPage /></SuperAdminRoute>} />
        <Route path="admin/timbres"   element={<SuperAdminRoute><AdminTimbresPage /></SuperAdminRoute>} />
        <Route path="admin/normalizador" element={<SuperAdminRoute><AdminNormalizadorPage /></SuperAdminRoute>} />
        <Route path="admin/vigencias" element={<SuperAdminRoute><AdminVigenciasPage /></SuperAdminRoute>} />
        <Route path="admin/estimulos-combustibles" element={<SuperAdminRoute><AdminEstimulosPage /></SuperAdminRoute>} />
        <Route path="admin/facturacion" element={<SuperAdminRoute><AdminFacturacionPage /></SuperAdminRoute>} />
        <Route path="admin/emisores" element={<SuperAdminRoute><AdminEmisoresPage /></SuperAdminRoute>} />
        <Route path="admin/despachos" element={<SuperAdminRoute><AdminDespachosPage /></SuperAdminRoute>} />
        <Route path="admin/satgo" element={<SuperAdminRoute><AdminSatgoPage /></SuperAdminRoute>} />
        <Route path="admin/rendimiento" element={<SuperAdminRoute><AdminRendimientoPage /></SuperAdminRoute>} />
        <Route path="admin/demos" element={<SuperAdminRoute><AdminDemosPage /></SuperAdminRoute>} />
        {/* Prepago/paquetes y «facturación y consumo» se unieron a Facturación. */}
        <Route path="admin/billing"   element={<Navigate to="/admin/facturacion" replace />} />
        <Route path="admin/prepaid"   element={<Navigate to="/admin/facturacion" replace />} />
        <Route path="admin/promocion" element={<SuperAdminRoute><AdminPromocionPage /></SuperAdminRoute>} />
        <Route path="admin/accesos"   element={<SuperAdminRoute><AdminAccesosPage /></SuperAdminRoute>} />
        <Route path="admin/users"     element={<SuperAdminRoute><AdminUsersPage /></SuperAdminRoute>} />
        <Route path="admin/companies" element={<SuperAdminRoute><AdminCompaniesPage /></SuperAdminRoute>} />
        <Route path="import-xml"      element={<SuperAdminRoute><ImportXMLWizardPage /></SuperAdminRoute>} />
      </Route>

      {/* Cualquier URL desconocida → landing */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
