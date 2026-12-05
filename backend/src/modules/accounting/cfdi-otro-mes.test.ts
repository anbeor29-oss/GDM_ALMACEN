/**
 * El aviso del cierre: CFDI cuyo MES no coincide con el de su póliza.
 *
 * EL CASO: la factura global de octubre de LOGJ9010071V0 (`EWNZYE-I-14`) está
 * devengada el 31/10/2026 y su CFDI es del 03/11/2026. Las dos fechas están
 * bien, pero el ingreso y su IVA se **declaran** en noviembre y están
 * **asentados** en octubre: ese mes la contabilidad y la declaración no cuadran
 * entre sí, y nadie lo veía.
 *
 * La regla vive en una CONSULTA, no en una función, así que lo que se puede
 * fijar es la consulta misma. No es una prueba de ejecución: es un candado sobre
 * las tres decisiones que, si alguien las toca sin querer, dejan el aviso
 * inservible —o lo vuelven ruido, que es peor, porque el ruido se aprende a
 * ignorar y entonces tampoco se ve lo de verdad—.
 */
import * as fs from 'fs';
import * as path from 'path';

const SERVICIO = path.join(__dirname, 'cierre-ejercicio.service.ts');
const PANTALLA = path.join(
  __dirname, '..', '..', '..', '..', 'frontend', 'src', 'pages', 'contabilidad', 'CierreEjercicio.tsx');

const src = fs.readFileSync(SERVICIO, 'utf8');
/** La consulta de `cfdiEnOtroMes`, del SELECT al LIMIT. */
const consulta = (() => {
  const m = src.match(/async function cfdiEnOtroMes[\s\S]*?`(SELECT[\s\S]*?)`/);
  return m ? m[1] : '';
})();

describe('el aviso de CFDI en otro mes', () => {
  it('la consulta se encontró', () => {
    // Si deja de encontrarse, la prueba dejó de mirar lo que cree mirar.
    expect(consulta.length).toBeGreaterThan(200);
  });

  it('DEJA FUERA los cobros y los pagos (ahí el otro mes es lo normal)', () => {
    // Un cobro va con la fecha del dinero y su CFDI es de otro mes por diseño:
    // se cobra en diciembre una factura de octubre. Avisarlo sería ruido cada
    // mes. Lo que se vigila es el DEVENGO: ventas, compras, notas de crédito y
    // las pólizas manuales con UUID.
    expect({
      cobros: /NOT LIKE 'cobro%'/.test(consulta),
      pagos: /NOT LIKE 'pago%'/.test(consulta),
    }).toEqual({ cobros: true, pagos: true });
  });

  it('sólo mira comprobantes de INGRESO y EGRESO (ahí vive el IVA)', () => {
    // La nómina (N) se timbra al pagar y cruza de mes por diseño, y no lleva IVA
    // trasladado: meterla sólo llenaría la lista.
    expect(/tipo_comprobante IN \('I','E'\)/.test(consulta)).toBe(true);
  });

  it('compara MES, no día', () => {
    expect(/TO_CHAR\(e\.fecha,'YYYY-MM'\) <> TO_CHAR\(c\.fecha_emision,'YYYY-MM'\)/.test(consulta)).toBe(true);
  });

  it('mira el periodo por LOS DOS LADOS (la póliza O el CFDI)', () => {
    // El caso real sale al cerrar octubre (por la póliza, 31/10) y otra vez al
    // cerrar noviembre (por el CFDI, 03/11). Si sólo se filtrara por la fecha de
    // la póliza, quien cierra noviembre —el mes en que se declara— no lo vería.
    expect({
      poliza: /EXTRACT\(MONTH FROM e\.fecha\) = \$3/.test(consulta),
      cfdi: /EXTRACT\(MONTH FROM c\.fecha_emision\) = \$3/.test(consulta),
    }).toEqual({ poliza: true, cfdi: true });
  });

  it('el cierre lo DEVUELVE, para que la pantalla lo pueda enseñar', () => {
    expect(/cfdiOtroMes,/.test(src)).toBe(true);
  });
});

describe('se toma en cuenta A LA HORA DE CERRAR', () => {
  const tsx = fs.readFileSync(PANTALLA, 'utf8');

  it('sale en el panel Y otra vez en el cuadro de confirmación', () => {
    // Lo pedido: que se tome en cuenta al procesar el cierre. Verlo sólo en el
    // panel no alcanza —se cierra desde el cuadro de confirmación—, así que el
    // aviso va en los dos lados.
    const veces = (tsx.match(/<CfdiEnOtroMes datos=\{d\.cfdiOtroMes\} \/>/g) || []).length;
    expect(veces).toBe(2);
  });

  it('el cierre NO se bloquea: es un aviso, no una corrección', () => {
    // Cuál de las dos fechas vale es decisión contable de quien cierra. El botón
    // de confirmar sólo depende de `busy`.
    expect(/onClick=\{onConfirmar\} disabled=\{busy\}/.test(tsx)).toBe(true);
  });
});
