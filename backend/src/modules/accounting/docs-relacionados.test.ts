/**
 * De un complemento de pago a las facturas que liquida.
 *
 * Un complemento (REP) se contabiliza con SU propio UUID; el enlace con la
 * factura vive sólo dentro del XML, en los `DoctoRelacionado@IdDocumento`. Es
 * el único hilo que va de una factura a su cobro: si se rompe, la pantalla de
 * «Cobro de ventas» dice que la factura no tiene cobro aunque la póliza exista.
 *
 * Por eso se prueba el lector, que no tiene base ni parser de XML: lee atributos
 * con expresiones regulares y hay que fijarle lo que debe tolerar —prefijos de
 * espacio de nombres, mayúsculas, un pago que cubre varias facturas—.
 */
import { docsRelacionadosDeXml } from './ventas-cuentas.service';

const UUID_A = '5E4F1A2B-0C3D-4E5F-8A9B-0C1D2E3F4A5B';
const UUID_B = '7A1B2C3D-4E5F-6A7B-8C9D-0E1F2A3B4C5D';

/** Un complemento 2.0 como los que timbra el sistema, recortado a lo que importa. */
const rep = (docs: string) => `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante Version="4.0" TipoDeComprobante="P">
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Pago FechaPago="2026-12-01T12:00:00" MontoP="4292.00">
        ${docs}
      </pago20:Pago>
    </pago20:Pagos>
  </cfdi:Complemento>
</cfdi:Comprobante>`;

describe('docsRelacionadosDeXml', () => {
  it('saca el UUID de la factura que ampara el complemento', () => {
    const xml = rep(`<pago20:DoctoRelacionado IdDocumento="${UUID_A}" Serie="F" Folio="1"
       MonedaDR="MXN" NumParcialidad="1" ImpSaldoAnt="4292.00" ImpPagado="4292.00" ImpSaldoInsoluto="0"/>`);
    expect(docsRelacionadosDeXml(xml)).toEqual([UUID_A]);
  });

  it('un pago puede cubrir VARIAS facturas', () => {
    const xml = rep(
      `<pago20:DoctoRelacionado IdDocumento="${UUID_A}" ImpPagado="1000.00"/>
       <pago20:DoctoRelacionado IdDocumento="${UUID_B}" ImpPagado="3292.00"/>`);
    expect(docsRelacionadosDeXml(xml).sort()).toEqual([UUID_A, UUID_B].sort());
  });

  it('devuelve los UUID en MAYÚSCULAS y sin repetir', () => {
    // El UUID del SAT viaja en minúsculas en algunos XML; la comparación contra
    // la bóveda se hace en mayúsculas.
    const xml = rep(
      `<pago20:DoctoRelacionado IdDocumento="${UUID_A.toLowerCase()}"/>
       <pago20:DoctoRelacionado IdDocumento="${UUID_A}"/>`);
    expect(docsRelacionadosDeXml(xml)).toEqual([UUID_A]);
  });

  it('no se marea con otro prefijo de espacio de nombres', () => {
    const xml = rep(`<pago:DoctoRelacionado IdDocumento="${UUID_A}"/>`);
    expect(docsRelacionadosDeXml(xml)).toEqual([UUID_A]);
  });

  it('un comprobante sin complemento no relaciona nada', () => {
    expect(docsRelacionadosDeXml('<cfdi:Comprobante TipoDeComprobante="I"/>')).toEqual([]);
    expect(docsRelacionadosDeXml('')).toEqual([]);
  });
});
