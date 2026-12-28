# -*- coding: utf-8 -*-
"""Genera el PDF de funcionamiento del DIESEL AGROPECUARIO (LIF art. 20-A fr. II num. 2 y III):
    python estimulo_agro_pdf.py docs/ESTIMULO_DIESEL_AGROPECUARIO.pdf
Las cifras del ejemplo son INVENTADAS: ninguna es una compra ni un monto real."""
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
        ('Bóveda de XML', 'facturas de diésel\nque NEXO baja\ndel SAT', colors.white, GRIS),
        ('Destino', 'la compra se marca\n«Agropecuario»\n(sale del diésel normal)', AZUL_CL, AZUL),
        ('Forma de pago', 'PUE: la de la factura\nPPD: la de su\ncomplemento de pago', AZUL_CL, AZUL),
        ('Requisitos', 'exclusivo agro (90 %),\nparte rel., tope 60 M,\nleyenda regla 9.1.3', AMBAR_CL, AMBAR),
        ('Cálculo', '(precio con IVA −\nIEPS del 2o.-A)\n× 0.355', VERDE_CL, VERDE),
    ]
    for i, (t, s, f, b) in enumerate(datos):
        caja(d, xs[i], y, w, h, t, s, f, b)
        if i < 4: flecha(d, xs[i] + w + 1, y + h / 2, xs[i + 1] - 2, y + h / 2)
    caja(d, 214, 6, 150, 50, 'Cédula mensual y anual', 'acreditar contra ISR, o\ndevolución trimestral con topes', VERDE_CL, VERDE)
    caja(d, 376, 6, 142, 50, 'PDF y Excel', 'registro de consumo +\ndevolución trimestral', AZUL_CL, AZUL)
    flecha(d, 472, y - 1, 330, 58, VERDE)
    flecha(d, 365, 31, 375, 31, AZUL)
    caja(d, 2, 6, 196, 50, 'La empresa decide', '¿exclusivo agro? · parte relacionada\nacreditar o devolver · número de socios', GRIS_CL, GRIS)
    flecha(d, 200, 31, 213, 31, GRIS, punteada=True)
    d.add(String(2, H - 10, 'De la factura de la gasolinera a la cédula', fontName='Arial-Bold', fontSize=8.5, fillColor=GRIS))
    return d

def pie(canvas, doc):
    canvas.saveState()
    canvas.setFont('Arial', 7.5); canvas.setFillColor(GRIS)
    canvas.drawString(0.6 * inch, 0.45 * inch, 'GDM NEXO · Diésel agropecuario (LIF art. 20-A fr. II num. 2 y III)')
    canvas.drawRightString(letter[0] - 0.6 * inch, 0.45 * inch, f'Página {doc.page} · 27/12/2026')
    canvas.restoreState()

h = []
h += [P('Diésel agropecuario: cómo funciona en NEXO', 'h1'),
      P('Acreditamiento con factor o devolución del IEPS del diésel usado en actividades agropecuarias o silvícolas · '
        'LIF 2026 y 2027, art. 20, apartado A, fracciones I, II num. 2 y III · RMF 2026, reglas 9.1.3 a 9.1.5', 'chico'), Spacer(1, 8),
      P('<b>Dónde está:</b> Contabilidad → Reportes → Cédulas fiscales → pestaña <b>«Estímulos diésel y casetas»</b> → '
        'sub-pestaña <b>«Agropecuario (fr. II-2 y III)»</b>.'),
      P('<b>Qué hace:</b> toma las facturas de diésel de la bóveda de XML que marcaste como agropecuarias, revisa los '
        'requisitos y calcula cuánto puedes acreditar contra el ISR del ejercicio o, si eres persona moral del régimen '
        'agrícola, cuánto puedes pedir de devolución cada trimestre. Es un <b>papel de trabajo</b>: no hace pólizas, no '
        'presenta la declaración ni la solicitud.'),
      Spacer(1, 4), diagrama(), Spacer(1, 6)]

