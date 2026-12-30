/**
 * LAS HORAS SE ESCRIBEN EN LA DE MEXICO.
 *
 * La base de Render corre en UTC. Un `TO_CHAR(o.created_at, …)` a secas escribe alla
 * seis horas adelante, y en la maquina de quien programa sale bien: no hay forma de
 * verlo en local (ERRORES #183). Por eso se vigila aqui.
 */
import fs from 'fs';
import path from 'path';

const servicios = fs.readdirSync(__dirname).filter((f) => f.endsWith('.service.ts'));
const lee = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');

describe('LAS HORAS DE PRODUCCION', () => {
  it('se revisan de verdad: hay marcas de tiempo convertidas', () => {
    expect(servicios.map(lee).join('\n').match(/TO_CHAR\(\$\{enMexico\('\w+\.\w+_at'\)\}/g)!.length)
      .toBeGreaterThanOrEqual(7);
  });

  it.each(servicios)('%s no escribe ninguna con la hora de la base', (f) => {
    expect(lee(f).match(/TO_CHAR\(\s*\w+\.\w+_at\b[^)]*\)/g) || []).toEqual([]);
  });

  it('y EL DIA en que arranca una orden o rige una receta es el de Mexico', () => {
    expect(lee('ordenes.service.ts')).toContain('COALESCE(fecha_inicio, ${HOY_MX})');
    expect(lee('recetas.service.ts')).toContain('vigente_desde = ${HOY_MX}');
  });

  it.each(servicios)('%s no pregunta a la base que dia es hoy', (f) => {
    expect(lee(f)).not.toContain('CURRENT_DATE');
  });

  /* La tabla trae `DEFAULT CURRENT_DATE`: callarse es usar el dia de la base. */
  it('y toda vigencia nueva dice desde que dia, no lo deja al valor de la tabla', () => {
    /* Los servicios de DEMOSTRACIÓN (demo-*.service.ts) fechan sus tarifas ANTES del día de
     * la fabricación de ejemplo, a propósito: el ejemplo del frasco fabrica «ayer» y una tarifa
     * vigente desde hoy no le aplicaría. También dicen su vigente_desde; sólo no es HOY_MX. */
    const altas = servicios.filter((f) => !f.startsWith('demo-')).map(lee).join('\n')
      .match(/INSERT INTO (?:tarifas_recurso|energia_tarifas|producto_equivalencias)[\s\S]*?RETURNING/g)!;
    expect(altas).toHaveLength(3);
    for (const a of altas) {
      expect(a).toMatch(/vigente_desde\)/);
      expect(a).toContain('${HOY_MX})');
    }
  });
});
