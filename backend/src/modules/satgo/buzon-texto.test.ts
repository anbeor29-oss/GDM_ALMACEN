/**
 * El buzón, legible: texto del PDF y ficha del encabezado.
 *
 * El PDF de `__fixtures__` es INVENTADO —se generó para esta prueba— y dice lo
 * justo para comprobar que el texto sale. Un documento real del SAT de un
 * cliente no entra al repositorio.
 */
import fs from 'fs';
import path from 'path';
import { textoDePdf, textoDeEncabezado } from './buzon-texto.service';
import { textoDeLosDocumentos } from './buzon-archivo.service';

const PDF = fs.readFileSync(path.join(__dirname, '__fixtures__', 'requerimiento-ejemplo.pdf'));
const PDF_B64 = PDF.toString('base64');
/** Tal y como lo guarda el buzón: `comoPdf` le antepone la cabecera `data:`. */
const GUARDADO = `data:application/pdf;base64,${PDF_B64}`;

describe('texto del PDF', () => {
  it('saca el texto de un documento', async () => {
    const { texto, motivo } = await textoDePdf(PDF_B64);
    expect(motivo).toBeNull();
    expect(texto).toContain('SERVICIO DE ADMINISTRACION TRIBUTARIA');
    expect(texto).toContain('RQ-0001-2026');
  });

  /* Lo que de verdad se guarda es un data-URI, no base64 pelado: si la cabecera
     no se quitara, el Buffer saldría basura y el texto, vacío. */
  it('acepta el data-URI con el que se guarda', async () => {
    const { texto } = await textoDePdf(GUARDADO);
    expect(texto).toContain('Requerimiento de obligaciones omitidas');
  });

  it('sin documento no hay texto ni motivo que explicar', async () => {
    expect(await textoDePdf(null)).toEqual({ texto: null, motivo: null });
    expect(await textoDePdf('')).toEqual({ texto: null, motivo: null });
  });

  /* NO PUEDE LANZAR. Esto corre dentro del repaso semanal, detrás de varias
     empresas: un documento ilegible de una no puede tumbar el de las demás. */
  it('con basura devuelve el motivo en vez de reventar', async () => {
    const basura = Buffer.from('esto no es un pdf, ni de lejos, pero es largo'.repeat(10))
      .toString('base64');
    const { texto, motivo } = await textoDePdf(basura);
    expect(texto).toBeNull();
    expect(motivo).toBeTruthy();
  });

  it('un documento diminuto se reporta como vacío', async () => {
    const { texto, motivo } = await textoDePdf(Buffer.from('hola').toString('base64'));
    expect(texto).toBeNull();
    expect(motivo).toMatch(/vac[íi]o/i);
  });
});

/* UNA NOTIFICACIÓN PUEDE TRAER TRES DOCUMENTOS y los tres importan: la
   notificación dice que te notificaron, el ACTO dice qué te piden y de cuánto,
   y el ACUSE desde cuándo corre el plazo. Quedarse con el primero deja fuera
   justo lo que hay que leer. */
describe('los tres documentos de una notificación', () => {
  it('lee la notificación, el acto Y el acuse', async () => {
    const { texto, origen } = await textoDeLosDocumentos({
      base64: PDF_B64, acto: PDF_B64, acuse: PDF_B64,
    });
    expect(origen).toBe('pdf');
    expect(texto).toContain('NOTIFICACIÓN');
    expect(texto).toContain('ACTO ADMINISTRATIVO');
    expect(texto).toContain('ACUSE DE NOTIFICACIÓN');
  });

  it('lee el acto aunque el SAT no mande la notificación', async () => {
    const { texto } = await textoDeLosDocumentos({ base64: null, acto: PDF_B64 });
    expect(texto).toContain('RQ-0001-2026');
  });

  /* Con uno solo el separador estorba: no hay nada de lo que separarlo. */
  it('con un solo documento no pone separadores', async () => {
    const { texto } = await textoDeLosDocumentos({ base64: PDF_B64 });
    expect(texto).not.toContain('─────');
    expect(texto).toContain('SERVICIO DE ADMINISTRACION');
  });

  it('sin ningún documento no inventa texto', async () => {
    expect(await textoDeLosDocumentos({})).toEqual({ texto: null, origen: null });
  });
});

