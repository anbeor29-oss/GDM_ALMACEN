/**
 * /produccion/recursos — centros de costo, recursos, tarifas y energia.
 *
 *  Lecturas: quien tenga el modulo Produccion; lo que es pesos (tarifas,
 *  depreciacion, absorcion, facturas de energia, conciliacion) pide ademas
 *  `produccion:costos`, para leer y para escribir: no se captura una tarifa
 *  que no se puede ver, y la de una persona es su sueldo.
 *  Escrituras de catalogo: `produccion:catalogos`. Una tarifa por hora o un factor de carga mal
 *  capturado no se nota: el costo sale plausible y equivocado, y el error llega
 *  al margen de todo lo que se fabrique con esa maquina.
 */

import { Router, Request, Response } from 'express';
import { authenticateToken, requireCapability } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import { audit } from '../admin/admin.middleware';
import {
  centrosDe, guardarCentro, borrarCentro,
  recursosDe, guardarRecurso, borrarRecurso, depreciacionSugerida, ligarEmpleado, empleadosParaLigar,
  tarifasDe, guardarTarifa, absorcionDe,
  fuentesDe, guardarFuente, guardarTarifaEnergia, compararFuentesDe,
  consumosDe, guardarConsumo, borrarConsumo,
  conciliacionDe, decidirConciliacion,
  consumoEnergiaDe, guardarConsumoEnergia, borrarConsumoEnergia,
  estimar, repartir, costoHerramienta,
  REFERENCIAS_FUENTE,
} from './recursos.service';

const router = Router();
router.use(authenticateToken);

function companyId(req: Request): string {
  if (!req.user?.companyId) throw new ValidationError('Company ID is required');
  return req.user.companyId;
}

function anioDe(req: Request): number {
  const anio = Number(req.query.anio || req.body?.anio);
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) {
    throw new ValidationError('Hace falta el año.');
  }
  return anio;
}

function mes(req: Request): { anio: number; mes: number } {
  const anio = anioDe(req);
  const m = Number(req.query.mes || req.body?.mes);
  if (!Number.isInteger(m) || m < 1 || m > 12) {
    throw new ValidationError('Hace falta el mes, del 1 al 12.');
  }
  return { anio, mes: m };
}

// ===========================================================================
// CENTROS DE COSTO
// ===========================================================================

router.get('/centros', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await centrosDe(companyId(req)) });
}));

router.post('/centros', requireCapability('produccion:catalogos'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await guardarCentro(companyId(req), req.user?.userId, req.body);
    audit(req, {
      action: r.creado ? 'PRODUCCION_CENTRO_CREAR' : 'PRODUCCION_CENTRO_EDITAR',
      targetKind: 'centro_costo', targetId: r.id,
      payload: { codigo: req.body?.codigo, tipo: req.body?.tipo },
    });
    res.json({ success: true, data: r });
  }));

router.delete('/centros/:id', requireCapability('produccion:catalogos'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await borrarCentro(companyId(req), req.params.id);
    audit(req, {
      action: 'PRODUCCION_CENTRO_BORRAR',
      targetKind: 'centro_costo', targetId: req.params.id,
    });
    res.json({ success: true, data: r });
  }));

// ===========================================================================
// RECURSOS
// ===========================================================================

router.get('/', asyncHandler(async (req: Request, res: Response) => {
  const centro = typeof req.query.centroId === 'string' ? req.query.centroId : undefined;
  res.json({ success: true, data: await recursosDe(companyId(req), centro) });
}));

/** Para ligar una persona a su trabajador de nomina. Pide producto:manage:
 *  no es la lista de nomina, pero dice quien trabaja aqui. */
router.get('/empleados', requireCapability('produccion:catalogos'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await empleadosParaLigar(companyId(req)) });
  }));

router.put('/:id/empleado', requireCapability('produccion:catalogos'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await ligarEmpleado(companyId(req), req.params.id, req.body?.empleadoId || null);
    audit(req, {
      action: 'PRODUCCION_RECURSO_LIGA_EMPLEADO',
      targetKind: 'recurso', targetId: req.params.id,
      payload: { empleadoId: r.empleadoId },
    });
    res.json({ success: true, data: r });
  }));

router.post('/', requireCapability('produccion:catalogos'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await guardarRecurso(companyId(req), req.user?.userId, req.body);
    audit(req, {
      action: r.creado ? 'PRODUCCION_RECURSO_CREAR' : 'PRODUCCION_RECURSO_EDITAR',
      targetKind: 'recurso', targetId: r.id,
      payload: { codigo: req.body?.codigo, tipo: req.body?.tipo,
                 horasNormalesMes: req.body?.horasNormalesMes },
    });
    res.json({ success: true, data: r });
  }));

