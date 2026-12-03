/**
 * ¿Un CFDI ya está contabilizado, venga de donde venga? (predicado SQL reutilizable)
 *
 * Un comprobante puede tener póliza por TRES vías, y el motor histórico sólo miraba la
 * primera —por eso re-codificaba lo que ya venía en un respaldo y lo marcaba como
 * «pendiente de clasificar»—:
 *   1) `journal_entries.origen_uuid = uuid`   → la que pone el propio motor de NEXO.
 *   2) `journal_lines.uuid_cfdi = uuid`        → pólizas manuales o importadas que
 *      etiquetan el renglón. Se EXCLUYEN las de banco (`origen='BANCO'`): un pago
 *      conciliado etiqueta el CFDI pero NO asienta el documento (su pasivo/ingreso),
 *      así que ésa no cuenta como «ya contabilizada la factura».
 *   3) `journal_entry_cfdi.uuid = uuid`        → el ligado de los respaldos de Contalink
 *      (su `origen_uuid` es `CTLK:<hash>`, NUNCA el UUID del CFDI).
 *
 * Documento NEXO_Requerimientos_Recuperacion §1 y §2: una factura ya contabilizada en el
 * respaldo NO debe volver a codificarse ni aparecer como pendiente de clasificar. Este
 * predicado es la definición ÚNICA de «ya contabilizado» que usan el motor de pólizas,
 * el diagnóstico de cuadre y el aviso de «productos sin clasificar».
 *
 * `alias` = el alias de la tabla `cfdi_recibidos` en la consulta (se usan `.company_id`
 * y `.uuid`). Devuelve un predicado booleano entre paréntesis, listo para intercalar.
 */
export function cfdiYaContabilizado(alias = 'c'): string {
  const a = alias;
  return `(
    EXISTS (SELECT 1 FROM journal_entries e
             WHERE e.company_id=${a}.company_id AND e.origen_uuid=${a}.uuid)
    OR EXISTS (SELECT 1 FROM journal_lines jl
                 JOIN journal_entries je ON je.id=jl.entry_id
                WHERE je.company_id=${a}.company_id AND jl.uuid_cfdi=${a}.uuid
                  AND je.origen <> 'BANCO')
    OR EXISTS (SELECT 1 FROM journal_entry_cfdi jec
                WHERE jec.company_id=${a}.company_id AND jec.uuid=${a}.uuid)
  )`;
}

/**
 * ¿Esta PÓLIZA es de este CFDI? Las mismas tres vías, vistas desde la póliza.
 *
 * `cfdiYaContabilizado` contesta «¿este CFDI tiene póliza?»; ésta contesta «¿qué
 * pólizas son de este CFDI?». Son la misma regla mirada al revés, y por no tenerla
 * escrita de este lado cada consulta que la necesitaba se la copiaba —y la copia
 * salió mal: filtraba `journal_lines.company_id`, columna que NO EXISTE—.
 *
 * Esa columna ausente es peor que un error: el nombre sin calificar se escapa al
 * ámbito de afuera. Con una sola tabla que tenga `company_id` ahí, resuelve a la
 * de afuera y la condición queda siempre cierta (se veía bien y no filtraba
 * nada); con dos, Postgres tira *column reference «company_id» is ambiguous* y la
 * consulta revienta.
 *
 * Aquí NO hace falta company_id: la póliza ya viene acotada a la empresa por el
 * WHERE de afuera, y `jl.entry_id = e.id` hereda ese acotamiento.
 *
 * `comparacion` es el lado derecho CON su operador —`= $2`, `= ANY($2::text[])`—
 * para que sirva igual con un uuid que con una lista.
 */
export function polizaDeCfdi(e = 'e', comparacion = '= $2'): string {
  return `(
    ${e}.origen_uuid ${comparacion}
    OR EXISTS (SELECT 1 FROM journal_lines jl
                WHERE jl.entry_id = ${e}.id AND jl.uuid_cfdi ${comparacion})
    OR EXISTS (SELECT 1 FROM journal_entry_cfdi jec
                WHERE jec.entry_id = ${e}.id AND jec.uuid ${comparacion})
  )`;
}

/** La negación: el CFDI AÚN no tiene póliza por ninguna vía. */
export function cfdiSinPoliza(alias = 'c'): string {
  return `NOT ${cfdiYaContabilizado(alias)}`;
}
