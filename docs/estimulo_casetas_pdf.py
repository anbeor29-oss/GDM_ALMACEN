# -*- coding: utf-8 -*-
"""Genera el PDF de funcionamiento del estimulo de CASETAS (LIF art. 20-A fr. V):
    python estimulo_casetas_pdf.py docs/ESTIMULO_CASETAS.pdf
Las cifras del ejemplo son INVENTADAS: ninguna es un peaje ni un monto real."""
import sys, math
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import inch
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph, Spacer,
                                Table, TableStyle, KeepTogether)
from reportlab.graphics.shapes import Drawing, Rect, String, Line, Polygon
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.fonts import addMapping

SALIDA = sys.argv[1]
for n, f in [('Arial', 'arial'), ('Arial-Bold', 'arialbd'), ('Arial-Italic', 'ariali'), ('Arial-BoldItalic', 'arialbi')]:
    pdfmetrics.registerFont(TTFont(n, f'C:/Windows/Fonts/{f}.ttf'))
addMapping('Arial', 0, 0, 'Arial'); addMapping('Arial', 1, 0, 'Arial-Bold')
addMapping('Arial', 0, 1, 'Arial-Italic'); addMapping('Arial', 1, 1, 'Arial-BoldItalic')

AZUL = colors.HexColor('#1d4ed8'); AZUL_CL = colors.HexColor('#dbeafe')
VERDE = colors.HexColor('#047857'); VERDE_CL = colors.HexColor('#d1fae5')
AMBAR = colors.HexColor('#b45309'); AMBAR_CL = colors.HexColor('#fef3c7')
GRIS = colors.HexColor('#4b5563'); GRIS_CL = colors.HexColor('#f3f4f6')
ROJO = colors.HexColor('#b91c1c'); ROJO_CL = colors.HexColor('#fee2e2')
TINTA = colors.HexColor('#111827')

st = {
    'h1': ParagraphStyle('h1', fontName='Arial-Bold', fontSize=20, leading=24, textColor=TINTA, spaceAfter=6),
    'h2': ParagraphStyle('h2', fontName='Arial-Bold', fontSize=14, leading=18, textColor=AZUL, spaceBefore=8, spaceAfter=6, keepWithNext=1),
    'p': ParagraphStyle('p', fontName='Arial', fontSize=9.5, leading=13, textColor=TINTA, spaceAfter=4),
    'chico': ParagraphStyle('chico', fontName='Arial', fontSize=8, leading=10.5, textColor=GRIS),
    'celda': ParagraphStyle('celda', fontName='Arial', fontSize=8.3, leading=10.6, textColor=TINTA),
    'cab': ParagraphStyle('cab', fontName='Arial-Bold', fontSize=8.3, leading=10.6, textColor=colors.white),
    'li': ParagraphStyle('li', fontName='Arial', fontSize=9.5, leading=13, leftIndent=12, bulletIndent=2, spaceAfter=2),
}
def P(t, s='p'): return Paragraph(t, st[s])
def li(t): return Paragraph(t, st['li'], bulletText='•')
def num(n, t): return Paragraph(t, st['li'], bulletText=f'{n}.')

def tabla(filas, anchos, colores=None):
    datos = [[Paragraph(c, st['cab' if i == 0 else 'celda']) for c in f] for i, f in enumerate(filas)]
    t = Table(datos, colWidths=anchos, repeatRows=1)
    cmds = [('VALIGN', (0, 0), (-1, -1), 'TOP'), ('GRID', (0, 0), (-1, -1), 0.4, colors.HexColor('#d1d5db')),
            ('LEFTPADDING', (0, 0), (-1, -1), 4), ('RIGHTPADDING', (0, 0), (-1, -1), 4),
            ('TOPPADDING', (0, 0), (-1, -1), 3), ('BOTTOMPADDING', (0, 0), (-1, -1), 3),
            ('BACKGROUND', (0, 0), (-1, 0), AZUL)]
    for i in range(1, len(filas)):
        if i % 2 == 0: cmds.append(('BACKGROUND', (0, i), (-1, i), GRIS_CL))
    for (fila, col, color) in (colores or []):
        cmds.append(('BACKGROUND', (col, fila), (col, fila), color))
    t.setStyle(TableStyle(cmds))
    return t

