/**
 * LOS NOMBRES DE LOS CAMPOS DE SATGO.
 *
 * Esta suite existe porque el fallo anterior fue **adivinar nombres**. El
 * código buscaba el PDF en `archivo`, `contenido`, `pdf`, `documento`,
 * `base64`… y el campo de verdad se llama `fileContent`. No daba error: daba
 * un `null`, y el `null` parecía una respuesta.
 *
 * Por eso las fixtures de aquí están escritas **con la forma exacta del
 * esquema publicado** (`api.sat-go.com/swagger/v2/swagger.json`, 15/12/2026) y
 * no con nombres cómodos. Si el proveedor cambia el contrato, estas pruebas
 * son lo primero que debe cambiar — y lo único.
 */
import {
  documentosDeComunicado, documentosDeNotificacion, motivoSinDocumento,
  enlaceDelSat, enlaceCrudo, comoPdf,
} from './satgo-campos';

/** Un base64 que pasa por documento de verdad (los cortos no cuentan). */
const PDF = 'JVBERi0xLjQK' + 'A'.repeat(200);

/** Un ComunicadoFile como lo manda el proveedor. */
const comunicado = (extra: any = {}) => ({
  id: 'C-1',
  titulo: 'Te invitamos a cumplir con la presentacion de tus declaraciones',
  fechaComunicado: '11/dic/2026 21:42 hrs',
  enlace: 'https://buzontributario.sat.gob.mx/comunicado/C-1',
  fileContent: PDF,
  fileName: 'comunicado.pdf',
  fechaDescarga: '2026-12-15T18:36:29.767439Z',
  descargaExitosa: true,
  errorDescarga: null,
  esLeido: false,
  ...extra,
});

/** Un NotificacionRow como lo manda el proveedor. */
const notificacion = (extra: any = {}) => ({
  rowIndex: 0, rowKey: 'N-1', folio: 'F-900',
  autoridad: 'ADMINISTRACION DESCONCENTRADA', acto: 'Requerimiento de obligaciones',
  fecha: '20/nov/2026', esSeleccionado: false,
  pdfDescargado: true, pdfContent: PDF, pdfFileName: 'notificacion.pdf',
  errorDescargaPdf: null,
  ...extra,
});

/* ══════════════════════════════════════════════════════════════════════════
 * EL FALLO QUE ESTO ARREGLA
 * ════════════════════════════════════════════════════════════════════════ */