describe('ficha del encabezado', () => {
  const ENTRADA = {
    clase: 'requerimiento',
    asunto: 'Requerimiento de obligaciones',
    fecha: '2026-12-15',
    datos: {
      autoridad: 'ADMINISTRACION DESCONCENTRADA',
      folio: 'RQ-0001-2026',
      fechaNotificacion: '2026-12-16',
      estatus: 'Notificado',
      id: 'no-interesa',
      rowIndex: 3,
      pdfContent: 'x'.repeat(5000),
      vacio: '',
      /* Telemetría de NUESTRA descarga, no del acto. */
      esLeido: false,
      descargaExitosa: false,
      fechaDescarga: '2026-12-17T22:59:15.918Z',
      errorDescarga: null,
    },
  };

  /* La ficha NO es el acto. Si se enseñara sin decirlo, cualquiera creería que
     el requerimiento dice sólo eso, y un requerimiento siempre dice más. */
  it('avisa de entrada que el documento no llegó', () => {
    const t = textoDeEncabezado(ENTRADA);
    expect(t.split('\n')[0]).toMatch(/El SAT no entreg[óo] el documento del requerimiento/i);
  });

  it('nombra bien lo que es según la clase', () => {
    expect(textoDeEncabezado({ ...ENTRADA, clase: 'comunicado' })).toMatch(/del comunicado/);
    expect(textoDeEncabezado({ ...ENTRADA, clase: 'notificacion' })).toMatch(/de la notificaci[óo]n/);
  });

  it('pone los campos con rótulo legible', () => {
    const t = textoDeEncabezado(ENTRADA);
    expect(t).toContain('Asunto: Requerimiento de obligaciones');
    expect(t).toContain('Autoridad: ADMINISTRACION DESCONCENTRADA');
    expect(t).toContain('Folio: RQ-0001-2026');
    expect(t).toContain('Fecha de notificación: 16/12/2026');
  });

  /* FECHA FISCAL: se parte la cadena, nunca se construye un Date. Pasarla por
     zona horaria la corre un día, y de estos días cuelgan los plazos. */
  it('escribe las fechas en DD/MM/AAAA sin moverlas de día', () => {
    const t = textoDeEncabezado(ENTRADA);
    expect(t).toContain('Fecha: 15/12/2026');
    expect(t).not.toContain('2026-12-15');
    expect(t).not.toContain('14/12/2026');
  });

  it('deja fuera lo que no se lee: internos, vacíos y el PDF en base64', () => {
    const t = textoDeEncabezado(ENTRADA);
    expect(t).not.toContain('no-interesa');
    expect(t).not.toMatch(/Row index/i);
    expect(t).not.toContain('xxxxxxxxxx');
    expect(t).not.toMatch(/Vacio|Vacío/);
  });

  it('aguanta una entrada sin datos', () => {
    const t = textoDeEncabezado({ clase: 'comunicado' } as any);
    expect(t).toMatch(/El SAT no entreg[óo]/);
  });

  /* LO QUE SE REPORTÓ DESDE LA PANTALLA. «Leído: false» se leía como «no se
     puede leer», cuando sólo quiere decir «aún no lo has abierto». No es un
     dato del acto: es telemetría de nuestra descarga, y en la ficha estorba. */
  it('NO enseña «Leído», que se confunde con «no se puede leer»', () => {
    const t = textoDeEncabezado(ENTRADA);
    expect(t).not.toMatch(/Le[íi]do/i);
  });

  it('NO repite la telemetría de la descarga, que ya va en el aviso', () => {
    const t = textoDeEncabezado(ENTRADA);
    expect(t).not.toMatch(/pudo bajar/i);
    expect(t).not.toMatch(/Fecha de descarga/i);
    expect(t).not.toContain('22:59:15');
  });

  /* A nadie se le enseña `true`/`false`. */
  it('dice los booleanos en castellano', () => {
    const t = textoDeEncabezado({
      ...ENTRADA, datos: { ...ENTRADA.datos, requiereAcuse: true, urgente: false },
    });
    expect(t).toContain('Requiere acuse: Sí');
    expect(t).toContain('Urgente: No');
    expect(t).not.toMatch(/:\s*(true|false)\b/);
  });

  /* Decir sólo «no se entregó» deja a quien lee sin saber qué hacer. */
  it('dice dónde sí está el texto completo', () => {
    expect(textoDeEncabezado(ENTRADA)).toMatch(/buz[óo]n tributario del SAT/i);
  });

  /* ESTA PRUEBA FIJABA UNA MENTIRA. Comprobaba que la pantalla dijera «muchos
     comunicados de invitacion no llevan documento adjunto», que era falso: el
     usuario abrio ese mismo comunicado en el portal y traia texto completo y
     una tabla con diferencias de IVA. Una prueba verde sobre una afirmacion
     falsa es peor que ninguna: la deja fija. Ver ERRORES #159. */
  it('NO dice que el comunicado no tenga contenido: lo tiene, en el portal', () => {
    const t = textoDeEncabezado({ ...ENTRADA, clase: 'comunicado' });
    expect(t).not.toMatch(/no llevan documento/i);
    expect(t).not.toMatch(/el asunto es el aviso/i);
  });

  it('explica que el SAT lo publica dentro de su portal, no como archivo', () => {
    const t = textoDeEncabezado({ ...ENTRADA, clase: 'comunicado' });
    expect(t).toMatch(/dentro de su portal/i);
    expect(t).toMatch(/no como archivo/i);
    /* Y avisa de que puede haber cifras, que es lo que se estaba perdiendo. */
    expect(t).toMatch(/importes|tablas/i);
  });
});
