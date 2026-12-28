# -*- coding: utf-8 -*-
"""Genera docs/MAPA_PRODUCCION.pdf: mapa de flujo y funcionamiento del modulo de
Produccion de GDM NEXO (fases 1 a 6), con guion de prueba."""
import sys
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import inch
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_CENTER
from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph, Spacer,
                                Table, TableStyle, PageBreak, KeepTogether)
from reportlab.graphics.shapes import Drawing, Rect, String, Line, Polygon, Group
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

SALIDA = sys.argv[1]

pdfmetrics.registerFont(TTFont('Arial', 'C:/Windows/Fonts/arial.ttf'))
pdfmetrics.registerFont(TTFont('Arial-Bold', 'C:/Windows/Fonts/arialbd.ttf'))
pdfmetrics.registerFont(TTFont('Arial-Italic', 'C:/Windows/Fonts/ariali.ttf'))
pdfmetrics.registerFont(TTFont('Arial-BoldItalic', 'C:/Windows/Fonts/arialbi.ttf'))
from reportlab.lib.fonts import addMapping
addMapping('Arial', 0, 0, 'Arial'); addMapping('Arial', 1, 0, 'Arial-Bold')
addMapping('Arial', 0, 1, 'Arial-Italic'); addMapping('Arial', 1, 1, 'Arial-BoldItalic')

AZUL = colors.HexColor('#1d4ed8'); AZUL_CL = colors.HexColor('#dbeafe')
VERDE = colors.HexColor('#047857'); VERDE_CL = colors.HexColor('#d1fae5')
AMBAR = colors.HexColor('#b45309'); AMBAR_CL = colors.HexColor('#fef3c7')
GRIS = colors.HexColor('#4b5563'); GRIS_CL = colors.HexColor('#f3f4f6')
ROJO_CL = colors.HexColor('#fee2e2'); ROJO = colors.HexColor('#b91c1c')
TINTA = colors.HexColor('#111827')

st = {
    'h1': ParagraphStyle('h1', fontName='Arial-Bold', fontSize=20, leading=24, textColor=TINTA, spaceAfter=6),
    'h2': ParagraphStyle('h2', fontName='Arial-Bold', fontSize=14, leading=18, textColor=AZUL, spaceBefore=6, spaceAfter=6),
    'h3': ParagraphStyle('h3', fontName='Arial-Bold', fontSize=11, leading=14, textColor=TINTA, spaceBefore=6, spaceAfter=3),
    'p': ParagraphStyle('p', fontName='Arial', fontSize=9.5, leading=13, textColor=TINTA, spaceAfter=4),
    'pc': ParagraphStyle('pc', fontName='Arial', fontSize=9.5, leading=13, alignment=TA_CENTER),
    'chico': ParagraphStyle('chico', fontName='Arial', fontSize=8, leading=10.5, textColor=GRIS),
    'celda': ParagraphStyle('celda', fontName='Arial', fontSize=8.3, leading=10.6, textColor=TINTA),
    'celdab': ParagraphStyle('celdab', fontName='Arial-Bold', fontSize=8.3, leading=10.6, textColor=TINTA),
    'cab': ParagraphStyle('cab', fontName='Arial-Bold', fontSize=8.3, leading=10.6, textColor=colors.white),
    'li': ParagraphStyle('li', fontName='Arial', fontSize=9.5, leading=13, leftIndent=12, bulletIndent=2, spaceAfter=2),
    'paso': ParagraphStyle('paso', fontName='Arial', fontSize=9, leading=12, textColor=TINTA),
}

def P(t, s='p'): return Paragraph(t, st[s])
def li(t): return Paragraph(t, st['li'], bulletText='•')

def tabla(filas, anchos, cabecera=True, zebra=True):
    datos = []
    for i, f in enumerate(filas):
        estilo = 'cab' if (cabecera and i == 0) else 'celda'
        datos.append([c if not isinstance(c, str) else Paragraph(c, st[estilo]) for c in f])
    t = Table(datos, colWidths=anchos, repeatRows=1 if cabecera else 0)
    cmds = [('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('GRID', (0, 0), (-1, -1), 0.4, colors.HexColor('#d1d5db')),
            ('LEFTPADDING', (0, 0), (-1, -1), 4), ('RIGHTPADDING', (0, 0), (-1, -1), 4),
            ('TOPPADDING', (0, 0), (-1, -1), 3), ('BOTTOMPADDING', (0, 0), (-1, -1), 3)]
    if cabecera: cmds.append(('BACKGROUND', (0, 0), (-1, 0), AZUL))
    if zebra:
        for i in range(1 if cabecera else 0, len(filas)):
            if i % 2 == 0: cmds.append(('BACKGROUND', (0, i), (-1, i), GRIS_CL))
    t.setStyle(TableStyle(cmds))
    return t

def recuadro(texto, fondo=AMBAR_CL, borde=AMBAR):
    t = Table([[Paragraph(texto, st['p'])]], colWidths=[7.3 * inch])
    t.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, -1), fondo), ('BOX', (0, 0), (-1, -1), 0.8, borde),
                           ('LEFTPADDING', (0, 0), (-1, -1), 8), ('RIGHTPADDING', (0, 0), (-1, -1), 8),
                           ('TOPPADDING', (0, 0), (-1, -1), 6), ('BOTTOMPADDING', (0, 0), (-1, -1), 6)]))
    return t

# --- piezas de diagrama ------------------------------------------------------
def caja(d, x, y, w, h, titulo, sub='', fondo=AZUL_CL, borde=AZUL, num=None, tam=9):
    d.add(Rect(x, y, w, h, rx=6, ry=6, fillColor=fondo, strokeColor=borde, strokeWidth=1.2))
    lineas = sub.split('\n') if sub else []
    total = 12 + 10 * len(lineas)
    yy = y + h / 2 + total / 2 - 10
    t = (f'{num}. ' if num else '') + titulo
    d.add(String(x + w / 2, yy, t, fontName='Arial-Bold', fontSize=tam, fillColor=TINTA, textAnchor='middle'))
    for i, l in enumerate(lineas):
        d.add(String(x + w / 2, yy - 12 - 10 * i, l, fontName='Arial', fontSize=7.3, fillColor=GRIS, textAnchor='middle'))

def flecha(d, x1, y1, x2, y2, color=GRIS, texto='', dx=0, dy=4, ancho=1.2, punteada=False):
    ln = Line(x1, y1, x2, y2, strokeColor=color, strokeWidth=ancho)
    if punteada: ln.strokeDashArray = [3, 2]
    d.add(ln)
    import math
    a = math.atan2(y2 - y1, x2 - x1); L = 7
    p1 = (x2 - L * math.cos(a - 0.4), y2 - L * math.sin(a - 0.4))
    p2 = (x2 - L * math.cos(a + 0.4), y2 - L * math.sin(a + 0.4))
    d.add(Polygon([x2, y2, p1[0], p1[1], p2[0], p2[1]], fillColor=color, strokeColor=color))
    if texto:
        d.add(String((x1 + x2) / 2 + dx, (y1 + y2) / 2 + dy, texto, fontName='Arial', fontSize=7,
                     fillColor=color, textAnchor='middle'))