def recuadro(texto, fondo=AMBAR_CL, borde=AMBAR):
    t = Table([[Paragraph(texto, st['p'])]], colWidths=[7.3 * inch])
    t.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, -1), fondo), ('BOX', (0, 0), (-1, -1), 0.8, borde),
                           ('LEFTPADDING', (0, 0), (-1, -1), 8), ('RIGHTPADDING', (0, 0), (-1, -1), 8),
                           ('TOPPADDING', (0, 0), (-1, -1), 6), ('BOTTOMPADDING', (0, 0), (-1, -1), 6)]))
    return t

def caja(d, x, y, w, h, titulo, sub='', fondo=AZUL_CL, borde=AZUL, tam=8.6):
    d.add(Rect(x, y, w, h, rx=6, ry=6, fillColor=fondo, strokeColor=borde, strokeWidth=1.2))
    lineas = sub.split('\n') if sub else []
    total = 12 + 10 * len(lineas)
    yy = y + h / 2 + total / 2 - 10
    d.add(String(x + w / 2, yy, titulo, fontName='Arial-Bold', fontSize=tam, fillColor=TINTA, textAnchor='middle'))
    for i, l in enumerate(lineas):
        d.add(String(x + w / 2, yy - 12 - 10 * i, l, fontName='Arial', fontSize=7.2, fillColor=GRIS, textAnchor='middle'))

def flecha(d, x1, y1, x2, y2, color=AZUL, punteada=False):
    ln = Line(x1, y1, x2, y2, strokeColor=color, strokeWidth=1.2)
    if punteada: ln.strokeDashArray = [3, 2]
    d.add(ln)
    a = math.atan2(y2 - y1, x2 - x1); L = 7
    d.add(Polygon([x2, y2, x2 - L * math.cos(a - 0.4), y2 - L * math.sin(a - 0.4),
                   x2 - L * math.cos(a + 0.4), y2 - L * math.sin(a + 0.4)], fillColor=color, strokeColor=color))

def diagrama():
    W, H = 7.3 * inch, 2.55 * inch
    d = Drawing(W, H)
    w, h, y = 92, 70, 88
    xs = [2, 108, 214, 320, 426]
    datos = [
        ('Bóveda de XML', 'facturas recibidas\nque NEXO baja\ndel SAT', colors.white, GRIS),
        ('Detecta peaje', 'conceptos con clave\n95111602 (federal)\n95111603 (concesión)', AZUL_CL, AZUL),
        ('Forma de pago', 'PUE: la de la factura\nPPD: la de su\ncomplemento de pago', AZUL_CL, AZUL),
        ('Requisitos', 'régimen, transporte\nexclusivo, parte rel.,\ntope de ingresos', AMBAR_CL, AMBAR),
        ('Cálculo', 'importe sin IVA\n(menos descuento)\n× 0.5', VERDE_CL, VERDE),
    ]
    for i, (t, s, f, b) in enumerate(datos):
        caja(d, xs[i], y, w, h, t, s, f, b)
        if i < 4: flecha(d, xs[i] + w + 1, y + h / 2, xs[i + 1] - 2, y + h / 2)
    caja(d, 214, 6, 150, 50, 'Cédula mensual y anual', 'Procede · Revisar · No procede\n· No aplica, con el motivo', VERDE_CL, VERDE)
    caja(d, 376, 6, 142, 50, 'PDF y Excel', 'Excel anual + inventario\nde vehículos (aviso marzo)', AZUL_CL, AZUL)
    flecha(d, 472, y - 1, 330, 58, VERDE)
    flecha(d, 365, 31, 375, 31, AZUL)
    caja(d, 2, 6, 196, 50, 'La empresa decide', '¿transporte exclusivo? · parte relacionada\nunidad por caseta · «no aplica»', GRIS_CL, GRIS)
    flecha(d, 200, 31, 213, 31, GRIS, punteada=True)
    d.add(String(2, H - 10, 'De la factura del TAG a la cédula', fontName='Arial-Bold', fontSize=8.5, fillColor=GRIS))
    return d

