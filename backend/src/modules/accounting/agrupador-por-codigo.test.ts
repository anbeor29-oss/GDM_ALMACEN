/**
 * El código de la cuenta, cuando el catálogo ya viene numerado como el Anexo 24.
 *
 * El motor mapeaba SÓLO por nombre: resolvía las sumarias por su nombre y dejaba
 * que las hojas heredaran del padre. En un catálogo armado sobre el Anexo 24 eso
 * desperdicia el dato más firme que hay —el número— y además se equivoca: las
 * cinco hojas de `401` caían todas en `401.01` por el atajo `hijos`, así que las
 * ventas a tasa 0 y las exentas terminaban en el renglón de la tasa general.
 *
 * La numeración del SAT NO se adivina: el Anexo 24 tiene dos formas, `###` y
 * `###.##`, y el candidato se confirma contra la tabla de la base.
 */
import { agrupadorPorCodigoPropio, proponerMapeo } from './mapeador-sat.service';

/* Un pedazo real del Anexo 24 (de `sat_codigos_agrupadores`). */
const SAT = new Set([
  '102', '102.01', '105', '105.01', '201', '201.01',
  '208', '208.01', '209', '209.01',
  '401', '401.01', '401.02', '401.03', '401.05',
  '601', '601.77', '601.84',
]);

describe('agrupadorPorCodigoPropio', () => {
  it('la cuenta 401-01 ES el agrupador 401.01', () => {
    expect(agrupadorPorCodigoPropio('401-01', SAT)).toBe('401.01');
  });

  it('da el agrupador EXACTO de cada hermana, no el de la primera', () => {
    expect(agrupadorPorCodigoPropio('401-02', SAT)).toBe('401.02');
    expect(agrupadorPorCodigoPropio('401-03', SAT)).toBe('401.03');
    expect(agrupadorPorCodigoPropio('401-05', SAT)).toBe('401.05');
  });

  it('lee igual el catálogo escrito con puntos', () => {
    expect(agrupadorPorCodigoPropio('401.01', SAT)).toBe('401.01');
  });

  it('la subcuenta de un tercero cuelga de su mayor (105-01-005 -> 105.01)', () => {
    expect(agrupadorPorCodigoPropio('105-01-005', SAT)).toBe('105.01');
    expect(agrupadorPorCodigoPropio('201-01-012', SAT)).toBe('201.01');
  });

  it('una cuenta mayor suelta se reconoce sola', () => {
    expect(agrupadorPorCodigoPropio('401', SAT)).toBe('401');
    expect(agrupadorPorCodigoPropio('102', SAT)).toBe('102');
  });

  /* ── Lo que NO debe proponer ── */

  it('no propone nada en un catálogo con otra numeración', () => {
    expect(agrupadorPorCodigoPropio('1-10-25-001', SAT)).toBeNull();
    expect(agrupadorPorCodigoPropio('1-10', SAT)).toBeNull();
    expect(agrupadorPorCodigoPropio('11-02-001', SAT)).toBeNull();
  });

  it('no parte un código corrido: eso sería adivinar la numeración', () => {
    expect(agrupadorPorCodigoPropio('21005000', SAT)).toBeNull();
    expect(agrupadorPorCodigoPropio('40101', SAT)).toBeNull();
  });

  it('no inventa un agrupador que la tabla del SAT no tiene', () => {
    expect(agrupadorPorCodigoPropio('401-99', SAT)).toBe('401');  // degrada al mayor
    expect(agrupadorPorCodigoPropio('999-99', SAT)).toBeNull();   // nada que ofrecer
  });

  it('aguanta basura sin reventar', () => {
    expect(agrupadorPorCodigoPropio('', SAT)).toBeNull();
    expect(agrupadorPorCodigoPropio('ABC-01', SAT)).toBeNull();
    expect(agrupadorPorCodigoPropio('401-0A', SAT)).toBeNull();
  });
});

describe('proponerMapeo con un catálogo numerado como el SAT', () => {
  const fila = (cuenta: string, nombre: string, hoja: boolean, padre: string | null) => ({
    cuenta, nombre, naturaleza: 'A' as const,
    saldoInicial: 0, debe: 0, haber: 0, saldoFinal: 0, padre, hoja,
  });

  /* El caso del usuario: las cinco hojas de Ingresos. */
  const filas = [
    fila('401', 'Ingresos', false, null),
    fila('401-01', 'Ventas y/o servicios gravados a la tasa general', true, '401'),
    fila('401-03', 'Ventas y/o servicios gravados a la tasa del 0%', true, '401'),
    fila('401-05', 'Ventas y/o servicios exentos', true, '401'),
  ];

  it('manda cada venta a SU renglón del Anexo 24, no todas al primero', () => {
    const r = proponerMapeo(filas, { yaMarcadas: true, agrupadoresValidos: SAT });
    const de = (c: string) => r.find((x) => x.cuenta === c);
    expect(de('401-01')!.agrupador).toBe('401.01');
    expect(de('401-03')!.agrupador).toBe('401.03');
    expect(de('401-05')!.agrupador).toBe('401.05');
  });

  it('lo propone con confianza ALTA y dice por qué', () => {
    const r = proponerMapeo(filas, { yaMarcadas: true, agrupadoresValidos: SAT });
    const v = r.find((x) => x.cuenta === '401-05')!;
    expect(v.confianza).toBe('ALTA');
    expect(v.razon).toMatch(/su propio código/i);
  });

  it('sin la tabla del SAT a la mano NO usa el código (no se adivina)', () => {
    const r = proponerMapeo(filas, { yaMarcadas: true });
    const v = r.find((x) => x.cuenta === '401-05')!;
    expect(v.agrupador).not.toBe('401.05');
  });

  it('no estorba al mapeo por nombre de un catálogo que no es del SAT', () => {
    const otras = [
      fila('4-01', 'VENTAS', false, null),
      fila('4-01-001', 'CLIENTE MOSTRADOR', true, '4-01'),
    ];
    const r = proponerMapeo(otras, { yaMarcadas: true, agrupadoresValidos: SAT });
    const hoja = r.find((x) => x.cuenta === '4-01-001')!;
    expect(hoja.agrupador).toBe('401.01');          // heredado del padre, como antes
    expect(hoja.razon).toMatch(/hereda/i);
  });
});