def mapa_general():
    W, H = 7.4 * inch, 5.3 * inch
    d = Drawing(W, H)
    w = 112
    xs = [2, 141, 280, 419]
    cx = [x + w / 2 for x in xs]
    # fila 1: lo que viene de otros menus
    y1, h1 = H - 58, 42
    d.add(Rect(0, y1 - 8, W, h1 + 24, rx=6, ry=6, fillColor=GRIS_CL, strokeColor=colors.HexColor('#d1d5db')))
    d.add(String(6, y1 + h1 + 5, 'Viene de otros menús', fontName='Arial-Bold', fontSize=7.5, fillColor=GRIS))
    caja(d, xs[0], y1, w, h1, 'Productos', 'Almacén → Productos', colors.white, GRIS, tam=8.5)
    caja(d, xs[2], y1, w, h1, 'Existencias y Kardex', 'el almacén de verdad', colors.white, GRIS, tam=8.5)
    caja(d, xs[3], y1, w, h1, 'Checador', 'entradas y salidas', colors.white, GRIS, tam=8.5)
    # fila 2: la vida del producto
    y2, h2 = H - 182, 62
    caja(d, xs[0], y2, w, h2, 'Unidades', 'kilo ↔ pieza ↔ metro\ncajas y millares', num=1, tam=8.5)
    caja(d, xs[1], y2, w, h2, 'Recetas y costo', 'materiales, qué sale,\netapas y simulador', num=2, tam=8.5)
    caja(d, xs[2], y2, w, h2, 'Órdenes', 'autorizar, liberar,\nsacar y devolver', num=4, tam=8.5)
    caja(d, xs[3], y2, w, h2, 'Mano de obra', 'reparto del checador\ny capacidad del mes', num=5, tam=8.5)
    for i in range(3):
        flecha(d, xs[i] + w + 2, y2 + h2 / 2, xs[i + 1] - 3, y2 + h2 / 2, AZUL)
    # fila 3
    y3, h3 = H - 318, 62
    caja(d, xs[0], y3, w, h3, 'Nómina → Empleados', 'cada persona se liga\na su trabajador', colors.white, GRIS, tam=8)
    caja(d, xs[1], y3, w, h3, 'Centros y recursos', 'máquinas y personas,\ntarifa, energía', VERDE_CL, VERDE, num=3, tam=8.5)
    caja(d, xs[2], y3, w, h3, 'Costo de la orden', 'material, gente,\nmáquina y energía', AMBAR_CL, AMBAR, tam=8.5)
    caja(d, xs[3], y3, w, h3, 'No absorbido', 'capacidad ociosa:\nal resultado del mes', AMBAR_CL, AMBAR, tam=8.5)
    flecha(d, xs[0] + w + 2, y3 + h3 / 2, xs[1] - 3, y3 + h3 / 2, GRIS, punteada=True)
    flecha(d, xs[1] + w + 2, y3 + h3 / 2, xs[2] - 3, y3 + h3 / 2, VERDE)
    d.add(String((xs[1] + w + xs[2]) / 2, y3 + h3 / 2 + 5, 'tarifas', fontName='Arial', fontSize=7, fillColor=VERDE, textAnchor='middle'))
    # verticales, con su etiqueta a la derecha de la linea
    def vert(x, ya, yb, color, txt):
        flecha(d, x, ya, x, yb, color)
        d.add(String(x + 5, (ya + yb) / 2 - 3, txt, fontName='Arial', fontSize=7, fillColor=color))
    vert(cx[0], y1 - 2, y2 + h2 + 3, GRIS, 'el producto')
    vert(cx[2], y1 - 2, y2 + h2 + 3, GRIS, 'aparta, saca y devuelve')
    vert(cx[3], y1 - 2, y2 + h2 + 3, GRIS, 'horas checadas')
    vert(cx[1], y3 + h3 + 2, y2 - 3, VERDE, 'centro y máquina')
    vert(cx[2] - 20, y2 - 2, y3 + h3 + 3, AMBAR, 'material')
    vert(cx[3], y2 - 2, y3 + h3 + 3, AMBAR, 'capacidad')
    flecha(d, xs[3] + 14, y2 - 2, xs[2] + w - 14, y3 + h3 + 3, AMBAR)
    d.add(String(xs[3] - 26, (y2 + y3 + h3) / 2 + 12, 'horas aplicadas', fontName='Arial', fontSize=7, fillColor=AMBAR, textAnchor='end'))
    # nota
    d.add(String(2, 22, 'Azul: lo que se captura en Producción, en el orden del número. Verde: lo que da precio al tiempo.',
                 fontName='Arial', fontSize=7.5, fillColor=GRIS))
    d.add(String(2, 10, 'Ámbar: lo que resulta. Gris: lo que ya existía en otros menús. Punteado: se liga una vez, a mano.',
                 fontName='Arial', fontSize=7.5, fillColor=GRIS))
    return d

def ciclo_orden():
    W, H = 7.4 * inch, 2.5 * inch
    d = Drawing(W, H)
    w, h, y = 84, 44, 96
    xs = [0, 108, 216, 324, 432]
    nombres = [('BORRADOR', 'se captura'), ('AUTORIZADA', 'alguien dijo que va'),
               ('LIBERADA', 'aparta material'), ('EN PROCESO', 'ya sacó material'),
               ('TERMINADA', 'ya no se fabrica')]
    gris_b = colors.HexColor('#9ca3af')
    for i, (n, s) in enumerate(nombres):
        caja(d, xs[i], y, w, h, n, s, AZUL_CL, AZUL, tam=8)
    etiquetas = ['Autorizar', 'Liberar', '1.er consumo', 'Terminar']
    for i in range(4):
        flecha(d, xs[i] + w + 2, y + h / 2, xs[i + 1] - 3, y + h / 2, AZUL)
        if etiquetas[i]:
            d.add(String(xs[i] + w + 12, y + h + 5, etiquetas[i], fontName='Arial', fontSize=7,
                         fillColor=AZUL, textAnchor='middle'))
    # regresar a borrador: por arriba
    ya = y + h + 24
    d.add(Line(xs[1] + w / 2, y + h, xs[1] + w / 2, ya, strokeColor=GRIS, strokeWidth=1))
    d.add(Line(xs[1] + w / 2, ya, xs[0] + w / 2, ya, strokeColor=GRIS, strokeWidth=1))
    flecha(d, xs[0] + w / 2, ya, xs[0] + w / 2, y + h + 2, GRIS, ancho=1)
    d.add(String((xs[0] + xs[1] + w) / 2, ya + 4, 'Regresar a borrador', fontName='Arial', fontSize=7, fillColor=GRIS, textAnchor='middle'))
    # cancelar
    caja(d, 180, 6, 140, 40, 'CANCELADA', 'con motivo; suelta lo apartado', ROJO_CL, ROJO, tam=8)
    for i in range(3):
        flecha(d, xs[i] + w / 2, y - 2, 214 + i * 24, 48, ROJO, punteada=True, ancho=0.8)
    caja(d, 432, 6, 84, 40, 'CERRADA', 'costo fijo', AMBAR_CL, AMBAR, tam=8)
    flecha(d, 474, y - 2, 474, 48, AMBAR)
    d.add(String(480, 66, 'Cerrar', fontName='Arial', fontSize=7, fillColor=AMBAR))
    # reanudar: de TERMINADA a EN PROCESO, por arriba
    yr = y + h + 24
    d.add(Line(xs[4] + w / 2, y + h, xs[4] + w / 2, yr, strokeColor=GRIS, strokeWidth=1))
    d.add(Line(xs[4] + w / 2, yr, xs[3] + w / 2, yr, strokeColor=GRIS, strokeWidth=1))
    flecha(d, xs[3] + w / 2, yr, xs[3] + w / 2, y + h + 2, GRIS, ancho=1)
    d.add(String((xs[3] + xs[4] + w) / 2, yr + 4, 'Reanudar', fontName='Arial', fontSize=7, fillColor=GRIS, textAnchor='middle'))
    return d

def flujo_mano_obra():
    W, H = 7.4 * inch, 2.1 * inch
    d = Drawing(W, H)
    w, h = 82, 56
    pasos = [('Checadas', 'kiosco: entrada,\ncomida, salida'),
             ('Jornada', 'horas del día\nen que entró'),
             ('Propuesta', 'por centro y\nfechas'),
             ('Corregir', 'el supervisor\ncuadra cada día'),
             ('Aplicar', 'fija la tarifa\ny cierra los días'),
             ('La orden', 'carga horas\ny pesos')]
    y = 70
    for i, (t, s) in enumerate(pasos):
        x = 4 + i * 88
        fondo = VERDE_CL if i == 4 else (AMBAR_CL if i == 5 else AZUL_CL)
        borde = VERDE if i == 4 else (AMBAR if i == 5 else AZUL)
        caja(d, x, y, w, h, t, s, fondo, borde, tam=8.5)
        if i < 5:
            flecha(d, x + w + 1, y + h / 2, x + 87, y + h / 2, AZUL)
    caja(d, 300, 4, 170, 46, 'Anular (con motivo)', 'la orden suelta las horas; el día\nqueda libre para repartirse otra vez',
         ROJO_CL, ROJO, tam=8)
    flecha(d, 4 + 4 * 88 + 41, y - 2, 420, 52, ROJO, punteada=True)
    flecha(d, 300, 30, 4 + 2 * 88 + 41, y - 2, ROJO, punteada=True)
    d.add(String(4, 40, 'Descartar: borra una propuesta', fontName='Arial', fontSize=7.5, fillColor=GRIS))
    d.add(String(4, 30, 'que no se aplicó.', fontName='Arial', fontSize=7.5, fillColor=GRIS))
    return d