def pie(canvas, doc):
    canvas.saveState()
    canvas.setFont('Arial', 7.5); canvas.setFillColor(GRIS)
    canvas.drawString(0.6 * inch, 0.45 * inch, 'GDM NEXO · Estímulo de casetas (LIF art. 20-A fr. V)')
    canvas.drawRightString(letter[0] - 0.6 * inch, 0.45 * inch, f'Página {doc.page} · 27/12/2026')
    canvas.restoreState()

h = []
h += [P('Estímulo de casetas: cómo funciona en NEXO', 'h1'),
      P('Acreditamiento de lo pagado en la Red Nacional de Autopistas de Cuota · LIF 2026 y 2027, art. 20, apartado A, '
        'fracción V · RMF 2026, regla 9.1.8', 'chico'), Spacer(1, 8),
      P('<b>Dónde está:</b> Contabilidad → Reportes → Cédulas fiscales → pestaña <b>«Estímulos diésel y casetas»</b> → '
        'sub-pestaña <b>«Casetas (fr. V)»</b>. La pestaña sólo aparece si el régimen fiscal de la empresa puede aplicar '
        'el estímulo (con «Ver todas» se ve siempre).'),
      P('<b>Qué hace:</b> lee las facturas de peaje que ya están en la bóveda de XML, revisa los requisitos de la ley '
        'y calcula cuánto se puede acreditar contra el ISR del ejercicio. Es un <b>papel de trabajo</b>: no hace '
        'pólizas, no presenta el aviso ni la declaración.'),
      Spacer(1, 4), diagrama(), Spacer(1, 6)]

h += [P('1. Lo que dice la ley', 'h2'),
      tabla([
          ['Concepto', '2026', '2027', 'Fuente'],
          ['Quién', 'Quien se dedica <b>exclusivamente</b> al transporte terrestre público o privado, de carga o pasaje, o turístico, y usa la red de cuota', 'Igual', 'LIF art. 20-A fr. V'],
          ['Tope de ingresos totales del año', '<b>Menores a 300 millones</b>', '<b>Menores a 250 millones</b>', 'LIF 2026 (DOF 07/11/2025) · LIF 2027 (DOF 13/11/2026)'],
          ['Qué no cuenta como ingreso', 'La venta de activo fijo y terrenos afectos a la actividad', 'Igual', 'LIF art. 20-A fr. V'],
          ['Cuánto', 'Hasta el 50 %: <b>importe pagado sin IVA × 0.5</b>, para toda la red', 'Igual (RMF 2027 aún sin publicar)', 'RMF 2026, regla 9.1.8, fr. IV'],
          ['Cómo se paga la caseta', 'Con TAG u otro sistema electrónico de pago; conservar los estados de cuenta', 'Igual', 'RMF 2026, regla 9.1.8, fr. III'],
          ['Quién no puede', 'Personas morales partes relacionadas (art. 179 LISR)', 'Igual', 'LIF art. 20-A fr. V'],
          ['Contra qué', 'Sólo contra el ISR causado del <b>mismo ejercicio</b>, en la forma oficial del SAT; si no se aplica, se pierde', 'Igual', 'LIF art. 20-A fr. V'],
          ['Con qué se junta', 'Se acumula con el diésel de transporte (fr. IV) y con ningún otro estímulo', 'Igual', 'LIF art. 20-A, párrafos finales'],
          ['Efecto en ISR', 'Es ingreso acumulable cuando se acredita', 'Igual', 'LIF art. 20-A, párrafo final'],
      ], [1.45 * inch, 2.55 * inch, 1.35 * inch, 1.95 * inch])]

