/**
 * Cuentas prediales de la empresa — los inmuebles que renta, para elegirlos al
 * facturar (Concepto/CuentaPredial del CFDI 4.0) en vez de teclearlos cada mes.
 *
 * Se llenan de dos maneras: con el «+» de la factura (número + descripción), y
 * solas, cada vez que se guarda una factura con un predial que no estaba
 * (invoices.service → recordarPrediales).
 */
import { query } from '../../config/database';
import { ValidationError } from '../../middleware/errorHandler';
import { normalizarCuentaPredial } from './invoices.service';

export interface CuentaPredial {
  id: string;
  numero: string;
  descripcion: string | null;
}

export async function listar(companyId: string): Promise<CuentaPredial[]> {
  const r = await query<CuentaPredial>(
    `SELECT id, numero, descripcion
       FROM cuentas_prediales
      WHERE company_id = $1 AND activo
      ORDER BY COALESCE(descripcion, ''), numero`,
    [companyId]
  );
  return r.rows;
}

/** Da de alta (o pone al día la descripción de) una cuenta predial. */
export async function guardar(
  companyId: string, datos: { numero?: unknown; descripcion?: unknown },
): Promise<CuentaPredial> {
  const numero = normalizarCuentaPredial(datos.numero);
  if (!numero) throw new ValidationError('Escribe el número de cuenta predial.');
  const descripcion = String(datos.descripcion ?? '').trim().toUpperCase().slice(0, 200) || null;
  const r = await query<CuentaPredial>(
    `INSERT INTO cuentas_prediales (company_id, numero, descripcion)
     VALUES ($1, $2, $3)
     ON CONFLICT (company_id, numero) DO UPDATE
        SET descripcion = COALESCE(EXCLUDED.descripcion, cuentas_prediales.descripcion),
            activo = TRUE, updated_at = NOW()
     RETURNING id, numero, descripcion`,
    [companyId, numero, descripcion]
  );
  return r.rows[0];
}