# --- documento ---------------------------------------------------------------
def pie(c, doc):
    c.saveState()
    c.setFont('Arial', 7.5); c.setFillColor(GRIS)
    c.drawString(0.6 * inch, 0.45 * inch, 'GDM NEXO · Producción: mapa de flujo y funcionamiento · 27/12/2026')
    c.drawRightString(7.9 * inch, 0.45 * inch, f'Página {doc.page}')
    c.restoreState()

doc = BaseDocTemplate(SALIDA, pagesize=letter, leftMargin=0.6 * inch, rightMargin=0.6 * inch,
                      topMargin=0.6 * inch, bottomMargin=0.7 * inch,
                      title='Producción — mapa de flujo y funcionamiento', author='GDM NEXO')
doc.addPageTemplates([PageTemplate(id='p', frames=[Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id='f')],
                                   onPage=pie)])
S = []

# 1 ---------------------------------------------------------------------------
S += [P('Producción — mapa de flujo y funcionamiento', 'h1'),
      P('GDM NEXO · estado al 27/12/2026 · fases 1 a 8 del plan <i>docs/PRODUCCION_Y_COSTOS.md</i>', 'chico'),
      Spacer(1, 8),
      P('Este documento es para conocer el módulo y probarlo. Dice qué hace cada pantalla, en qué orden '
        'se captura la primera vez, cómo vive una orden, cómo llegan las horas de la gente al costo, quién '
        'puede hacer qué y, al final, un <b>guion de prueba</b> paso a paso con lo que debe salir.'),
      P('<b>La idea en una línea:</b> una receta dice qué lleva un producto; una orden la pone a trabajar '
        'con material real del almacén; el checador dice cuántas horas trabajó la gente y el sistema las '
        'reparte entre las órdenes; la máquina y la energía se cobran con el tiempo estándar de la receta. '
        'Lo que la capacidad no usó va al resultado del periodo, no al producto. Lo producido entra al almacén al '
        'costo estándar y, al cerrar la orden, el último lote absorbe la diferencia contra lo real. Al cerrarse, la orden '
        'hace <b>su póliza</b>.'),
      Spacer(1, 4),
      P('Qué está hecho y qué falta', 'h2'),
      tabla([
          ['#', 'Fase', 'Qué entrega', 'Estado'],
          ['1', 'Unidades y equivalencias', 'Kilo ↔ pieza ↔ metro por producto; cajas, millares; validador de orden de magnitud', 'Hecha'],
          ['2', 'Recetas y simulador', 'Fichas con versiones; costo teórico de un lote antes de fabricarlo', 'Hecha'],
          ['3', 'Centros, recursos y energía', 'Máquinas y personas, capacidad normal, tarifa por hora, fuentes de energía y conciliación de la factura', 'Hecha'],
          ['4', 'Órdenes y consumos', 'Orden, reservas, sacar y devolver material (baja el almacén de verdad)', 'Hecha'],
          ['5', 'Mano de obra, máquina y energía', 'Reparto de las horas del checador, máquina y energía estándar, capacidad del mes', 'Hecha'],
          ['6', 'Costeo y cierre', 'Entregas parciales al estándar, terminar, cerrar con el costo real; mermas y subproductos', 'Hecha'],
          ['7', 'Contabilización', 'Una póliza por orden al cerrarla; costo de ventas y ajustes de lo fabricado; puentes saldados cada mes; cuadre', 'Hecha'],
          ['8', 'Piloto', 'Papel de trabajo con fórmulas para cuadrar a mano; revisión de cierres (A4 y A5)', '<b>Lista hoy</b>; falta correrla con una empresa real'],
      ], [0.3 * inch, 1.7 * inch, 4.3 * inch, 1.0 * inch]),
      Spacer(1, 8),
      recuadro('<b>Hasta dónde llega hoy una orden:</b> hasta <b>CERRADA</b>. Se autoriza, se libera, se saca y '
               'devuelve material, se le cargan horas de gente, se entrega lo producido al almacén, se termina y se '
               'cierra con su costo unitario real, y <b>al cerrarse hace su póliza</b> (fase 7) con las cuentas que la '
               'empresa eligió en Asignación de cuentas → Producción.'),
      Spacer(1, 6),
      recuadro('<b>Producción es un módulo aparte.</b> El menú sólo aparece si la empresa tiene marcado «Producción» '
               '(Super Admin → Empresas) y el usuario también. Unidades y equivalencias no depende de él: es de Productos.',
               AZUL_CL, AZUL),
      PageBreak()]

# 2 ---------------------------------------------------------------------------
S += [P('El mapa general', 'h2'),
      P('Las seis pantallas del menú <b>Producción</b> y lo que toman de otros menús. Las flechas dicen qué '
        'dato pasa de una a otra.'),
      mapa_general(),
      Spacer(1, 6),
      P('Cómo leerlo', 'h3'),
      li('<b>De izquierda a derecha</b> va la vida de un producto: se le enseña a convertir unidades (1), se escribe su '
         'receta (2), se fabrica con una orden (4) y se le cargan las horas de la gente (5).'),
      li('<b>Abajo</b> (3) está lo que da precio al tiempo: dónde se trabaja, con qué máquina y quién, y cuánto cuesta su hora. '
         'Las recetas lo usan para decir en qué centro y máquina va cada etapa.'),
      li('<b>Arriba</b>, lo que ya existía: el producto, el almacén (sacar material baja las existencias y deja huella en el '
         'Kardex con el folio de la orden), el trabajador de Nómina y el checador.'),
      li('<b>Energía</b> vive junto a Centros y recursos: ahí se dan de alta la luz o el gas, su precio y sus facturas.'),
      PageBreak()]