h += [KeepTogether([P('2. Cómo revisa NEXO cada caseta', 'h2'),
      P('Cada concepto de peaje de cada factura es un renglón. NEXO lo revisa en este orden y se detiene en lo '
        'primero que falle:'),
      tabla([
          ['Revisión', 'Si falla, queda en', 'Motivo que ve el usuario'],
          ['Marcado «no aplica» (o «maquinaria»)', 'No aplica', 'No se usó en el transporte'],
          ['Régimen fiscal permite el estímulo', 'No procede', 'P. ej. RESICO persona física (LISR art. 113-I)'],
          ['No es parte relacionada', 'No procede', 'La fr. V la excluye'],
          ['Se dedica exclusivamente al transporte', 'No procede (si dice «No») · Revisar (si está «Sin indicar»)', 'Falta indicarlo en la casilla de arriba'],
          ['Hay parámetros verificados del año', 'Revisar', 'Sólo 2026 y 2027'],
          ['Ingresos del año menores al tope', 'Revisar', 'Salen de las facturas emitidas; pueden incluir venta de activo fijo'],
          ['Factura en pesos', 'Revisar', 'Otra moneda se revisa a mano'],
          ['Pago electrónico', 'No procede (efectivo) · Revisar (cheque, otra forma, PPD sin complemento)', 'La regla 9.1.8 exige TAG o medio electrónico'],
          ['Todo bien', 'Procede', '(importe − descuento) × 0.5'],
      ], [2.3 * inch, 2.2 * inch, 2.8 * inch], colores=[(9, 1, VERDE_CL)]),
      Spacer(1, 4),
      P('Formas de pago que cuentan como electrónicas: 03 transferencia, 04 tarjeta de crédito, 05 monedero '
        'electrónico, 06 dinero electrónico, 28 tarjeta de débito y 29 tarjeta de servicios.', 'chico')])]

ejemplo = KeepTogether([
    P('3. Ejemplo (cifras inventadas)', 'h2'),
    tabla([
        ['Fecha', 'Clave', 'Pago', 'Importe sin IVA', 'Cálculo', 'Acreditable', 'Estado'],
        ['08/12/2026', '95111602', '04 Tarjeta de crédito', '$431.03', '431.03 × 0.5 = 215.515', '$215.52', 'Procede'],
        ['09/12/2026', '95111603', '01 Efectivo', '$120.69', '—', '$0.00', 'No procede'],
        ['10/12/2026', '95111603', '28 Tarjeta de débito', '$862.07', '862.07 × 0.5 = 431.035', '$431.04', 'Procede'],
        ['', '', '', '', '<b>Casetas de diciembre</b>', '<b>$646.56</b>', ''],
        ['', '', '', '', 'Diésel de transporte (fr. IV) del año', '$1,752.12', ''],
        ['', '', '', '', '<b>Acumulable fr. IV + fr. V</b>', '<b>$2,398.68</b>', ''],
    ], [0.85 * inch, 0.8 * inch, 1.3 * inch, 1.0 * inch, 1.65 * inch, 0.85 * inch, 0.85 * inch],
        colores=[(1, 6, VERDE_CL), (2, 6, ROJO_CL), (3, 6, VERDE_CL)]),
    Spacer(1, 3),
    P('Cada renglón se redondea una sola vez a centavos (mitad hacia arriba). La pantalla muestra el total de casetas '
      'y, junto, la suma con el diésel de transporte, porque las dos fracciones se acreditan juntas.', 'chico'),
])
h += [ejemplo]