router.delete('/:id', requireCapability('produccion:catalogos'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await borrarRecurso(companyId(req), req.params.id);
    audit(req, {
      action: 'PRODUCCION_RECURSO_BORRAR',
      targetKind: 'recurso', targetId: req.params.id,
    });
    res.json({ success: true, data: r });
  }));

/** Lo que la depreciacion del activo ligado aporta por hora. Se SUGIERE. */
router.get('/:id/depreciacion', requireCapability('produccion:costos'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await depreciacionSugerida(companyId(req), req.params.id) });
}));

// ===========================================================================
// TARIFAS
// ===========================================================================

router.get('/:id/tarifas', requireCapability('produccion:costos'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await tarifasDe(companyId(req), req.params.id) });
}));

router.post('/:id/tarifas', requireCapability('produccion:costos'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await guardarTarifa(companyId(req), req.user?.userId, req.params.id, req.body);
    audit(req, {
      action: 'PRODUCCION_TARIFA_GUARDAR',
      targetKind: 'recurso', targetId: req.params.id,
      payload: {
        total: r.calculada.total,
        reemplazo: r.reemplazo,
        fueCorreccion: r.fueCorreccion,
      },
    });
    res.json({ success: true, data: r });
  }));

/** Lo que absorbio y lo que se quedo sin absorber (garantia G3). */
router.get('/:id/absorcion', requireCapability('produccion:costos'), asyncHandler(async (req: Request, res: Response) => {
  const horas = String(req.query.horas || '0');
  if (!/^\d+(\.\d+)?$/.test(horas)) {
    throw new ValidationError('Las horas reales van como número.');
  }
  res.json({ success: true, data: await absorcionDe(companyId(req), req.params.id, horas) });
}));

// ===========================================================================
// FUENTES DE ENERGIA
// ===========================================================================

/** Valores fisicos de referencia para dar de alta una fuente. SE SUGIEREN. */
router.get('/energia/referencias', asyncHandler(async (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: {
      fuentes: REFERENCIAS_FUENTE,
      aviso: 'Son valores de REFERENCIA. La mezcla del gas LP cambia con la '
           + 'estación y la humedad de la leña lo cambia todo: confirma la '
           + 'densidad y el poder calorífico con tu proveedor antes de costear con ellos.',
    },
  });
}));

router.get('/energia/fuentes', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await fuentesDe(companyId(req)) });
}));

router.post('/energia/fuentes', requireCapability('produccion:catalogos'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await guardarFuente(companyId(req), req.user?.userId, req.body);
    audit(req, {
      action: r.creado ? 'PRODUCCION_FUENTE_CREAR' : 'PRODUCCION_FUENTE_EDITAR',
      targetKind: 'fuente_energia', targetId: r.id,
      payload: { codigo: req.body?.codigo, tipo: req.body?.tipo },
    });
    res.json({ success: true, data: r });
  }));

router.post('/energia/fuentes/:id/tarifa', requireCapability('produccion:costos'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await guardarTarifaEnergia(
      companyId(req), req.user?.userId, req.params.id, req.body);
    audit(req, {
      action: 'PRODUCCION_ENERGIA_TARIFA_GUARDAR',
      targetKind: 'fuente_energia', targetId: req.params.id,
      payload: { precio: req.body?.precioUnidad, demanda: req.body?.cargoDemandaKw,
                 provisional: req.body?.provisional === true },
    });
    res.json({ success: true, data: r });
  }));

/** Las fuentes comparadas por lo que cuesta su kWh. */
router.get('/energia/comparar', requireCapability('produccion:costos'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await compararFuentesDe(companyId(req)) });
}));

// ===========================================================================
// FACTURAS
// ===========================================================================

router.get('/energia/consumos', requireCapability('produccion:costos'), asyncHandler(async (req: Request, res: Response) => {
  const fuente = typeof req.query.fuenteId === 'string' ? req.query.fuenteId : undefined;
  const anio = req.query.anio ? anioDe(req) : undefined;
  res.json({ success: true, data: await consumosDe(companyId(req), fuente, anio) });
}));