# 3 ---------------------------------------------------------------------------
S += [P('Las pantallas, una por una', 'h2'),
      P('Todas están en el menú lateral <b>Producción</b>. Cada una trae arriba una barra «Relacionado» con las pantallas '
        'con que se conecta.'),
      tabla([
          ['Pantalla', 'Pestañas', 'Para qué', 'Necesita antes'],
          ['<b>Órdenes de producción</b>', 'Órdenes · Nueva orden · Revisión de cierres',
           'Lo que se va a fabricar. Autorizar, liberar (aparta material), sacar y devolver material, cancelar. '
           'En el detalle: insumos, <b>Lo producido</b> (entregar, terminar, cerrar), movimientos, historia y '
           '<b>Mano de obra, máquina y energía</b>; cerrada, la <b>Revisión del cierre</b>.',
           'Una receta con versión autorizada; almacén con existencias de los insumos.'],
          ['<b>Mano de obra y capacidad</b>', 'Reparto de horas · Capacidad del mes',
           'Proponer el reparto de las horas checadas de un centro y unas fechas; corregir; aplicar; anular. '
           'Ver lo usado y lo no absorbido de cada máquina y persona.',
           'Centro productivo; personas ligadas a su trabajador; checadas; órdenes en proceso con etapas de ese centro.'],
          ['<b>Contabilización</b>', 'Órdenes por contabilizar · Costo de ventas · Puentes del mes · Cuadre',
           'Las órdenes cerradas cuya póliza espera (y por qué); el costo de ventas y los ajustes de lo fabricado de un mes '
           'terminado; saldar los puentes; el cuadre póliza = orden = kardex; el botón <b>Papel de trabajo</b> (Excel para cuadrar a mano).',
           'Las once cuentas en Contabilidad → Asignación de cuentas → Producción. Sólo con «ver costos».'],
          ['<b>Recetas y costo</b>', 'Materiales · Qué sale · Operaciones · Simular',
           'Qué lleva un producto y en qué cantidad base; qué sale (principal y subproductos); las etapas con su centro, '
           'máquina y minutos; la <b>merma normal</b> (%); el simulador da el costo de un lote.',
           'Los productos (insumos y terminado); equivalencias si la receta usa otra unidad.'],
          ['<b>Centros de costo y recursos</b>', 'Centros de costo · Recursos · Capacidad usada',
           'Centros (productivo, servicio, gasto); máquinas, personas y herramientas con su capacidad normal; '
           '<b>Tarifa</b> por hora; <b>Consumo</b> de energía de cada máquina; la persona se liga a su trabajador.',
           'Para el consumo: la fuente de energía. Para ligar: el trabajador en Nómina.'],
          ['<b>Energía</b>', 'Fuentes · Comparar · Facturas · Conciliar',
           'Luz, gas y combustibles llevados a kWh y su precio; comparar fuentes; capturar facturas y conciliarlas contra '
           'lo que estimaron las órdenes del mes.', 'Nada (es de las primeras).'],
          ['<b>Unidades y equivalencias</b>', 'Equivalencias · Presentaciones · Convertir',
           'Cuántas piezas trae un kilo, cuánto pesa un metro; cajas y millares; probar una conversión.',
           'El producto dado de alta.'],
      ], [1.35 * inch, 1.25 * inch, 3.05 * inch, 1.65 * inch]),
      Spacer(1, 8),
      P('El orden para la primera vez', 'h3'),
      tabla([
          ['Paso', 'Dónde', 'Qué'],
          ['1', 'Almacén → Productos', 'Insumos y producto terminado, con su unidad.'],
          ['2', 'Producción → Unidades', 'Sólo si la receta pide en otra unidad que la del almacén (kilos de algo que se guarda en piezas).'],
          ['3', 'Producción → Energía', 'La fuente (luz) y su precio por kWh.'],
          ['4', 'Producción → Centros y recursos', 'Centro productivo; máquina con horas normales, su Tarifa y su Consumo; persona ligada a su trabajador, con su Tarifa.'],
          ['5', 'Producción → Recetas', 'Materiales, qué sale, etapas con centro, máquina y minutos; merma normal; simular; autorizar.'],
          ['6', 'Almacén', 'Existencias de los insumos (compra o ajuste).'],
          ['7', 'Producción → Órdenes', 'Nueva orden → autorizar → liberar → sacar material.'],
          ['8', 'Checador', 'La gente checa entrada y salida.'],
          ['9', 'Producción → Mano de obra', 'Proponer, revisar, aplicar. Ver el costo en la orden y la capacidad del mes.'],
          ['10', 'Contabilidad → Asignación de cuentas → Producción', 'Las once cuentas de la póliza (antes de cerrar la primera orden).'],
          ['11', 'Producción → Órdenes', 'Lo producido: entregar al almacén, terminar, calcular el cierre y cerrar. Sale la póliza.'],
      ], [0.5 * inch, 2.0 * inch, 4.8 * inch]),
      PageBreak()]

# 4 ---------------------------------------------------------------------------
S += [P('La vida de una orden', 'h2'),
      ciclo_orden(),
      Spacer(1, 6),
      tabla([
          ['Paso', 'Qué hace', 'Qué toca', 'Permiso'],
          ['Nueva orden', 'Elige la receta (versión autorizada), cantidad y almacenes de insumos y de terminado. Nace en BORRADOR con folio OP-######.',
           'Nada del almacén.', 'produccion:ordenes'],
          ['Autorizar', 'Alguien revisó y dijo que va. Se puede regresar a borrador para editarla.', 'Nada todavía.', 'produccion:autorizar'],
          ['Liberar', 'Congela la receta en la orden y <b>aparta</b> el material. Antes enseña un repaso de lo que hay y lo que falta; '
           'se puede liberar aunque falte, a sabiendas.', 'Reservas: lo apartado deja de estar disponible para otras órdenes.', 'produccion:ordenes'],
          ['Sacar material', 'Baja del almacén lo que se usa, una parte hoy y el resto después. El primer consumo la pasa a EN PROCESO '
           'y fija su fecha de inicio (la que decide con qué tarifas se costea).', 'Existencias, Kardex, costo del material.', 'produccion:consumir'],
          ['Devolver', 'Regresa al almacén lo que sobró. Es un consumo al revés. Se puede aún en TERMINADA.', 'Existencias, Kardex.', 'produccion:consumir'],
          ['Entregar', 'Lo que ya salió: piezas buenas, merma y subproductos. Las buenas entran al almacén al <b>costo estándar</b> '
           '(se fija con la primera entrega); los subproductos, al valor de la receta. Sólo EN PROCESO.',
           'Existencias y Kardex del terminado.', 'produccion:cerrar'],
          ['Terminar', 'Ya no se fabrica más. Suelta lo apartado. <b>Reanudar</b> la regresa a EN PROCESO.', 'Reservas.', 'produccion:cerrar'],
          ['Cerrar', 'Calcula lo real, da entrada a lo último y fija el costo. «Calcular el cierre» enseña los números sin guardar nada. '
           'Si la merma pasa de la tolerancia de la receta, pide motivo.',
           'Existencias, Kardex; foto del costo.', 'produccion:cerrar'],
          ['Cancelar', 'Con motivo obligatorio. Suelta lo apartado. Lo ya sacado <b>no</b> regresa solo: hay que devolverlo.',
           'Reservas.', 'produccion:ordenes'],
      ], [0.95 * inch, 3.15 * inch, 1.7 * inch, 1.5 * inch]),
      Spacer(1, 8),
      recuadro('<b>Reintentar no duplica.</b> Cada captura de material lleva una clave; si la red falla y se vuelve a mandar, '
               'el servidor reconoce la misma captura y no saca el material dos veces. Lo mismo con las entregas, '
               'y cerrar dos veces devuelve el mismo costo.', AZUL_CL, AZUL),
      PageBreak()]

# 5 ---------------------------------------------------------------------------
S += [P('Mano de obra: del checador a la orden', 'h2'),
      P('Decidido el 27/12/2026: <b>reparto automático</b>. El operario no marca orden en el kiosco; el sistema '
        'reparte sus horas y el supervisor las corrige antes de aplicarlas.'),
      flujo_mano_obra(),
      P('1. Las horas de cada día', 'h3'),
      li('Salen de las checadas del trabajador ligado a la persona (Centros y recursos → renglón de la persona).'),
      li('La jornada es del día en que <b>entró</b>, en hora de México: un turno de 22:00 a 06:00 es del primer día.'),
      li('La comida no cuenta. Si salió a comer y no checó el regreso, cuenta hasta la comida.'),
      li('<b>Sin salida, el día vale cero</b> y se avisa: el sistema nunca inventa una hora. Un tramo de más de 16 horas se toma '
         'como una checada que falta. Si ayer no checó la salida, ayer vale cero y hoy sí cuenta.'),
      P('2. La propuesta', 'h3'),
      li('Se elige un centro <b>productivo</b> y un rango de fechas (hasta 31 días, sólo días que ya pasaron, hoy incluido).'),
      li('Entran las personas de ese centro ligadas a un trabajador, y las órdenes EN PROCESO cuyas etapas de ese centro '
         'pidan minutos de gente (una etapa sin centro toma el de la orden).'),
      li('Cada día se reparte entre las órdenes que ya habían empezado ese día, en proporción a las horas estándar de gente '
         'de cada una (minutos de la receta × escala de la orden). El reparto suma exacto lo checado; el redondeo va a la '
         'orden de mayor peso.'),
      li('Si ese día no había ninguna orden, las horas quedan <b>sin orden</b>: no se pierden, se ven en la capacidad.'),
      P('3. Corregir y aplicar', 'h3'),
      li('Se cambian las horas de cada renglón. Lo que no fue a ninguna orden se pone en «horas sin orden».'),
      li('Un día que no suma lo checado se marca en rojo y <b>no deja aplicar</b>.'),
      li('Al aplicar se <b>fotografía la tarifa</b> de cada persona en cada día: cambiar la tarifa después no reescribe lo hecho. '
         'Aplicar dos veces no repite nada.'),
      li('<b>Un día de una persona se reparte una sola vez.</b> Si otro reparto ya lo tomó, el sistema dice cuál. Para cambiarlo '
         'se anula aquel, con motivo; la historia de cada orden lo cuenta.'),
      PageBreak()]