h += [P('4. Paso a paso', 'h2'),
      num(1, '<b>Que la bóveda esté al día.</b> Las casetas salen de las facturas recibidas que NEXO baja del SAT. '
          'Si el proveedor del TAG no te factura, o la descarga va atrasada, la caseta no aparece.'),
      num(2, '<b>Indica si la empresa se dedica exclusivamente al transporte terrestre</b> (Sí / No). Mientras diga '
          '«Sin indicar», todo queda en «Revisar».'),
      num(3, '<b>Parte relacionada:</b> márcala sólo si aplica. Es la misma casilla que en el diésel: cambiarla en '
          'una sub-pestaña cambia las dos.'),
      num(4, '<b>Revisa el mes.</b> Haz clic en el mes del resumen; abajo salen las casetas con su estado y motivo. '
          'Escribe la <b>unidad</b> (placa o alias) en cada una: sirve para cuadrar con la bitácora.'),
      num(5, '<b>Lo que no es del transporte</b> (un viaje personal, por ejemplo): márcalo y elige «No aplica». '
          'Con la casilla del encabezado se marcan todas.'),
      num(6, '<b>Baja la cédula.</b> Botones Excel y PDF: con un mes elegido salen mensuales; con «Todo el ejercicio», '
          'anuales. El <b>Excel anual</b> trae además la hoja «Inventario aviso marzo».'),
      num(7, '<b>Completa el inventario</b> en el Excel: NEXO pone unidad, configuración SAT, peso bruto, modelo, placa '
          'y fechas desde Carta Porte → Vehículos; tú agregas nombre comercial, capacidad de carga o pasajeros y número de serie.'),
      num(8, '<b>Presenta el aviso</b> por buzón tributario en marzo del año siguiente, y aplica el monto en la '
          'declaración anual contra el ISR del ejercicio.')]

h += [P('5. Calendario y obligaciones', 'h2'),
      tabla([
          ['Cuándo', 'Qué', 'Fuente'],
          ['Todo el año', 'Pagar casetas con TAG o medio electrónico; guardar los estados de cuenta', 'RMF 9.1.8 fr. III'],
          ['Todo el año', 'Bitácora de viaje (origen, destino y ruta) que coincida con el estado de cuenta del TAG. CAPUFE puede dar reportes con esa información', 'RMF 9.1.8 fr. II'],
          ['Marzo del año siguiente (marzo 2027 para el ejercicio 2026)', 'Aviso por buzón tributario de que eres sujeto del estímulo, con el inventario de vehículos usados en la red (altas y bajas del año)', 'RMF 9.1.8 fr. I'],
          ['Declaración anual', 'Acreditar contra el ISR causado del mismo ejercicio; lo que no se aplique se pierde', 'LIF art. 20-A fr. V'],
          ['Al acreditar', 'Reconocer el estímulo como ingreso acumulable', 'LIF art. 20-A, párrafo final'],
      ], [1.75 * inch, 4.2 * inch, 1.35 * inch])]

h += [P('6. Lo que NEXO no hace (todavía)', 'h2'),
      li('<b>Claves de peaje por cotejar.</b> 95111602 y 95111603 se tomaron de copias del catálogo c_ClaveProdServ '
         '(Anexo 20 4.0) y coinciden con facturas reales de peaje; el documento del SAT no respondió al consultarlo. '
         'Si tu proveedor del TAG factura con otra clave, esas casetas no aparecen: avísanos.'),
      li('No lleva la bitácora de viaje ni la cruza con el estado de cuenta del TAG.'),
      li('No tiene el nombre comercial, la capacidad ni el número de serie de los vehículos (Carta Porte no los guarda).'),
      li('No presenta el aviso de marzo ni la declaración, y no genera la póliza del ingreso acumulable.'),
      li('El tope de ingresos se mide con las facturas emitidas del año; si incluyen venta de activo fijo, la caseta '
         'queda en «Revisar» para que lo decidas tú.'),
      Spacer(1, 6),
      recuadro('<b>Para el ejercicio 2027:</b> la RMF 2027 no estaba publicada el 27/12/2026. El factor 0.5 y los '
               'requisitos salen de la regla 9.1.8 de la RMF 2026, y la cédula de 2027 lo avisa. Se cotejará cuando se publique.')]

doc = BaseDocTemplate(SALIDA, pagesize=letter, leftMargin=0.6 * inch, rightMargin=0.6 * inch,
                      topMargin=0.6 * inch, bottomMargin=0.7 * inch, title='Estímulo de casetas — GDM NEXO',
                      author='GDM NEXO')
doc.addPageTemplates([PageTemplate(id='p', frames=[Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id='f')],
                                   onPage=pie)])
doc.build(h)
print('ok', SALIDA)