h += [P('1. Lo que dice la ley', 'h2'),
      tabla([
          ['Concepto', '2026', '2027', 'Fuente'],
          ['Quién', 'Quien se dedica <b>exclusivamente</b> a actividades agropecuarias o silvícolas: esos ingresos son al menos el 90 % de los totales', 'Igual', 'LIF art. 20-A fr. II num. 2; LISR art. 74'],
          ['Condiciones de la fr. I', 'Ingresos del año <b>menores a 60 millones</b>; el diésel debe ser deducible; no partes relacionadas', 'Igual', 'LIF art. 20-A fr. I'],
          ['Cuánto', 'Precio de la factura de la estación de servicio <b>con IVA</b>, sin el IEPS del art. 2o.-A, <b>× 0.355</b>', 'Igual', 'LIF art. 20-A fr. II num. 2'],
          ['IEPS del art. 2o.-A (diésel)', '<b>49.0817 centavos</b> por litro', '<b>50.9811 centavos</b> por litro', 'Acuerdos de cuotas del IEPS (DOF 22/12/2025 y 22/12/2026)'],
          ['Contra qué', 'ISR causado del <b>mismo ejercicio</b>; si no se aplica, se pierde', 'Igual', 'LIF art. 20-A fr. II'],
          ['Concepto en la anual', '«Crédito IEPS Diésel para actividades agropecuarias o silvícolas por aplicación de factor»', 'RMF 2027 sin publicar', 'RMF 2026, regla 9.1.4'],
          ['Tarjeta inteligente', 'Lo pagado con ella no cuenta: el CFDI trae una leyenda que lo dice', 'Igual', 'RMF 2026, regla 9.1.3'],
          ['Autotransporte', 'No aplica al diésel de vehículos que circulan por carreteras', 'Igual', 'LIF art. 20-A fr. III, último párrafo'],
          ['Efecto en ISR', 'Es ingreso acumulable cuando se acredita', 'Igual', 'LIF art. 20-A, párrafo final'],
      ], [1.45 * inch, 2.55 * inch, 1.35 * inch, 1.95 * inch])]

h += [KeepTogether([P('2. Cómo revisa NEXO cada compra', 'h2'),
      P('Cada concepto de diésel de cada factura es un renglón. NEXO lo revisa en este orden y se detiene en lo primero que falle:'),
      tabla([
          ['Revisión', 'Si falla, queda en', 'Motivo que ve el usuario'],
          ['Destino «Agropecuario»', 'No aparece aquí', 'Se calcula en Diésel (transporte o maquinaria)'],
          ['Régimen fiscal permite el estímulo', 'No procede', 'P. ej. RESICO persona física (LISR art. 113-I)'],
          ['No es parte relacionada', 'No procede', 'La fr. I la excluye'],
          ['Se dedica exclusivamente a lo agropecuario', 'No procede (si dice «No») · Revisar («Sin indicar»)', 'Falta indicarlo en la casilla de arriba'],
          ['Ingresos del año menores a 60 millones', 'Revisar', 'Pueden incluir venta de activo fijo, que no cuenta'],
          ['Sin la leyenda de la regla 9.1.3', 'No procede', 'Se pagó con tarjeta inteligente'],
          ['Diésel (no biodiésel), en pesos, en litros', 'Revisar', 'Biodiésel, otra moneda o sin litros se revisan a mano'],
          ['El IEPS no viene desglosado aparte', 'Revisar', 'El factor va sobre el precio al público con IVA'],
          ['Pago deducible', 'Revisar (efectivo u otra forma)', 'LISR art. 27-III: combustible y pagos de más de $2,000'],
          ['Todo bien', 'Procede', '(precio con IVA − litros × IEPS 2o.-A) × 0.355'],
      ], [2.3 * inch, 2.2 * inch, 2.8 * inch], colores=[(10, 1, VERDE_CL)])])]