# 6 ---------------------------------------------------------------------------
S += [P('Cómo se arma el costo de una orden', 'h2'),
      P('En el detalle de la orden, sección <b>Mano de obra, máquina y energía</b>:'),
      tabla([
          ['Concepto', 'De dónde sale', 'Cuándo'],
          ['Material', 'Lo que salió del almacén al costo de su salida, menos lo devuelto.', 'Real, al sacar.'],
          ['Mano de obra', 'Horas aplicadas por reparto × la tarifa fotografiada de cada persona y día.', 'Real, al aplicar.'],
          ['Máquina', 'Minutos de máquina de la receta × escala de la orden ÷ 60 × tarifa de la máquina vigente el día en que la orden empezó.', 'Estándar.'],
          ['Energía', 'Horas de máquina × consumo declarado (o por unidad producida), llevado a kWh × precio vigente de la fuente.', 'Estándar.'],
      ], [1.1 * inch, 4.9 * inch, 1.3 * inch]),
      Spacer(1, 6),
      P('Un ejemplo con números (los del ensayo, datos inventados)', 'h3'),
      P('Receta: 250 bolsas llevan 1 kg de pellet, 30 min de extrusora y 45 min de gente. Orden de 1,000 bolsas: escala 4. '
        'Operario: $50/h + 40% de prestaciones = <b>$70/h</b>. Extrusora: <b>$40/h</b> de depreciación; su tarifa traía además '
        '$5/h de energía, pero como tiene consumo declarado (10 kWh por hora) esos $5 se quitan para no cobrar la luz dos veces. Luz a $3/kWh.'),
      tabla([
          ['Concepto', 'Cálculo', 'Importe'],
          ['Material', '1 kg × $40.00 (lo que se sacó)', '$40.00'],
          ['Mano de obra', '8 h + 3.2 h + 6.4 h = 17.6 h aplicadas × $70.00', '$1,232.00'],
          ['Máquina', '30 min × 4 ÷ 60 = 2 h × $40.00', '$80.00'],
          ['Energía', '2 h × 10 kWh = 20 kWh × $3.00', '$60.00'],
          ['<b>Total hasta hoy</b>', '', '<b>$1,412.00</b>'],
      ], [1.4 * inch, 4.4 * inch, 1.5 * inch]),
      Spacer(1, 4),
      P('La receta pedía 3 h de gente (45 min × 4 = 180 min) y se aplicaron 17.6: la orden lo avisa («más de lo estándar»). '
        'Las 3.2 y 6.4 h son de días en que había dos órdenes y las horas se partieron entre ellas.', 'chico'),
      P('La capacidad del mes', 'h3'),
      P('Para cada máquina y persona con tarifa vigente: horas normales del mes, horas usadas (personas: las aplicadas a órdenes; '
        'máquinas: las estándar de las órdenes que <b>empezaron</b> ese mes), ocupación, lo absorbido y <b>lo no absorbido</b>. '
        'Ejemplo: la extrusora tiene 100 h normales y en el mes usó 2.5 h (esta orden y otra más chica del ensayo): 97.5 h × $40.00 = <b>$3,900.00</b> no absorbidos, que van al '
        'resultado del periodo, no al costo del producto. Las órdenes canceladas no cuentan.'),
      P('Energía: la conciliación', 'h3'),
      P('En Energía → Conciliar, la factura del mes se compara contra lo que estimaron las órdenes de ese mes '
        '(horas estándar × consumo de cada máquina). La diferencia <b>no se reparte sola</b>: una persona decide, con nombre y fecha.'),
      PageBreak()]

# 6b --------------------------------------------------------------------------
S += [P('El cierre: del costo estándar al costo real', 'h2'),
      P('Decidido el 27/12/2026: <b>entregas al estándar y ajuste al cierre</b>. Lo producido entra al almacén conforme '
        'sale, sin esperar a que la orden acabe, a un costo estándar; al cerrar se calcula lo real y la diferencia la '
        'absorbe el último lote.'),
      tabla([
          ['Paso', 'Cómo se calcula'],
          ['Real de la orden', 'Material neto + mano de obra aplicada + máquina + energía.'],
          ['Menos subproductos', 'Lo que se recupera (recorte, retal), a su valor de la receta.'],
          ['Costo por unidad procesada', '(Real − subproductos) ÷ (buenas + merma).'],
          ['Merma normal', 'Hasta el % de la receta sobre lo procesado: se queda en el costo de las buenas.'],
          ['Merma anormal', 'Lo que pasa de la tolerancia × costo por unidad procesada. <b>Va al resultado del periodo</b>, no al '
           'producto, y exige motivo.'],
          ['Distribuible', 'Real − subproductos − merma anormal. Unitario = distribuible ÷ buenas.'],
          ['Último lote', 'Distribuible − lo que ya entró al estándar. Si sale negativo, el lote entra en cero y el resto '
           'queda como <b>variación del periodo</b>.'],
      ], [1.9 * inch, 5.4 * inch]),
      Spacer(1, 6),
      P('Un ejemplo con números (los de la prueba en pantalla, datos inventados)', 'h3'),
      P('Orden de 1,000 clavos. Material $400.00 y máquina $40.00: real <b>$440.00</b>. Se recuperaron 0.4 kg de recorte a $5.00: '
        '<b>$2.00</b>. Buenas 900, merma 100: procesadas 1,000, a ($440.00 − $2.00) ÷ 1,000 = <b>$0.438</b> cada una. La receta '
        'tolera 5% (50 piezas); las otras 50 son merma anormal: 50 × $0.438 = <b>$21.90</b> al resultado. Distribuible '
        '$440.00 − $2.00 − $21.90 = <b>$416.10</b>; unitario $416.10 ÷ 900 = <b>$0.462333</b>. Ya habían entrado 500 al '
        'estándar por $288.75; el último lote de 400 entra por $416.10 − $288.75 = <b>$127.35</b>. Variación: $0.00.'),
      P('Y el criterio 1 del plan, que está en las pruebas: 13,850 buenas con $1,977.80 distribuibles dan $0.142801.', 'chico'),
      Spacer(1, 4),
      recuadro('<b>No se cierra si:</b> la orden no está TERMINADA; hay un reparto de horas sin aplicar que la toca '
               '(«Aplícalo o descártalo antes de cerrar»); falta una tarifa o un dato para costear la máquina o la energía; '
               'o hay merma anormal sin motivo. Cerrada, la orden ya no recibe material, horas ni entregas.'),
      PageBreak()]