router.post('/energia/consumos', requireCapability('produccion:costos'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await guardarConsumo(companyId(req), req.user?.userId, req.body);
    audit(req, {
      action: 'PRODUCCION_ENERGIA_FACTURA_CAPTURAR',
      targetKind: 'energia_consumo', targetId: r.id,
      payload: { periodo: `${req.body?.periodoDesde} a ${req.body?.periodoHasta}`,
                 cantidad: req.body?.cantidad, folio: req.body?.folio },
    });
    res.json({ success: true, data: r });
  }));

router.delete('/energia/consumos/:id', requireCapability('produccion:costos'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await borrarConsumo(companyId(req), req.params.id);
    audit(req, {
      action: 'PRODUCCION_ENERGIA_FACTURA_BORRAR',
      targetKind: 'energia_consumo', targetId: req.params.id,
    });
    res.json({ success: true, data: r });
  }));

// ===========================================================================
// CONCILIACION
// ===========================================================================

router.get('/energia/fuentes/:id/conciliacion', requireCapability('produccion:costos'),
  asyncHandler(async (req: Request, res: Response) => {
    const { anio, mes: m } = mes(req);
    res.json({
      success: true,
      data: await conciliacionDe(companyId(req), req.params.id, anio, m),
    });
  }));

/**
 * Guarda COMO se parte la diferencia. Con nombre y fecha.
 *
 * El motor nunca reparte solo (garantia G12): un 26% repartido a ciegas infla
 * el costo de todo lo que se fabrico ese mes, y la parte de oficina no puede
 * entrar al inventario por mas que se quiera (G13).
 */
router.post('/energia/fuentes/:id/conciliacion', requireCapability('produccion:costos'),
  asyncHandler(async (req: Request, res: Response) => {
    const { anio, mes: m } = mes(req);
    const r = await decidirConciliacion(
      companyId(req), req.user?.userId, req.params.id, anio, m, req.body);
    audit(req, {
      action: 'PRODUCCION_ENERGIA_CONCILIAR',
      targetKind: 'fuente_energia', targetId: req.params.id,
      payload: {
        periodo: `${String(m).padStart(2, '0')}/${anio}`,
        aIndirectos: req.body?.aIndirectos,
        aGasto: req.body?.aGasto,
        aOciosa: req.body?.aOciosa,
      },
    });
    res.json({ success: true, data: r });
  }));

// ===========================================================================
// QUE FUENTE USA CADA RECURSO
// ===========================================================================

router.get('/:id/energia', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await consumoEnergiaDe(companyId(req), req.params.id) });
}));

router.post('/:id/energia', requireCapability('produccion:catalogos'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await guardarConsumoEnergia(companyId(req), req.params.id, req.body);
    audit(req, {
      action: 'PRODUCCION_RECURSO_ENERGIA_GUARDAR',
      targetKind: 'recurso', targetId: req.params.id,
      payload: { fuenteId: req.body?.fuenteId, consumo: req.body?.consumo,
                 base: req.body?.base },
    });
    res.json({ success: true, data: r });
  }));

router.delete('/energia/recurso-consumo/:id', requireCapability('produccion:catalogos'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await borrarConsumoEnergia(companyId(req), req.params.id);
    audit(req, {
      action: 'PRODUCCION_RECURSO_ENERGIA_BORRAR',
      targetKind: 'recurso_consumo_energia', targetId: req.params.id,
    });
    res.json({ success: true, data: r });
  }));

// ===========================================================================
// CALCULADORAS: no guardan nada, sirven para probar antes de capturar
// ===========================================================================

/** Los dos metodos de estimar, para ver la diferencia antes de elegir. */
router.post('/energia/estimar', asyncHandler(async (req: Request, res: Response) => {
  const metodo = req.body?.metodo;
  if (metodo !== 'PLACA' && metodo !== 'ESPECIFICO') {
    throw new ValidationError('El método va en PLACA o ESPECIFICO.');
  }
  res.json({ success: true, data: estimar({ ...req.body, metodo }) });
}));

/** El reparto de una factura, con y sin separar la demanda. */
router.post('/energia/repartir', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: repartir(req.body) });
}));

/** Lo que cuesta una pieza de herramienta que se gasta por uso. */
router.post('/herramienta', asyncHandler(async (req: Request, res: Response) => {
  const { costo, vidaUtilPiezas } = req.body || {};
  if (!costo || !vidaUtilPiezas) {
    throw new ValidationError('Hacen falta el costo y la vida útil en piezas.');
  }
  res.json({
    success: true,
    data: {
      costoPorPieza: costoHerramienta(String(costo), String(vidaUtilPiezas)),
      explicacion: `$${costo} entre ${vidaUtilPiezas} piezas`,
    },
  });
}));

export default router;