ejemplo = KeepTogether([
    P('3. Ejemplo (cifras inventadas)', 'h2'),
    tabla([
        ['Fecha', 'Litros', 'Pago', 'Con IVA', 'IEPS 2o.-A', 'Base', 'Acreditable', 'Estado'],
        ['03/12/2026', '100', '04 Tarjeta de crédito', '$2,500.00', '100 × 0.490817 = $49.08', '$2,450.92', '$870.08', 'Procede'],
        ['04/12/2026', '20', '01 Efectivo', '$500.00', '$9.82', '$490.18', '$0.00', 'Revisar'],
        ['05/12/2026', '37.123', '03 Transferencia', '$1,044.00', '$18.22', '$1,025.78', '$364.15', 'Procede'],
        ['06/12/2026', '50', '28 Tarjeta de débito', '$1,250.00', '$24.54', '$1,225.46', '$435.04', 'Procede'],
        ['', '', '', '', '', '<b>Diciembre</b>', '<b>$1,669.27</b>', ''],
    ], [0.8 * inch, 0.6 * inch, 1.3 * inch, 0.85 * inch, 1.45 * inch, 0.8 * inch, 0.8 * inch, 0.7 * inch],
        colores=[(1, 7, VERDE_CL), (2, 7, AMBAR_CL), (3, 7, VERDE_CL), (4, 7, VERDE_CL)]),
    Spacer(1, 3),
    P('Primer renglón: 2,500.00 − 49.0817 = 2,450.9183; × 0.355 = 870.0759965 → <b>$870.08</b>. Cada renglón se '
      'redondea una sola vez a centavos. El de efectivo no suma hasta que revises que el diésel es deducible.', 'chico'),
])
h += [ejemplo]

h += [KeepTogether([P('4. Devolución trimestral (fr. III)', 'h2'),
      P('En lugar de acreditar, la <b>persona moral</b> que tributa en el régimen de actividades agrícolas, ganaderas, '
        'silvícolas y pesqueras (régimen 622, arts. 74 y 75 LISR) puede pedir que le devuelvan el monto. NEXO aplica los topes:'),
      tabla([
          ['Tope', 'Regla', 'Ejemplo con 3 socios (cifras inventadas)'],
          ['Ingresos del año anterior', 'Hasta 20 UMA anuales por socio, sin pasar de 200 UMA anuales. UMA de 2025 para el ejercicio 2026 y de 2026 para 2027; anual = mensual × 12', 'Con una UMA mensual de $3,439.46 (anual $41,273.52): 3 × 20 × $41,273.52 = $2,476,411.20'],
          ['Devolución por mes', 'Hasta $1,495.39 por socio, sin pasar de $14,947.81', '3 × $1,495.39 = $4,486.17 al mes'],
          ['Cuándo se pide', 'En abril, julio y octubre del año y en enero del siguiente', 'Julio a septiembre → octubre de 2026'],
          ['Vigencia', 'Un año desde la compra; después se pierde', 'Compra del 01/07/2026 → vence el 01/07/2027'],
      ], [1.4 * inch, 3.1 * inch, 2.8 * inch]),
      Spacer(1, 3),
      P('Ejemplo: en julio el factor da $41,145.15, pero con 3 socios sólo se devuelven <b>$4,486.17</b>; diciembre ($1,669.27) '
        'cabe completo. La UMA la toma NEXO de Indicadores fiscales.', 'chico')])]

h += [KeepTogether([P('5. Paso a paso', 'h2'),
      num(1, '<b>Que la bóveda esté al día.</b> Las compras salen de las facturas recibidas que NEXO baja del SAT.'),
      num(2, '<b>Marca el diésel agropecuario:</b> en la sub-pestaña Diésel elige «Agropecuario (fr. II-2)» en cada compra, '
          'o usa el botón <b>«Todo mi diésel es agropecuario»</b> (cambia el destino por omisión; lo que marcaste a mano no se toca).'),
      num(3, '<b>Indica si te dedicas exclusivamente</b> a actividades agropecuarias o silvícolas (Sí / No). Sin eso, todo queda en «Revisar».'),
      num(4, '<b>Elige:</b> acreditar contra el ISR, o pedir la devolución trimestral. Si pides devolución, captura el número de socios.'),
      num(5, '<b>Revisa el mes:</b> cada compra muestra el precio con IVA, el IEPS que se quita, la base, el monto y el motivo si no procede. '
          'Escribe el tractor o equipo en «Unidad». Lo que no sea agropecuario pásalo a maquinaria, transporte o «No aplica».'),
      num(6, '<b>Baja la cédula:</b> PDF y Excel mensuales o anuales. El <b>Excel anual</b> trae el <b>registro de control de consumo</b> '
          '(litros por mes, agropecuario contra otros fines) y la hoja de devolución trimestral.'),
      num(7, '<b>Presenta</b> la declaración anual con el concepto de la regla 9.1.4, o la solicitud de devolución por FED en el Portal del SAT '
          'con la documentación de la regla 9.1.5.')])]