# 6c --------------------------------------------------------------------------
S += [P('La póliza: de la orden a la contabilidad', 'h2'),
      P('Decidido el 27/12/2026: <b>una póliza por orden, al cerrarla</b>. Lleva todo lo de la orden de una vez. Las cuentas '
        'las elige cada empresa en <b>Contabilidad → Asignación de cuentas → Producción</b>: el sistema no trae ningún número '
        'de cuenta ni adivina uno.'),
      tabla([
          ['Renglón', 'Cargo', 'Abono'],
          ['Material', 'Producción en proceso', 'Almacén de materias primas'],
          ['Mano de obra', 'Producción en proceso', 'Mano de obra aplicada (puente)'],
          ['Máquina y energía', 'Producción en proceso', 'Indirectos aplicados (puente)'],
          ['Entradas al almacén', 'Almacén de producto terminado (buenas, subproductos, recuperables)', ''],
          ['Merma anormal', 'Merma anormal (resultado)', ''],
          ['Variación', 'Variación del periodo si faltó', 'Variación del periodo si sobró'],
          ['Cierre', '', 'Producción en proceso: el costo de la orden completo'],
      ], [1.6 * inch, 2.9 * inch, 2.8 * inch]),
      Spacer(1, 4),
      P('Producción en proceso se carga y se descarga en la misma póliza: <b>siempre queda en cero</b>. Mientras la orden no '
        'se cierra, la contabilidad no ve el material sacado (el kardex sí); la pestaña Cuadre enseña esa diferencia.', 'chico'),
      P('Un ejemplo (datos inventados del ensayo)', 'h3'),
      P('Orden de clavos: material $360.00, mano de obra $560.00, cortadora $40.00 = <b>$960.00</b>. Entraron al almacén '
        '$346.50 al estándar, $610.50 en el último lote y $3.00 de recorte = $960.00. La póliza: cargo a producción en proceso '
        '$960.00 en tres renglones; abonos a materias primas $360.00, al puente de mano de obra $560.00 y al de indirectos $40.00; '
        'cargo a terminados $960.00 y abono a producción en proceso $960.00. Sumas iguales: $1,920.00.'),
      P('Los puentes, cada mes', 'h3'),
      P('La nómina ya cargó el sueldo al gasto y la depreciación la máquina. Con el mes terminado, en Contabilización → Puentes '
        'del mes se ve lo aplicado contra lo real (nómina cerrada de la gente ligada; depreciación de las máquinas ligadas más '
        'la energía del mes) y <b>Saldar</b> carga al puente y abona a la cuenta de gasto que elegiste: el puente queda en cero y '
        'lo que la producción no absorbió se queda en el gasto, a la vista. Si una orden de un mes ya saldado se contabiliza '
        'tarde, el resto lo recoge el mes siguiente.'),
      P('El costo de ventas de lo fabricado', 'h3'),
      P('Con el mes terminado, Contabilización → Costo de ventas suma las salidas por venta de lo fabricado menos sus '
        'devoluciones, al costo del kardex: cargo a costo de ventas, abono a terminados. Lo que salió del almacén <b>sin '
        'venderse</b> (ajuste, merma de almacén, robo, dañado) menos lo que entró por ajuste va, en la misma póliza, a la '
        'cuenta de ajustes de terminados. Lo de reventa no entra. Una vez por mes.'),
      recuadro('<b>La póliza espera, la orden no:</b> si falta una cuenta o el mes está cerrado en contabilidad, la orden se '
               'cierra igual y su póliza queda en Contabilización → Órdenes por contabilizar, con el motivo. Cerrar dos veces o '
               'contabilizar dos veces hace <b>una</b> póliza. Si se borra la póliza en el Libro diario, la orden regresa a '
               'pendientes.'),
      PageBreak()]

# 6d --------------------------------------------------------------------------
S += [P('El piloto: cuadrar a mano y revisar los cierres', 'h2'),
      P('<b>El papel de trabajo.</b> En Contabilización, con el mes elegido, «Papel de trabajo» baja un Excel de nueve hojas: '
        'Órdenes, Material, Mano de obra, Entregas, Pólizas, Puentes, Kardex, Cuadre y un Léeme. Junto a cada cifra de NEXO hay una '
        'columna <b>«a mano»</b> que es una fórmula de Excel sobre los datos de origen, y una <b>«Diferencia»</b> que debe dar cero. '
        'El contador no tiene que creerle a NEXO: recalcula en la hoja.'),
      tabla([
          ['Cuadre', 'Debe dar'],
          ['1. Material', 'Hoja Material = columna Material de Órdenes = abono a materias primas en Pólizas.'],
          ['2. Mano de obra', 'Hoja Mano de obra = columna Mano de obra de Órdenes = abono al puente de mano de obra.'],
          ['3. Terminados', 'Entregado + última entrega + subproductos = cargo a terminados.'],
          ['4. Producción en proceso', 'Cargos − abonos = 0.'],
          ['5. Puentes', 'Saldo al cierre en cero después de saldarlos.'],
          ['6. Costo de ventas', 'Ventas − devoluciones del kardex = costo de ventas de lo fabricado.'],
      ], [1.9 * inch, 5.4 * inch]),
      Spacer(1, 6),
      P('<b>La revisión del cierre</b> (agentes A4 y A5 del plan). Es aritmética, sin inteligencia artificial: explica y avisa, '
        'no cambia nada. En cada orden cerrada y en Órdenes → «Revisión de cierres»:'),
      li('<b>Por qué se movió el costo:</b> el unitario contra la orden anterior de la misma receta, partido en precio y consumo de '
         'cada insumo, mano de obra, máquina y energía, subproductos y merma anormal. Los factores suman <b>exacto</b> el cambio.'),
      li('<b>La merma fuera de patrón:</b> la merma de la orden contra los últimos doce lotes de la receta. Con menos de tres no '
         'hay patrón. Si se sale por arriba (material que se va por otro lado) o por abajo (merma sin capturar), también lo dice el '
         'aviso del cierre.'),
      P('Un ejemplo hecho a mano: el lote anterior costó $0.5600 por pieza y éste $0.6210 (+10.9%). El alambre subió de $40 a $42 '
        'el kilo: +$0.0210. Se usaron 10.5 kg en vez de 10 para las mismas mil piezas (la merma pasó de 2.9% a 4.0%): +$0.0200. '
        'La mano de obra pasó de $100 a $120: +$0.0200. Suma: +$0.0610.', 'chico'),
      recuadro('<b>El piloto con una empresa real</b> está listo para correrse y no se ha corrido: una empresa, un producto, un mes '
               'completo. La guía paso a paso y qué prueba cubre cada uno de los catorce criterios del plan están en '
               '<i>docs/PILOTO_PRODUCCION.md</i>.', AZUL_CL, AZUL),
      PageBreak()]

# 7 ---------------------------------------------------------------------------
S += [P('Quién puede hacer qué', 'h2'),
      P('El menú Producción aparece si la empresa y el usuario tienen el módulo <b>Producción</b> (el grupo de trabajo '
        'PRODUCCION ya lo trae). Lo que puede hacer ahí lo deciden ocho capacidades (Usuarios → Permisos). Cada pantalla '
        'avisa qué no se puede y qué capacidad pedir.'),
      tabla([
          ['Capacidad', 'Sirve para', 'Plantillas'],
          ['produccion:catalogos', 'Centros, recursos, fuentes de energía; ligar personas a trabajadores.', 'Jefe'],
          ['produccion:recetas', 'Recetas en borrador, merma normal incluida.', 'Jefe'],
          ['produccion:autorizar', 'Autorizar recetas y órdenes, o regresarlas a borrador.', 'Jefe'],
          ['produccion:ordenes', 'Crear, liberar y cancelar órdenes.', 'Jefe, Operador'],
          ['produccion:consumir', '<b>Sacar y devolver</b> material (baja existencias).', 'Jefe, Operador, Almacén'],
          ['produccion:mano_obra', 'Repartir horas del checador y ver la capacidad (enseña cuántas horas checó cada quien).', 'Jefe'],
          ['produccion:cerrar', 'Entregar lo producido, terminar, reanudar y cerrar.', 'Jefe, Operador'],
          ['produccion:costos', '<b>Ver</b> costos, tarifas e importes; capturar tarifas y precios; <b>Contabilización</b> (pólizas, costo de ventas, puentes, papel de trabajo); el desglose en pesos de la revisión del cierre. <b>No la hereda un gerente.</b>', 'Jefe'],
      ], [1.6 * inch, 4.4 * inch, 1.3 * inch]),
      Spacer(1, 4),
      P('Sin <b>produccion:costos</b> el servidor quita los importes antes de mandarlos: la pantalla enseña «—» (nunca $0.00) '
        'y esconde las pestañas de dinero (Capacidad usada, Comparar, Facturas, Conciliar). El operador captura y entrega sin '
        'ver cuánto cuesta nada.', 'chico'),
      Spacer(1, 10),
      P('Avisos que vas a ver y qué significan', 'h2'),
      tabla([
          ['Aviso', 'Qué pasa', 'Qué hacer'],
          ['«… no está ligada a un trabajador de nómina»', 'Esa persona no entra al reparto.', 'Centros y recursos → Recursos → su renglón → elegir el trabajador.'],
          ['«… tiene entrada y no tiene salida: ese día cuenta cero»', 'Le falta una checada.', 'Corregir la checada en el checador o repartir otro día.'],
          ['«Ninguna orden en proceso pide tiempo de gente en …»', 'Todo queda sin orden.', 'Revisar que las etapas de la receta tengan ese centro y minutos de gente, y que la orden ya haya sacado material.'],
          ['«No cuadra: el DD/MM/AAAA …»', 'Lo repartido de ese día no suma lo checado.', 'Ajustar renglones o poner horas sin orden.'],
          ['«… ya se repartió en el reparto del …»', 'Ese día ya está aplicado en otro reparto.', 'Anular aquel si hay que cambiarlo.'],
          ['«… no tiene tarifa vigente el …»', 'Sin tarifa no hay costo.', 'Capturar la tarifa con vigencia desde ese día o antes.'],
          ['«… no dice en qué máquina se hace»', 'Esa etapa tiene minutos de máquina pero no se costea.', 'Recetas → Operaciones: elegir la máquina (en una versión nueva).'],
          ['«… se usó el consumo y se quitó la energía de la tarifa»', 'Es informativo: no se cobra la luz dos veces.', 'Nada.'],
          ['«Hay un reparto de horas sin aplicar que le toca a …»', 'No deja cerrar: esas horas se perderían.', 'Mano de obra → aplicar o descartar ese reparto.'],
          ['«Hay … de merma anormal y su costo sale al resultado…»', 'La merma pasó la tolerancia de la receta.', 'Escribir el motivo y cerrar.'],
          ['«Esa captura ya se había aplicado, pero con otras cantidades…»', 'Se reenvió una entrega cambiada.', 'Recargar la orden y capturar de nuevo.'],
          ['«La póliza quedó PENDIENTE: Falta asignar…»', 'La orden se cerró; su póliza espera.', 'Asignación de cuentas → Producción; luego Contabilización → Contabilizar las listas.'],
          ['«… no ha terminado: se contabiliza a partir del día 1 siguiente»', 'Costo de ventas y puentes son de meses completos.', 'Esperar al mes siguiente.'],
      ], [2.4 * inch, 2.1 * inch, 2.8 * inch]),
      PageBreak()]