describe('el PDF de un comunicado sale de «fileContent»', () => {
  it('lo encuentra donde de verdad esta', () => {
    /* Esta es LA prueba. Mientras el codigo buscaba en `archivo` o `documento`,
     * el documento no se bajaba nunca y la pantalla decia «sin documento
     * adjunto» tan tranquila. */
    const d = documentosDeComunicado(comunicado());

    expect(d).toHaveLength(1);
    expect(d[0].base64).toContain(PDF);
    expect(d[0].nombre).toBe('Comunicado');
    expect(d[0].archivo).toBe('comunicado.pdf');
  });

  it('NO se deja engañar por los nombres que antes se adivinaban', () => {
    /* Si alguien vuelve a poner el PDF en `archivo` o `documento` creyendo que
     * asi se llama, esta prueba dice que no: ese comunicado no trae nada. */
    const d = documentosDeComunicado({
      id: 'C-1', archivo: PDF, documento: PDF, contenido: PDF, pdf: PDF, base64: PDF,
    });
    expect(d).toHaveLength(0);
  });

  it('una cadena corta no es un PDF: es el nombre del archivo', () => {
    /* Aceptarla producia un PDF de nueve bytes que el visor abria en blanco. */
    expect(documentosDeComunicado(comunicado({ fileContent: 'comunicado.pdf' }))).toHaveLength(0);
    expect(documentosDeComunicado(comunicado({ fileContent: '' }))).toHaveLength(0);
    expect(documentosDeComunicado(comunicado({ fileContent: null }))).toHaveLength(0);
  });

  it('le pone la cabecera data: que espera el visor', () => {
    expect(documentosDeComunicado(comunicado())[0].base64)
      .toMatch(/^data:application\/pdf;base64,/);
  });

  it('si ya venia con cabecera, no la duplica', () => {
    const ya = `data:application/pdf;base64,${PDF}`;
    expect(documentosDeComunicado(comunicado({ fileContent: ya }))[0].base64).toBe(ya);
    expect(comoPdf(ya)).toBe(ya);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * LA NOTIFICACIÓN TRAE TRES DOCUMENTOS, NO UNO
 * ════════════════════════════════════════════════════════════════════════ */
describe('los documentos de una notificacion', () => {
  it('recoge la notificacion, EL ACTO y el acuse', () => {
    /* El acto es el que dice QUE te requieren y de cuanto; el acuse prueba
     * desde cuando corre el plazo. Quedarse con el primero dejaba los dos
     * fuera, y un requerimiento sin su acto no se puede atender. */
    const d = documentosDeNotificacion(notificacion({
      actoAdministrativoRow: { pdfDescargado: true, pdfContent: PDF, pdfFileName: 'acto.pdf' },
      acuseRow: { pdfDescargado: true, pdfContent: PDF, pdfFileName: 'acuse.pdf' },
    }));

    expect(d.map((x) => x.nombre)).toEqual([
      'Notificación', 'Acto administrativo', 'Acuse de notificación',
    ]);
    expect(d.map((x) => x.archivo)).toEqual(['notificacion.pdf', 'acto.pdf', 'acuse.pdf']);
  });

  it('con el acto pero sin acuse, trae los dos que hay', () => {
    const d = documentosDeNotificacion(notificacion({
      actoAdministrativoRow: { pdfContent: PDF, pdfFileName: 'acto.pdf' },
    }));
    expect(d.map((x) => x.nombre)).toEqual(['Notificación', 'Acto administrativo']);
  });

  it('el acto SOLO, sin la notificacion, tambien se trae', () => {
    const d = documentosDeNotificacion(notificacion({
      pdfContent: null,
      actoAdministrativoRow: { pdfContent: PDF },
    }));
    expect(d.map((x) => x.nombre)).toEqual(['Acto administrativo']);
  });

  it('NO se deja engañar por los alias que antes se adivinaban', () => {
    const d = documentosDeNotificacion({
      rowKey: 'N-1', documento: PDF, acuse: PDF, constancia: PDF, archivo: PDF,
    });
    expect(d).toHaveLength(0);
  });

  it('sin nada, lista vacia y no revienta', () => {
    expect(documentosDeNotificacion(null)).toEqual([]);
    expect(documentosDeNotificacion({})).toEqual([]);
    expect(documentosDeComunicado(null)).toEqual([]);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * POR QUÉ NO VINO — DICHO POR EL PROVEEDOR
 * ════════════════════════════════════════════════════════════════════════ */
describe('el motivo sale del proveedor, no de deducir sobre un null', () => {
  it('«errorDescarga» se repite tal cual: es el unico que sabe', () => {
    const m = motivoSinDocumento(
      comunicado({ fileContent: null, descargaExitosa: false, errorDescarga: 'Sesion expirada en el portal' }),
      false);

    expect(m).toContain('Sesion expirada en el portal');
  });

  it('«errorDescargaPdf» de las notificaciones, igual', () => {
    const m = motivoSinDocumento(
      notificacion({ pdfContent: null, pdfDescargado: false, errorDescargaPdf: 'Documento no disponible' }),
      false);

    expect(m).toContain('Documento no disponible');
  });

  it('sin motivo, dice que fallo el PROVEEDOR y que se puede reintentar', () => {
    /* Es lo que paso de verdad: `descargaExitosa:false` y ningun texto. Antes
     * la pantalla concluia «el SAT no mando el PDF», que es otra cosa. */
    const m = motivoSinDocumento(comunicado({ fileContent: null, descargaExitosa: false, errorDescarga: null }), false);

    expect(m).toMatch(/proveedor no pudo bajar/i);
    expect(m).toMatch(/reintentar/i);
  });

  it('lo lee aunque venga como texto o como numero', () => {
    for (const v of [false, 'false', 0, 'False']) {
      expect(motivoSinDocumento({ descargaExitosa: v }, false)).toMatch(/proveedor no pudo bajar/i);
    }
  });

  it('con documento no hay nada que explicar', () => {
    expect(motivoSinDocumento(comunicado(), true)).toBeNull();
  });

  it('si la descarga SI fue bien y aun asi no hay PDF, no culpa al proveedor', () => {
    const m = motivoSinDocumento(comunicado({ fileContent: null, descargaExitosa: true }), false);
    expect(m).not.toMatch(/proveedor/i);
  });
});

describe('el enlace al portal', () => {
  it('se devuelve cuando es una URL de verdad', () => {
    expect(enlaceDelSat(comunicado())).toBe('https://buzontributario.sat.gob.mx/comunicado/C-1');
  });

  it('lo que no es una URL no se devuelve como si lo fuera', () => {
    /* Pintar «javascript:void(0)» o un texto suelto como enlace es peor que no
     * pintar nada: el usuario hace clic y no pasa nada. */
    for (const v of ['ver detalle', 'javascript:void(0)', '', null, 123]) {
      expect(enlaceDelSat({ enlace: v })).toBeNull();
    }
  });

  /* ──────────────────────────────────────────────────────────────────────
   * UNA DIRECCION SIN ESQUEMA SIGUE SIENDO UNA DIRECCION.
   *
   * `enlace` es el UNICO campo del contrato que puede llevar al texto de un
   * comunicado -el cuerpo no viaja en ningun otro-, asi que descartarlo por la
   * forma es perder lo unico que habia. El `^https?://` a secas tiraba estas
   * tres sin decir nada.
   * ────────────────────────────────────────────────────────────────────── */
  it('acepta una direccion sin esquema y le pone https', () => {
    expect(enlaceDelSat({ enlace: '//sat.gob.mx/comunicado/1' }))
      .toBe('https://sat.gob.mx/comunicado/1');
    expect(enlaceDelSat({ enlace: 'www.sat.gob.mx/comunicado/1' }))
      .toBe('https://www.sat.gob.mx/comunicado/1');
    expect(enlaceDelSat({ enlace: 'buzontributario.sat.gob.mx/ver?id=9' }))
      .toBe('https://buzontributario.sat.gob.mx/ver?id=9');
  });

  it('no confunde una ruta relativa con un dominio', () => {
    /* `/Comunicados/Ver?id=1` no se completa inventando el host: el buzon del
       SAT vive en varios dominios y acertar por deduccion llevaria al usuario a
       una pagina equivocada, que es peor que no llevarlo a ninguna. */
    expect(enlaceDelSat({ enlace: '/Comunicados/Ver?id=1' })).toBeNull();
  });

  it('http se respeta: no se fuerza a https', () => {
    /* Reescribir el esquema de una direccion que mando el SAT es decidir por
       el. Si su portal no sirve https en esa ruta, el enlace deja de abrir. */
    expect(enlaceDelSat({ enlace: 'http://sat.gob.mx/x' })).toBe('http://sat.gob.mx/x');
  });
});

describe('lo que vino como enlace pero no se pudo abrir', () => {
  /* EXISTE PARA QUE UN VALOR INESPERADO NO DESAPAREZCA. Hoy creemos que el
     campo viene siempre vacio; si algun dia llega una ruta relativa, hay que
     VERLA -y con eso preguntar al proveedor cual es el host- en vez de seguir
     creyendo lo mismo. */
  it('conserva el crudo cuando no es una direccion abrible', () => {
    expect(enlaceCrudo({ enlace: '/Comunicados/Ver?id=1' })).toBe('/Comunicados/Ver?id=1');
    expect(enlaceCrudo({ enlace: 'ver detalle' })).toBe('ver detalle');
  });

  it('NO lo repite cuando el enlace si sirve', () => {
    /* Enseñar el crudo junto a un enlace que funciona seria ruido: el usuario
       ya tiene donde hacer clic. */
    expect(enlaceCrudo({ enlace: 'https://sat.gob.mx/x' })).toBeNull();
    expect(enlaceCrudo({ enlace: 'www.sat.gob.mx/x' })).toBeNull();
  });

  it('sin enlace no hay crudo que enseñar', () => {
    expect(enlaceCrudo({})).toBeNull();
    expect(enlaceCrudo({ enlace: '   ' })).toBeNull();
  });
});
