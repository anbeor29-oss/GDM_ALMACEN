/**
 * «¿Qué pólizas son de este CFDI?» — la regla, y la columna que no existe.
 *
 * `journal_lines` NO tiene `company_id`: sólo `entry_id`, y la empresa se hereda
 * de la póliza. Varias consultas filtraban igual por `journal_lines.company_id`,
 * y eso es peor que un error de escritura:
 *
 *   - Un nombre sin calificar que no existe en la tabla de adentro NO falla: se
 *     ESCAPA al ámbito de afuera. Si allá hay UNA sola tabla con `company_id`,
 *     resuelve a ésa y la condición queda siempre cierta —la consulta corre, se
 *     ve correcta y no filtra nada—.
 *   - Si afuera hay DOS, Postgres tira
 *     «column reference "company_id" is ambiguous» y revienta en producción.
 *
 * Las dos cosas pasaron: lo segundo tumbó el diagnóstico del IVA atorado en el
 * shell de Render, y lo primero llevaba tiempo escondido en `asientoPorUuid`.
 *
 * La regla vive ahora en un solo lugar y no necesita company_id: la póliza ya
 * viene acotada a la empresa por el WHERE de afuera, y `jl.entry_id = e.id`
 * hereda ese acotamiento.
 */
import { polizaDeCfdi, cfdiYaContabilizado } from './cfdi-contabilizado';

describe('polizaDeCfdi', () => {
  it('NO filtra por journal_lines.company_id (esa columna no existe)', () => {
    const sql = polizaDeCfdi('e', '= $2');
    expect(sql).not.toMatch(/company_id/);
  });

  it('acota por la póliza, que es de donde cuelga el renglón', () => {
    const sql = polizaDeCfdi('e', '= $2');
    expect(sql).toContain('jl.entry_id = e.id');
    expect(sql).toContain('jec.entry_id = e.id');
  });

  it('cubre las TRES vías', () => {
    const sql = polizaDeCfdi('e', '= $2');
    expect(sql).toContain('e.origen_uuid = $2');          // 1) la que pone NEXO
    expect(sql).toContain('jl.uuid_cfdi = $2');           // 2) renglón etiquetado
    expect(sql).toContain('jec.uuid = $2');               // 3) enlace del respaldo
  });

  it('sirve igual con un uuid que con una lista', () => {
    // `asientoPorUuid` busca la factura Y los complementos que la amparan.
    const sql = polizaDeCfdi('e', '= ANY($2::text[])');
    expect(sql).toContain('e.origen_uuid = ANY($2::text[])');
    expect(sql).toContain('jl.uuid_cfdi = ANY($2::text[])');
    expect(sql).toContain('jec.uuid = ANY($2::text[])');
  });

  it('respeta el alias que se le pase', () => {
    expect(polizaDeCfdi('x', '= $1')).toContain('x.origen_uuid = $1');
    expect(polizaDeCfdi('x', '= $1')).toContain('jl.entry_id = x.id');
  });
});

describe('cfdiYaContabilizado (el mismo asunto, del otro lado)', () => {
  it('sí lleva company_id, pero de la PÓLIZA, no del renglón', () => {
    const sql = cfdiYaContabilizado('c');
    // El renglón se une a su póliza y la empresa sale de ahí.
    expect(sql).toContain('JOIN journal_entries je ON je.id=jl.entry_id');
    expect(sql).toContain('je.company_id=c.company_id');
    expect(sql).not.toMatch(/jl\.company_id/);
  });
});