# 8 ---------------------------------------------------------------------------
pasos = [
    ('Preparar', [
        ('Productos', 'Almacén → Productos: «PRUEBA Pellet» (unidad KGM) y «PRUEBA Bolsa» (unidad H87, pieza).', 'Aparecen en el catálogo.'),
        ('Existencias', 'Dale existencia al pellet en un almacén (compra o ajuste): 50 kg a $40.', 'Existencias: 50 kg disponibles.'),
        ('Trabajador', 'Nómina → Empleados: un trabajador de prueba, con su checador listo para checar.', 'Existe y puede checar.'),
    ]),
    ('Centros, recursos y energía', [
        ('Fuente', 'Energía → Fuentes: «Luz» eléctrica, compra en kWh, precio $3.00 por kWh.', 'La fuente aparece con su precio vigente.'),
        ('Centro', 'Centros y recursos → Centros de costo: «L1 · Línea de prueba», tipo Productivo.', 'Centro productivo.'),
        ('Máquina', 'Recursos: «EXT · Extrusora», Máquina, centro L1, 100 horas normales al mes.', 'Renglón con botones Tarifa y Consumo.'),
        ('Tarifa máquina', 'Tarifa: depreciación $40/h (y si quieres, energía $5/h para ver el aviso).', 'Vigente: $40.00/h (o $45.00/h).'),
        ('Consumo', 'Consumo: Luz, 10 kWh por hora de máquina.', 'El panel lo enlista.'),
        ('Persona', 'Recursos: «OP · Operario», Persona, centro L1, 200 h normales; Trabajador de nómina: el de prueba.', 'Renglón con el trabajador elegido (sin ámbar).'),
        ('Tarifa persona', 'Tarifa: costo directo $50/h, prestaciones 40%.', 'Vigente: $70.00/h.'),
        ('Repetido', 'Prueba: crea otra persona e intenta ligarla al mismo trabajador.', 'En el selector aparece apagado; el servidor lo rechaza («ya es la persona OP»).'),
    ]),
    ('Receta', [
        ('Receta', 'Recetas → + Nueva: «PRUEBA Bolsa», lote base 250 piezas.', 'Versión 1 en borrador.'),
        ('Materiales', 'Materiales: Pellet, 1 KGM.', 'Un renglón.'),
        ('Qué sale', 'Qué sale: Bolsa, principal, 250 piezas.', 'Un renglón principal.'),
        ('Etapa', 'Operaciones: orden 10, «Extrusión», 30 min de máquina, 45 de gente, Máquina: EXT (el centro se pone solo: L1).', 'Etapa con centro L1 y máquina EXT.'),
        ('Centro de gasto', 'Prueba: crea un centro «Oficina» tipo Gasto e intenta ponerlo en una etapa.', 'Lo rechaza: «no es un centro productivo».'),
        ('Merma normal', 'En la cabecera de la versión: Merma normal 5 → Guardar.', '«Merma normal: hasta 5% de lo procesado».'),
        ('Simular', 'Simular 1,000 piezas.', 'Materiales $160.00 (4 kg); Máquina 2 h · $80.00; Energía 20 kWh · $60.00. La gente no se estima: sale del checador.'),
        ('Autorizar', 'Autorizar la versión.', 'Versión 1 autorizada: ya no se edita.'),
    ]),
    ('Orden', [
        ('Nueva', 'Órdenes → Nueva orden: receta PRUEBA Bolsa, 1,000 piezas, almacén de insumos y de terminado.', 'BORRADOR, folio OP-######.'),
        ('Autorizar', 'Autorizar.', 'AUTORIZADA.'),
        ('Liberar', 'Liberar (lee el repaso).', 'LIBERADA; el pellet queda apartado (4 kg).'),
        ('Sacar', 'Mover material → Sacar del almacén: 1 kg de pellet.', 'EN PROCESO; existencias bajan 1 kg; el Kardex dice el folio.'),
        ('Costo', 'Baja a «Mano de obra, máquina y energía».', 'Material $40.00; máquina 2 h $80.00; energía 20 kWh $60.00; aviso «todavía no se le aplica mano de obra».'),
    ]),
    ('Mano de obra', [
        ('Checar', 'El trabajador de prueba checa entrada y, al rato, salida (hoy).', 'Dos checadas.'),
        ('Proponer', 'Mano de obra y capacidad → Reparto de horas: centro L1, desde y hasta hoy → Proponer.', 'PROPUESTO; todas las horas del día a la orden.'),
        ('Mañana', 'Prueba: proponer hasta mañana.', 'Lo rechaza: «no se pueden repartir días que no han pasado».'),
        ('Descuadrar', 'Baja las horas de la orden a la mitad.', 'El día se pone rojo y Aplicar se apaga.'),
        ('Sin orden', '«+ horas sin orden» con la otra mitad → Poner.', 'Cuadra; Aplicar se enciende.'),
        ('Aplicar', 'Aplicar a las órdenes → Aceptar.', 'APLICADO; tarifa $70.00 en cada renglón; importes calculados.'),
        ('Repetir', 'Propón otra vez el mismo día.', '«No hay horas que repartir… ya se repartió».'),
        ('En la orden', 'Abre la orden.', 'Mano de obra con las horas aplicadas a $70.00; total actualizado; aviso si difiere de las 3 h estándar.'),
        ('Capacidad', 'Capacidad del mes: el mes actual.', 'Operario: horas a órdenes y sin orden. Extrusora: 2 h usadas de 100, 98 h × $40 = $3,920.00 no absorbidos.'),
        ('Anular', 'Abre el reparto aplicado, escribe el motivo → Anular → Aceptar.', 'ANULADO; la orden deja de cargar esas horas; el día se puede proponer de nuevo.'),
        ('Descartar', 'Propón otra vez y Descartar.', 'La propuesta desaparece de la lista.'),
    ]),
    ('Entregar, terminar y cerrar', [
        ('Entregar', 'En la orden, Lo producido: 400 piezas buenas → Entregar al almacén.', 'Renglón «Buenas» con su costo estándar; existencias de la bolsa suben 400; Kardex con el folio.'),
        ('Repetir', 'Recarga la página.', 'Una sola entrega de 400: no se duplicó.'),
        ('Devolver', 'Devolver al almacén lo que no se usó (si sacaste de más).', 'Existencias suben; el material de la orden baja.'),
        ('Terminar', 'Terminar la orden → Aceptar.', 'TERMINADA; suelta lo apartado; aparece Reanudar.'),
        ('Calcular', 'Buenas 500, merma 100 → Calcular el cierre.', 'Merma anormal 50 (100 − 5% de 1,000), con su importe; unitario real; costo del último lote; variación.'),
        ('Sin motivo', 'Cerrar y fijar el costo, sin motivo.', 'Lo rechaza: pide el motivo de la merma anormal.'),
        ('Cerrar', 'Escribe el motivo → Cerrar y fijar el costo → Aceptar.', 'CERRADA; «Costo fijado al cierre»; desaparecen los botones de material y entregas.'),
        ('Sin costos', 'Entra con un usuario del grupo Producción sin «ver costos».', 'La misma orden sin un solo importe: «—» donde iba dinero.'),
        ('Cancelar', 'En otra orden de prueba: Cancelar con motivo.', 'CANCELADA; suelta lo apartado; avisa si queda material fuera.'),
    ]),
    ('Contabilizar', [
        ('Sin cuentas', 'Antes de asignar cuentas, cierra una orden de prueba.', 'Se cierra; el aviso dice «La póliza quedó PENDIENTE» y qué cuentas faltan.'),
        ('Cuentas', 'Contabilidad → Asignación de cuentas → Producción: elige las once cuentas de tu catálogo.', '«Están todas».'),
        ('Pendientes', 'Producción → Contabilización → Órdenes por contabilizar: «Ver la póliza» y luego «Contabilizar las listas».', 'La póliza cuadra; la orden desaparece de la lista.'),
        ('Otra vez', 'Cierra otra orden.', 'El aviso dice «Se asentó la póliza N».'),
        ('Cuadre', 'Pestaña Cuadre, el mes del cierre.', 'Palomitas en material y entradas; producción en proceso $0.00.'),
        ('Puentes', 'Puentes del mes, un mes ya terminado con órdenes cerradas → Saldar.', 'Saldo del puente $0.00 y «Saldado: póliza N».'),
        ('Costo de ventas', 'Costo de ventas, un mes terminado en que se vendió lo fabricado → Contabilizar.', 'Póliza por el total; lo de reventa no aparece.'),
    ]),
    ('Piloto', [
        ('Papel', 'Contabilización, el mes del cierre → Papel de trabajo.', 'Baja el Excel; en cada hoja la «Diferencia» da 0.00.'),
        ('A mano', 'Haz los seis cuadres del Léeme con la hoja abierta.', 'Los seis cierran.'),
        ('Revisión', 'Cierra otra orden de la misma receta y ábrela.', 'Revisión del cierre: por qué se movió el costo contra la anterior.'),
        ('Merma', 'Con tres lotes cerrados, cierra uno con mucha más merma.', 'El aviso del cierre dice «Se sale del patrón por arriba».'),
        ('Pólizas', 'Contabilidad → Pólizas → pestaña Producción.', 'Las pólizas de producción del mes con sus partidas.'),
    ]),
]
S += [P('Guion de prueba paso a paso', 'h2'),
      P('Con datos de prueba en una empresa de prueba. Cada paso dice qué hacer y qué debe salir; si sale otra cosa, anota el '
        'número del paso y el texto del aviso. Las cifras suponen las tarifas y consumos de este guion.')]