h += [KeepTogether([P('6. ¿Es lo mismo que el diésel marino? No', 'h2'),
      P('La ley trata aparte el diésel de los <b>vehículos marinos</b> (embarcaciones): es una extensión de la fr. I, la de '
        'maquinaria, no del factor agropecuario.'),
      tabla([
          ['', 'Diésel agropecuario', 'Diésel marino'],
          ['Fundamento', 'LIF art. 20-A fr. II num. 2 y fr. III', 'LIF art. 20-A fr. I, segundo párrafo; RMF 2026, regla 9.1.2'],
          ['Quién', 'Quien se dedica exclusivamente a lo agropecuario o silvícola', 'Quien usa el diésel exclusivamente para abastecer sus embarcaciones (ingresos menores a 60 M, como la fr. I)'],
          ['Cuánto', '(Precio con IVA − IEPS 2o.-A) × 0.355', 'Litros × cuota del IEPS con sus ajustes (la cuota disminuida del acuerdo semanal), como la maquinaria'],
          ['Devolución', 'Sí, persona moral del régimen 622 (fr. III)', 'No: «en ningún caso procederá la devolución» (fr. II num. 1)'],
          ['Avisos e informes', 'Registro de control de consumo; documentación de la regla 9.1.5 si pide devolución', 'Opinión de cumplimiento positiva (CFF 32-D); aviso por buzón a más tardar el 31 de marzo con nombre, matrícula, eslora y tonelaje, capacidad de combustible y consumo promedio en millas náuticas por litro de cada embarcación; informe trimestral por embarcación (litros y millas del mes, comprobantes)'],
          ['En NEXO hoy', 'Sub-pestaña Agropecuario, completa', 'Se marca como «Maquinaria (fr. I)»: el monto se calcula con la misma regla; NEXO todavía no arma el aviso ni el informe trimestral de embarcaciones'],
      ], [1.2 * inch, 2.7 * inch, 3.4 * inch]),
      Spacer(1, 3),
      P('La pesca está en el mismo régimen fiscal (art. 74 LISR), pero la fr. II num. 2 sólo nombra las actividades agropecuarias '
        'o silvícolas: una embarcación pesquera va por la vía de vehículos marinos.', 'chico')])]

h += [P('7. Lo que NEXO no hace (todavía)', 'h2'),
      li('Importaciones con pedimento (valor en aduana) y biodiésel o mezclas: quedan en «Revisar».'),
      li('No sabe si quien factura es una estación de servicio: el factor es para el precio de la estación; lo avisa.'),
      li('No presenta la solicitud de devolución ni junta la documentación de la regla 9.1.5 (propiedad o posesión de la tierra y del equipo, régimen hídrico, acta constitutiva).'),
      li('No genera la póliza del ingreso acumulable.'),
      li('Diésel marino: no arma el aviso de marzo ni el informe trimestral de embarcaciones.'),
      Spacer(1, 6),
      recuadro('<b>Antes de pedir devolución de 2026:</b> confirma la UMA de 2025 en Indicadores fiscales; de ella sale el tope '
               'de ingresos. <b>Para 2027:</b> la RMF 2027 no estaba publicada el 27/12/2026; los requisitos salen de la RMF 2026 '
               'y la cédula lo avisa.')]

doc = BaseDocTemplate(SALIDA, pagesize=letter, leftMargin=0.6 * inch, rightMargin=0.6 * inch,
                      topMargin=0.6 * inch, bottomMargin=0.7 * inch, title='Diésel agropecuario — GDM NEXO',
                      author='GDM NEXO')
doc.addPageTemplates([PageTemplate(id='p', frames=[Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id='f')],
                                   onPage=pie)])
doc.build(h)
print('ok', SALIDA)