n = 0
for bloque, items in pasos:
    filas = [['#', 'Paso', 'Qué hacer', 'Qué debe salir']]
    for (t, hacer, sale) in items:
        n += 1
        filas.append([str(n), f'<b>{t}</b>', hacer, sale])
    S += [KeepTogether([P(bloque, 'h3'), tabla(filas, [0.32 * inch, 0.95 * inch, 3.3 * inch, 2.73 * inch])]), Spacer(1, 4)]
S += [Spacer(1, 4),
      recuadro('Si el trabajador checa hoy pero la orden empezó a sacar material otro día, el reparto sólo carga a la orden '
               'los días desde que empezó. La fecha de inicio de la orden es el día de su primer consumo.', AZUL_CL, AZUL),
      PageBreak()]

# 9 ---------------------------------------------------------------------------
S += [P('Límites conocidos', 'h2'),
      P('Lo que esta versión no hace, a propósito (está anotado en <i>docs/PENDIENTES.md</i>):'),
      li('El costo de ventas de la <b>reventa</b> sigue como siempre; una compra de algo que también se fabrica entra por la póliza de compras.'),
      li('El <b>piloto con una empresa real</b> no se ha corrido.'),
      li('La revisión del cierre (A4 y A5) es <b>aritmética, sin modelo de lenguaje</b>: no redacta, enseña los factores.'),
      li('La mano de obra del <b>costo estándar</b> es la tarifa promedio de las personas del centro × las horas de gente de la receta.'),
      li('<b>Horas de máquina sólo estándar.</b> Nadie captura las horas reales de la máquina.'),
      li('<b>Una orden cuenta sus horas de máquina en el mes en que empezó</b>, aunque termine el siguiente (capacidad y conciliación de energía).'),
      li('El <b>cargo por demanda</b> de la luz y lo que la conciliación manda «a indirectos» no llegan a las órdenes todavía.'),
      li('El costo de <b>herramienta por pieza</b> (moldes) no se carga a la orden.'),
      li('Un centro de <b>servicio</b> (mantenimiento, calidad) no reparte todavía a los productivos.'),
      li('Una orden <b>cancelada con horas aplicadas</b> las conserva; para quitarlas se anula el reparto.'),
      li('El <b>kiosco no cambió</b>: el operario no marca orden. Las horas sólo salen del checador; no hay captura manual de checadas en Producción.'),
      li('Una persona que checa pero cuyas horas nadie reparte aparece con cero horas usadas en la capacidad.'),
      Spacer(1, 8),
      P('Lo que encontraron las pruebas de esta fase', 'h2'),
      P('Fase 8: el ensayo del piloto monta un mes, baja el papel de trabajo, lo evalúa como Excel y cuadra a mano (29 '
        'comprobaciones); 16 pruebas de la revisión del cierre, con 500 combinaciones al azar que cuadran exacto; 4 sabotajes '
        'detectados. Salió que el ensayo de recursos esperaba todavía las horas normales y no las de las órdenes (ERRORES #208).'),
      P('Fase 7: 21 pruebas de los asientos, ensayo contra la base en UTC con 45 comprobaciones (una sola póliza aunque se '
        'cierre dos veces o se contabilice dos veces a la vez, puente en cero, póliza = orden = kardex, mes cerrado), 10 sabotajes '
        'detectados. Salió que «Una sola cuenta» de ventas y compras nunca se había guardado (ERRORES #207).'),
      P('Fase 6: ensayo del cierre con 42 comprobaciones, 17 sabotajes deliberados (todos detectados), 1,000 combinaciones '
        'al azar que cuadran al centavo, y las pantallas recorridas como jefe y como operador sin costos. Salió, entre otros, '
        'que la foto del cierre guardaba 957 en vez de 957.00 (ERRORES #198).'),
      P('Fase 5: ensayo contra una base real en horario UTC (como el servidor), 57 comprobaciones; '
        'las 150 consultas revisadas con EXPLAIN; 37 sabotajes deliberados a las reglas (todos detectados); las pantallas '
        'recorridas con un reparto propuesto, corregido, aplicado y anulado. En el camino salieron y se corrigieron, entre otros: '
        'un olvido de salida que tiraba también el día siguiente, la capacidad ociosa cobrando una luz que ninguna orden cobró, '
        'y dos datos que el motor necesitaba y <b>ninguna pantalla capturaba</b>: el trabajador de cada persona y el consumo de '
        'energía de cada máquina (ERRORES #191 a #197).'),
      ]

doc.build(S)
print('ok', SALIDA)
