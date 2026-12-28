# -*- coding: utf-8 -*-
"""Genera los dos PDF del estimulo fiscal a combustibles (DOF):
    python estimulo_combustibles_pdf.py indicadores docs/ESTIMULO_DIESEL_INDICADORES.pdf
    python estimulo_combustibles_pdf.py superadmin  docs/ESTIMULO_DIESEL_SUPERADMIN.pdf
Las cifras de los ejemplos son INVENTADAS: ninguna es una cuota ni un estimulo real."""
import sys, math
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import inch
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph, Spacer,
                                Table, TableStyle, PageBreak, KeepTogether)
from reportlab.graphics.shapes import Drawing, Rect, String, Line, Polygon
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.fonts import addMapping

CUAL, SALIDA = sys.argv[1], sys.argv[2]

pdfmetrics.registerFont(TTFont('Arial', 'C:/Windows/Fonts/arial.ttf'))
pdfmetrics.registerFont(TTFont('Arial-Bold', 'C:/Windows/Fonts/arialbd.ttf'))
pdfmetrics.registerFont(TTFont('Arial-Italic', 'C:/Windows/Fonts/ariali.ttf'))
pdfmetrics.registerFont(TTFont('Arial-BoldItalic', 'C:/Windows/Fonts/arialbi.ttf'))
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
    'h2': ParagraphStyle('h2', fontName='Arial-Bold', fontSize=14, leading=18, textColor=AZUL, spaceBefore=8, spaceAfter=6),
    'h3': ParagraphStyle('h3', fontName='Arial-Bold', fontSize=11, leading=14, textColor=TINTA, spaceBefore=6, spaceAfter=3),
    'p': ParagraphStyle('p', fontName='Arial', fontSize=9.5, leading=13, textColor=TINTA, spaceAfter=4),
    'chico': ParagraphStyle('chico', fontName='Arial', fontSize=8, leading=10.5, textColor=GRIS),
    'celda': ParagraphStyle('celda', fontName='Arial', fontSize=8.3, leading=10.6, textColor=TINTA),
    'cab': ParagraphStyle('cab', fontName='Arial-Bold', fontSize=8.3, leading=10.6, textColor=colors.white),
    'li': ParagraphStyle('li', fontName='Arial', fontSize=9.5, leading=13, leftIndent=12, bulletIndent=2, spaceAfter=2),
    'cod': ParagraphStyle('cod', fontName='Courier', fontSize=8.5, leading=11, textColor=TINTA),
}
def P(t, s='p'): return Paragraph(t, st[s])
def li(t): return Paragraph(t, st['li'], bulletText='•')
def num(n, t): return Paragraph(t, st['li'], bulletText=f'{n}.')

def tabla(filas, anchos, cabecera=True):
    datos = [[c if not isinstance(c, str) else Paragraph(c, st['cab' if (cabecera and i == 0) else 'celda'])
              for c in f] for i, f in enumerate(filas)]
    t = Table(datos, colWidths=anchos, repeatRows=1 if cabecera else 0)
    cmds = [('VALIGN', (0, 0), (-1, -1), 'TOP'), ('GRID', (0, 0), (-1, -1), 0.4, colors.HexColor('#d1d5db')),
            ('LEFTPADDING', (0, 0), (-1, -1), 4), ('RIGHTPADDING', (0, 0), (-1, -1), 4),
            ('TOPPADDING', (0, 0), (-1, -1), 3), ('BOTTOMPADDING', (0, 0), (-1, -1), 3)]
    if cabecera: cmds.append(('BACKGROUND', (0, 0), (-1, 0), AZUL))
    for i in range(1 if cabecera else 0, len(filas)):
        if i % 2 == 0: cmds.append(('BACKGROUND', (0, i), (-1, i), GRIS_CL))
    t.setStyle(TableStyle(cmds))
    return t

def recuadro(texto, fondo=AMBAR_CL, borde=AMBAR, estilo='p'):
    t = Table([[Paragraph(texto, st[estilo])]], colWidths=[7.3 * inch])
    t.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, -1), fondo), ('BOX', (0, 0), (-1, -1), 0.8, borde),
                           ('LEFTPADDING', (0, 0), (-1, -1), 8), ('RIGHTPADDING', (0, 0), (-1, -1), 8),
                           ('TOPPADDING', (0, 0), (-1, -1), 6), ('BOTTOMPADDING', (0, 0), (-1, -1), 6)]))
    return t

def caja(d, x, y, w, h, titulo, sub='', fondo=AZUL_CL, borde=AZUL, tam=9):
    d.add(Rect(x, y, w, h, rx=6, ry=6, fillColor=fondo, strokeColor=borde, strokeWidth=1.2))
    lineas = sub.split('\n') if sub else []
    total = 12 + 10 * len(lineas)
    yy = y + h / 2 + total / 2 - 10
    d.add(String(x + w / 2, yy, titulo, fontName='Arial-Bold', fontSize=tam, fillColor=TINTA, textAnchor='middle'))
    for i, l in enumerate(lineas):
        d.add(String(x + w / 2, yy - 12 - 10 * i, l, fontName='Arial', fontSize=7.3, fillColor=GRIS, textAnchor='middle'))

def flecha(d, x1, y1, x2, y2, color=GRIS, texto='', dy=4, punteada=False):
    ln = Line(x1, y1, x2, y2, strokeColor=color, strokeWidth=1.2)
    if punteada: ln.strokeDashArray = [3, 2]
    d.add(ln)
    a = math.atan2(y2 - y1, x2 - x1); L = 7
    d.add(Polygon([x2, y2, x2 - L * math.cos(a - 0.4), y2 - L * math.sin(a - 0.4),
                   x2 - L * math.cos(a + 0.4), y2 - L * math.sin(a + 0.4)], fillColor=color, strokeColor=color))
    if texto:
        d.add(String((x1 + x2) / 2, (y1 + y2) / 2 + dy, texto, fontName='Arial', fontSize=7, fillColor=color, textAnchor='middle'))

# --- diagrama: de donde salen los numeros -------------------------------------
def diagrama_flujo(resaltar):
    W, H = 7.3 * inch, 2.35 * inch
    d = Drawing(W, H)
    w, h, y = 92, 66, 70
    xs = [2, 108, 214, 320, 426]
    datos = [
        ('DOF / SIDOF', 'la SHCP publica\nel acuerdo semanal\ny las cuotas anuales', colors.white, GRIS),
        ('NEXO lo lee', 'reloj diario, consulta\nmanual o histórico;\nguarda la nota y su huella', AZUL_CL, AZUL),
        ('Extrae y coteja', 'tablas del acuerdo;\nerrores = no se guarda;\navisos = a la vista', AZUL_CL, AZUL),
        ('PENDIENTE', 'nadie lo ve todavía;\nSuper Admin revisa,\naprueba, corrige', AMBAR_CL, AMBAR),
        ('Indicadores', 'sólo lo APROBADO:\ntarjeta, histórico\ny calculadora', VERDE_CL, VERDE),
    ]
    for i, (t, s, f, b) in enumerate(datos):
        grueso = (resaltar == 'indicadores' and i == 4) or (resaltar == 'superadmin' and i in (1, 2, 3))
        caja(d, xs[i], y, w, h, t, s, f, b if not grueso else TINTA, tam=8.6)
        if i < 4: flecha(d, xs[i] + w + 1, y + h / 2, xs[i + 1] - 2, y + h / 2, AZUL)
    # rechazo
    caja(d, 320, 4, 92, 38, 'RECHAZADO', 'con justificación', ROJO_CL, ROJO, tam=8)
    flecha(d, 366, y - 1, 366, 44, ROJO, punteada=True)
    caja(d, 426, 4, 92, 38, 'SUSTITUIDO', 'si se corrige lo aprobado', GRIS_CL, GRIS, tam=8)
    flecha(d, 472, y - 1, 472, 44, GRIS, punteada=True)
    d.add(String(2, H - 12, 'Del Diario Oficial a la pantalla', fontName='Arial-Bold', fontSize=8.5, fillColor=GRIS))
    d.add(String(108, 22, 'Nada se aprueba solo. El sistema nunca cambia', fontName='Arial', fontSize=7.3, fillColor=GRIS))
    d.add(String(108, 12, 'una cifra publicada ni rellena semanas faltantes.', fontName='Arial', fontSize=7.3, fillColor=GRIS))
    return d

def pie(canvas, doc, titulo):
    canvas.saveState()
    canvas.setFont('Arial', 7.5); canvas.setFillColor(GRIS)
    canvas.drawString(0.6 * inch, 0.45 * inch, f'GDM NEXO · {titulo}')
    canvas.drawRightString(letter[0] - 0.6 * inch, 0.45 * inch, f'Página {doc.page} · 27/12/2026')
    canvas.restoreState()

def construir(story, titulo):
    doc = BaseDocTemplate(SALIDA, pagesize=letter, leftMargin=0.6 * inch, rightMargin=0.6 * inch,
                          topMargin=0.6 * inch, bottomMargin=0.7 * inch, title=titulo, author='GDM NEXO')
    fr = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id='f')
    doc.addPageTemplates([PageTemplate(id='p', frames=[fr], onPage=lambda c, d: pie(c, d, titulo))])
    doc.build(story)

AVISO_CIFRAS = ('<b>Las cifras de los ejemplos son inventadas</b> para explicar la mecánica. No son cuotas ni '
                'estímulos reales: los reales salen del DOF y los aprueba Super Admin.')

# =============================================================================
def pdf_indicadores():
    s = []
    s.append(P('Estímulo fiscal a combustibles', 'h1'))
    s.append(P('Cómo funciona en <b>Contabilidad → Indicadores económicos</b> (lo que ve el usuario)', 'h3'))
    s.append(Spacer(1, 4))
    s.append(recuadro(
        'La SHCP publica <b>cada semana</b> en el Diario Oficial (DOF) un acuerdo con el porcentaje, el monto del estímulo '
        'fiscal, la cuota disminuida del IEPS y una cantidad complementaria por litro para tres combustibles: '
        '<b>diésel</b>, <b>gasolina menor a 91 octanos</b> y <b>gasolina mayor o igual a 91 octanos</b>. NEXO lee esos '
        'acuerdos del DOF; Super Admin los revisa y los aprueba, y <b>sólo entonces</b> aparecen en esta tarjeta.',
        AZUL_CL, AZUL))
    s.append(Spacer(1, 8))
    s.append(diagrama_flujo('indicadores'))
    s.append(P('Dónde está y quién la ve', 'h2'))
    s.append(tabla([
        ['Dato', 'Respuesta'],
        ['Menú', 'Contabilidad → <b>Indicadores económicos</b> (ruta /contabilidad/indicadores). La tarjeta '
                 '«Estímulo fiscal al diésel» está <b>al final de la página</b>, después de las herramientas fiscales.'],
        ['Quién la ve', 'Cualquier usuario con el módulo de <b>Contabilidad</b>. No hace falta un permiso especial: '
                        'es de sólo lectura y la calculadora no guarda nada.'],
        ['Qué se enseña', '<b>Sólo lo APROBADO</b> por Super Admin. Lo pendiente, lo rechazado y las versiones '
                          'sustituidas no aparecen aquí.'],
        ['«Hoy»', 'Se toma con la <b>hora de México</b> en el servidor (no con la hora de la computadora ni en UTC). '
                  'A las 23:00 del viernes todavía rige el acuerdo de esa semana.'],
    ], [1.3 * inch, 6.0 * inch]))

    s.append(P('1. Las tres pestañas de combustible', 'h2'))
    s.append(P('Arriba a la derecha hay tres botones: <b>Diésel</b>, <b>Gasolina menor a 91 octanos</b> y '
               '<b>Gasolina mayor o igual a 91 octanos</b>. El que está en azul es el activo; los demás, en verde claro. '
               'Cambiar de pestaña cambia <b>las tres partes</b> de la tarjeta: la vigencia, el histórico y la calculadora. '
               'El título dice «diésel» porque es el caso más común, pero las tres funcionan igual.'))

    s.append(P('2. La tarjeta de vigencia', 'h2'))
    s.append(P('Busca el acuerdo <b>aprobado</b> cuyo periodo cubre el día de hoy para el combustible elegido. '
               'Hay dos formas de verla:'))
    s.append(P('a) Hay un acuerdo vigente (recuadro verde)', 'h3'))
    s.append(tabla([
        ['Campo', 'Qué es', 'De dónde sale'],
        ['vigente del … al …', 'El periodo que publica el acuerdo (normalmente de sábado a viernes; el de fin de año '
                               'puede ser más corto).', 'El texto del acuerdo, tal cual.'],
        ['Porcentaje de estímulo', 'Qué parte de la cuota del IEPS se descuenta esa semana.', 'Artículo Primero del acuerdo.'],
        ['Estímulo por litro', 'El monto del estímulo en pesos por litro.', 'Artículo Segundo.'],
        ['Cuota IEPS (anual)', 'La cuota del IEPS por litro del ejercicio, contra la que se aplica el porcentaje.',
         'El acuerdo anual de cuotas (otro acuerdo del DOF, de diciembre). Si no está aprobada, sale un aviso ámbar.'],
        ['Estímulo complementario', 'Cantidad adicional por litro.', 'Artículo Cuarto.'],
        ['Cuota disminuida', 'La cuota del IEPS que queda después del estímulo.', 'Artículo Tercero.'],
        ['Acuerdo / Publicado / Ver en el DOF', 'Número de acuerdo, fecha de publicación y enlace a la nota oficial.',
         'La nota del DOF que se leyó.'],
        ['Actualizado', 'Cuándo lo aprobó Super Admin.', 'La bitácora de aprobación.'],
    ], [1.55 * inch, 3.25 * inch, 2.5 * inch]))
    s.append(Spacer(1, 4))
    s.append(P('Las cifras se enseñan con <b>4 decimales</b>, como las publica el DOF, y nunca se redondean '
               'pasando por números de punto flotante.', 'chico'))
    s.append(P('b) No hay acuerdo vigente (recuadro ámbar)', 'h3'))
    s.append(P('Sale <b>«Sin información vigente validada»</b>. Debajo, por separado, el <b>último registro</b> aprobado '
               '(número de acuerdo, periodo, porcentaje y estímulo por litro) con su enlace al DOF. Un acuerdo vencido '
               '<b>nunca se presenta como vigente</b>. Causas típicas:'))
    s.append(li('El acuerdo de esta semana ya salió en el DOF pero Super Admin todavía no lo aprueba.'))
    s.append(li('El reloj diario no está encendido en el servidor, o la consulta del DOF falló (Super Admin lo ve en «Corridas»).'))
    s.append(li('Nunca se ha aprobado ningún acuerdo de ese combustible: entonces dice «Todavía no hay ningún acuerdo aprobado».'))
    s.append(li('Raro: hay <b>dos</b> registros aprobados para hoy. Entonces no enseña ninguno y pide que Super Admin lo '
                'revise. La base de datos impide aprobar periodos encimados, así que no debería pasar.'))

    s.append(P('3. Histórico semanal', 'h2'))
    s.append(P('Una tabla con <b>un renglón por periodo publicado</b> (la «semana» del acuerdo, no la semana ISO del '
               'calendario). Filtros:'))
    s.append(li('<b>Ejercicio</b>: el año. «Todos» enseña todos los años con datos aprobados.'))
    s.append(li('<b>Mes</b>: sólo se activa cuando hay un ejercicio elegido; trae los periodos que tocan ese mes.'))
    s.append(P('Columnas: Periodo · Porcentaje · Estímulo / L · Complementario / L · Cuota disminuida · Acuerdo (enlace al DOF) · '
               'Publicado. Si un acuerdo se corrigió después de aprobado, junto al número aparece <b>v2</b>, <b>v3</b>…: '
               'es la versión vigente; las anteriores quedan guardadas como «sustituidas» y sólo las ve Super Admin.'))

    s.append(PageBreak())
    s.append(P('4. La calculadora', 'h2'))
    s.append(recuadro('<b>Es una estimación informativa.</b> No guarda nada, no genera pólizas y <b>no es</b> el '
                      'acreditamiento del IEPS previsto en la Ley de Ingresos. La propia pantalla lo dice debajo del '
                      'resultado: «Estimación sujeta a los requisitos legales y fiscales aplicables».'))
    s.append(Spacer(1, 6))
    s.append(tabla([
        ['Campo', 'Cómo se llena', 'Regla'],
        ['Fecha de adquisición', 'DD/MM/AAAA, con el campo de fecha de NEXO.', 'Obligatoria. Decide qué acuerdo se usa.'],
        ['Litros', 'Número positivo.', 'Obligatorio. Hasta 3 decimales.'],
        ['Precio por litro', 'Opcional.', 'Hasta 4 decimales. Sólo sirve para enseñar el importe de la compra.'],
        ['UUID del CFDI', 'Opcional. El folio fiscal de la factura del combustible.',
         'Sólo se revisa que tenga el formato de un UUID. <b>Todavía no se busca</b> en los XML recibidos (es la fase 7).'],
    ], [1.5 * inch, 2.7 * inch, 3.1 * inch]))
    s.append(P('Cómo calcula', 'h3'))
    s.append(P('Busca el acuerdo <b>aprobado</b> del combustible de la pestaña cuyo periodo cubra la fecha de adquisición '
               '(no la de hoy). Con él, el servidor hace la cuenta con números exactos:'))
    s.append(tabla([
        ['Resultado', 'Fórmula'],
        ['Estímulo estimado', 'litros × estímulo por litro, redondeado a 2 decimales'],
        ['Complementario estimado', 'litros × estímulo complementario por litro, redondeado a 2 decimales'],
        ['Suma de ambos', 'estímulo estimado + complementario estimado'],
        ['Importe de la compra', 'litros × precio por litro, redondeado a 2 decimales (sólo si se escribió el precio)'],
    ], [2.0 * inch, 5.3 * inch]))
    s.append(Spacer(1, 6))
    s.append(P('Ejemplo', 'h3'))
    s.append(recuadro(AVISO_CIFRAS, GRIS_CL, GRIS, 'chico'))
    s.append(Spacer(1, 4))
    s.append(tabla([
        ['Dato', 'Valor del ejemplo'],
        ['Fecha de adquisición', '15/01/2027 → cae en un acuerdo aprobado con estímulo de <b>$1.2345</b> por litro y complementario de <b>$0.1000</b>'],
        ['Litros / precio', '250 litros a $25.50'],
        ['Estímulo estimado', '250 × 1.2345 = 308.625 → <b>$308.63</b>'],
        ['Complementario estimado', '250 × 0.1000 = <b>$25.00</b>'],
        ['Suma de ambos', '<b>$333.63</b>'],
        ['Importe de la compra', '250 × 25.50 = <b>$6,375.00</b>'],
    ], [2.0 * inch, 5.3 * inch]))
    s.append(P('Cuándo no calcula (y te dice por qué)', 'h3'))
    s.append(li('«No hay un estímulo aprobado que cubra el DD/MM/AAAA»: no hay acuerdo aprobado para esa fecha '
                '(no ha salido, no se ha aprobado, o la fecha es anterior a lo importado).'))
    s.append(li('«Hay más de un registro aprobado para esa fecha: avisa a Super Admin».'))
    s.append(li('Errores de captura: fecha inválida, litros con más de 3 decimales o en cero, precio inválido, UUID con mal formato.'))

    s.append(P('5. Lo que todavía no hace', 'h2'))
    s.append(tabla([
        ['Pendiente', 'Qué significa para el usuario'],
        ['Ligar el estímulo a la compra (fase 7)', 'La calculadora no lee la factura del combustible, no guarda el '
            'resultado ni lo lleva a tesorería o a una póliza, ni lo asocia a un vehículo. Hoy se usa como referencia.'],
        ['Región fronteriza (norte y sur)', 'Los acuerdos de frontera se guardan como evidencia, pero sus estímulos '
            '(por zona y distancia a la línea divisoria) no se muestran ni se calculan.'],
        ['Encender en producción', 'Mientras Super Admin no encienda la consulta diaria e importe y apruebe el '
            'histórico, la tarjeta dirá «Sin información vigente validada».'],
    ], [2.2 * inch, 5.1 * inch]))
    s.append(Spacer(1, 8))
    s.append(P('Preguntas rápidas', 'h2'))
    s.append(tabla([
        ['Pregunta', 'Respuesta'],
        ['¿Por qué no veo el acuerdo que salió hoy en el DOF?', 'El acuerdo entra en vigor al día siguiente de su '
            'publicación y, además, necesita la aprobación de Super Admin. Hasta entonces verás el anterior o el aviso ámbar.'],
        ['¿Puedo cambiar una cifra?', 'No desde aquí. Sólo Super Admin corrige, con justificación, y queda en bitácora.'],
        ['¿La calculadora afecta mi contabilidad?', 'No. No guarda ni genera pólizas.'],
        ['¿El enlace «Ver en el DOF» es oficial?', 'Sí: abre la nota en dof.gob.mx de donde se leyeron las cifras.'],
    ], [2.6 * inch, 4.7 * inch]))
    construir(s, 'Estímulo fiscal a combustibles — Indicadores')

# =============================================================================
def pdf_superadmin():
    s = []
    s.append(P('Estímulos a combustibles (DOF)', 'h1'))
    s.append(P('Cómo funciona en <b>Super Admin → Plataforma</b> (quien revisa y aprueba)', 'h3'))
    s.append(Spacer(1, 4))
    s.append(recuadro(
        'Lo que NEXO lee del Diario Oficial <b>entra PENDIENTE</b> y nadie lo ve hasta que Super Admin lo aprueba aquí. '
        'Sólo lo aprobado aparece en Contabilidad → Indicadores económicos para todas las empresas. El sistema '
        '<b>nunca</b> cambia una cifra publicada, no extiende vigencias ni rellena semanas que falten: '
        'los cotejos son <b>avisos</b> para quien aprueba, no correcciones.', AZUL_CL, AZUL))
    s.append(Spacer(1, 8))
    s.append(diagrama_flujo('superadmin'))
    s.append(P('Dónde está y quién entra', 'h2'))
    s.append(tabla([
        ['Dato', 'Respuesta'],
        ['Menú', 'Plataforma → <b>Estímulos a combustibles (DOF)</b> (ruta /admin/estimulos-combustibles).'],
        ['Quién', 'Sólo <b>SUPER_ADMIN</b>. El servidor lo exige en cada ruta, no sólo el menú.'],
        ['Rastro', 'Cada aprobación, rechazo y corrección queda en la bitácora del registro (quién, cuándo, campo, '
                   'antes, después y justificación) y también en el registro de auditoría de la plataforma.'],
        ['Alcance', 'Los datos son <b>globales</b> (no por empresa): lo que apruebas lo ven todas las empresas con Contabilidad.'],
    ], [1.2 * inch, 6.1 * inch]))

    s.append(P('Qué publica el DOF y qué guarda NEXO', 'h2'))
    s.append(tabla([
        ['Publicación', 'Qué trae', 'Qué hace NEXO'],
        ['Acuerdo semanal de estímulos', 'Por cada combustible (diésel, gasolina &lt;91, gasolina ≥91): porcentaje, '
            'estímulo por litro, cuota disminuida y cantidad complementaria; y el periodo de vigencia.',
            'Lo extrae: <b>un registro por combustible</b>, PENDIENTE.'],
        ['Acuerdo anual de cuotas IEPS', 'La cuota del IEPS por litro de cada combustible para el ejercicio '
            '(sale en diciembre del año anterior).', 'Lo extrae: un registro por combustible, PENDIENTE.'],
        ['Región fronteriza norte / sur', 'Estímulos de gasolinas por zona y distancia a la frontera.',
            'Lo <b>guarda</b> como evidencia; <b>no lo extrae</b> en esta versión.'],
        ['Otra nota parecida', 'Habla de combustibles pero no coincide con lo conocido.', 'La guarda y avisa: «revísala a mano».'],
    ], [1.75 * inch, 3.2 * inch, 2.35 * inch]))

    s.append(P('Los cuatro estados de un registro', 'h2'))
    s.append(tabla([
        ['Estado', 'Qué significa', 'Se ve en Indicadores'],
        ['PENDIENTE', 'Recién leído del DOF, o corregido antes de aprobarse. Espera revisión.', 'No'],
        ['APROBADO', 'Super Admin lo aprobó. Es la cifra que usan la tarjeta, el histórico y la calculadora.', 'Sí'],
        ['RECHAZADO', 'Super Admin lo descartó con una justificación (se queda guardado, no se borra).', 'No'],
        ['SUSTITUIDO', 'Era APROBADO y se corrigió: la versión nueva lo reemplaza. Se conserva para el rastro.', 'No'],
    ], [1.2 * inch, 4.9 * inch, 1.2 * inch]))

    s.append(P('Las cinco pestañas', 'h2'))
    s.append(P('1. Por revisar', 'h3'))
    s.append(P('Todo lo PENDIENTE, en dos tablas: <b>Cuotas IEPS anuales</b> arriba y <b>Acuerdos semanales</b> abajo. '
               'Cada renglón trae sus cifras, el enlace al DOF, la fecha de publicación y, si los hay, los <b>avisos del cotejo</b> '
               '(el renglón se pinta ámbar y los avisos salen debajo). Acciones:'))
    s.append(tabla([
        ['Acción', 'Cómo funciona'],
        ['Aprobar lo marcado', 'Marca las casillas (o «Marcar / desmarcar todos») y oprime el botón. Se aprueba '
            '<b>todo el lote o nada</b>: si uno falla, ninguno queda aprobado. Si alguno trae avisos, la confirmación lo dice.'],
        ['Simular (ojo)', 'Sólo en acuerdos semanales. Enseña cómo se vería en Indicadores y si <b>choca</b> con un periodo '
            'ya aprobado del mismo combustible. Dice «Se puede aprobar» o «No se puede aprobar así».'],
        ['Corregir (lápiz)', 'Cambia porcentaje, estímulo, cuota disminuida, complementario o fechas (en cuotas: cuota y '
            '«rige desde»). <b>Justificación obligatoria.</b> En lo pendiente se corrige en su lugar.'],
        ['Rechazar (X)', 'Sólo lo pendiente. <b>Justificación obligatoria</b>; queda en la bitácora.'],
        ['Bitácora (reloj)', 'Historial del registro: cuándo, acción, campo, antes, después, justificación y usuario.'],
    ], [1.5 * inch, 5.8 * inch]))
    s.append(Spacer(1, 4))
    s.append(recuadro('<b>Orden al importar un ejercicio: primero las cuotas IEPS anuales, luego los semanales.</b> El cotejo '
                      'de cada semanal se hace contra la cuota anual <b>aprobada</b>. Al aprobar (o corregir) una cuota, NEXO '
                      '<b>vuelve a cotejar</b> todos los semanales pendientes y sus avisos se actualizan solos.'))
    s.append(P('2. Publicados', 'h3'))
    s.append(P('Lo APROBADO, lo RECHAZADO y lo SUSTITUIDO, con filtro por ejercicio. Desde aquí también se puede '
               '<b>corregir lo aprobado</b>: NEXO pide confirmar y guarda una <b>versión nueva ya aprobada</b> en la misma operación; '
               'la anterior queda SUSTITUIDA (no se borra) y en Indicadores aparece «v2».'))
    s.append(P('3. Publicaciones del DOF', 'h3'))
    s.append(P('Cada nota leída del DOF: fecha, número de nota, título (enlace a dof.gob.mx), tipo (semanal, cuotas, '
               'frontera norte, frontera sur, otro), estado de la lectura (extraída, error, no aplica), cuántos registros '
               'salieron y la <b>huella</b> (SHA-256 del contenido guardado). La huella permite probar después que la cifra '
               'aprobada salió de ese texto exacto. Filtro por tipo.'))
    s.append(P('4. Corridas', 'h3'))
    s.append(P('Cada consulta al DOF (diaria, manual o histórica), con inicio, rango, resultado, notas detectadas, registros '
               'nuevos, repetidos y el detalle del error si lo hubo. Se refresca sola cada 15 segundos.'))
    s.append(tabla([
        ['Resultado', 'Qué pasó'],
        ['OK', 'Leyó y guardó registros nuevos.'],
        ['SIN_NOVEDAD', 'Consultó y no había nada nuevo (lo ya leído no se repite).'],
        ['EN_CURSO', 'Sigue trabajando (el histórico tarda: una consulta por segundo).'],
        ['PARCIAL', 'Guardó algo, pero una parte falló (fuente o extracción). Lo guardado se queda.'],
        ['ERROR_FUENTE', 'El DOF no respondió o cambió su formato. No se guardó nada nuevo; lo anterior no cambia.'],
        ['ERROR_EXTRACCION', 'Leyó la nota pero sus tablas no pasaron la revisión (ver Publicaciones del DOF).'],
    ], [1.5 * inch, 5.8 * inch]))
    s.append(KeepTogether([P('5. Configuración', 'h3'), tabla([
        ['Bloque', 'Qué hace'],
        ['Consulta diaria', 'Casilla «Consultar el DOF todos los días», <b>hora</b> (México, HH:MM; de fábrica 08:30) y '
            '<b>días hacia atrás</b> (0 a 31; de fábrica 7). El servidor revisa cada 15 minutos si ya pasó la hora y aún '
            'no se consultó hoy; cambiar la hora no requiere reiniciar.'],
        ['Consultar ahora', 'Corrida manual con «Desde» y «Hasta» (vacío = los últimos días configurados). '
            '<b>Máximo 62 días</b> por consulta.'],
        ['Importar histórico', 'Busca en el DOF todos los acuerdos semanales de un ejercicio y sus cuotas IEPS anuales. '
            'Corre en segundo plano, una consulta por segundo; todo entra PENDIENTE. Lo ya leído no se repite.'],
    ], [1.5 * inch, 5.8 * inch])]))

    s.append(P('El cotejo: qué revisa NEXO antes de que apruebes', 'h2'))
    s.append(P('<b>Errores</b> (no se guarda ningún renglón y la publicación queda en ERROR): un combustible repetido o '
               'faltante, una cifra que no es número, negativa, con más de 6 decimales, un porcentaje fuera de 0–100, o un '
               'periodo que termina antes de empezar.'))
    s.append(P('<b>Avisos</b> (se guarda PENDIENTE y el aviso queda a la vista):'))
    s.append(tabla([
        ['Aviso', 'Por qué importa'],
        ['El periodo dura más de 7 días', 'Lo usual es 7 o menos.'],
        ['El periodo empieza el día de la publicación o antes', 'El acuerdo entra en vigor al día siguiente.'],
        ['cuota − estímulo no da la cuota disminuida', 'Las tres cifras deben cuadrar contra la cuota anual aprobada '
            '(tolerancia: un diezmilésimo).'],
        ['el porcentaje de la cuota no da el estímulo', 'El porcentaje viene redondeado a 2 decimales; la tolerancia es '
            'de medio centésimo de punto sobre la cuota.'],
        ['sin cuota IEPS anual aprobada; no se cotejó', 'Falta aprobar la cuota del ejercicio. Apruébala y el aviso se recalcula.'],
        ['Difiere del registro existente (versión n)', 'El mismo acuerdo y periodo ya estaba con otras cifras.'],
        ['Las cuotas se publicaron fuera de diciembre', 'Lo usual es diciembre del año anterior.'],
    ], [2.6 * inch, 4.7 * inch]))
    s.append(Spacer(1, 6))
    s.append(P('Ejemplo del cotejo', 'h3'))
    s.append(recuadro(AVISO_CIFRAS, GRIS_CL, GRIS, 'chico'))
    s.append(Spacer(1, 4))
    s.append(tabla([
        ['Dato', 'Cuadra', 'No cuadra'],
        ['Cuota IEPS anual aprobada', '$6.0000', '$6.0000'],
        ['Porcentaje del acuerdo', '20.00%', '20.00%'],
        ['Estímulo por litro', '$1.2000 (20% de 6 = 1.2000: cuadra)', '$1.2000'],
        ['Cuota disminuida', '$4.8000 (6 − 1.2 = 4.8: cuadra)', '$4.7000 → aviso: «cuota 6.0000 − estímulo 1.2000 no da la '
            'cuota disminuida 4.7000 (diferencia 0.1000)»'],
    ], [2.0 * inch, 2.3 * inch, 3.0 * inch]))
    s.append(Spacer(1, 4))
    s.append(P('Con un aviso así: abre «Ver en el DOF», compara contra la nota y decide. Si la extracción leyó mal, '
               '<b>corrige</b> con justificación; si el DOF dice eso, aprueba sabiendo del aviso o rechaza.'))

    s.append(P('Candados que pone el servidor', 'h2'))
    s.append(li('<b>Sin periodos encimados:</b> la base de datos impide tener dos registros APROBADOS del mismo combustible '
                'con fechas que se enciman (y lo mismo con las cuotas). Si lo intentas, sale «No se puede aprobar: el acuerdo … ya cubre del … al …».'))
    s.append(li('<b>Sólo se aprueba lo pendiente:</b> si otro Super Admin ya lo movió, pide recargar la lista.'))
    s.append(li('<b>Todo o nada:</b> de 1 a 500 registros por aprobación, en una sola operación.'))
    s.append(li('<b>Nada se borra:</b> rechazar y sustituir conservan el registro y su bitácora.'))
    s.append(li('<b>Si el DOF falla a medio camino</b>, lo guardado se queda, la corrida dice PARCIAL o ERROR_FUENTE y '
                'ningún registro anterior cambia.'))

    s.append(P('Encenderlo en producción (una sola vez)', 'h2'))
    s.append(num(1, '<b>En Render</b> (panel del servicio backend → Environment): agregar la variable '
                    '<font face="Courier">ENABLE_DOF_ESTIMULOS_CRON</font> con valor <font face="Courier">true</font> y '
                    'guardar; Render reinicia el servicio. Sin esta variable el reloj diario no corre (la consulta manual y '
                    'el histórico sí funcionan).'))
    s.append(num(2, '<b>Super Admin → Estímulos a combustibles → Configuración:</b> revisar hora y días hacia atrás.'))
    s.append(num(3, '<b>Importar histórico</b> del ejercicio 2026. Seguir el avance en la pestaña Corridas hasta que deje de decir EN_CURSO.'))
    s.append(num(4, '<b>Por revisar → Cuotas IEPS anuales:</b> cotejar contra el DOF y aprobar las cuotas primero.'))
    s.append(num(5, '<b>Por revisar → Acuerdos semanales:</b> revisar los avisos (ya recotejados contra la cuota aprobada), '
                    'simular si hace falta y aprobar.'))
    s.append(num(6, 'Abrir Contabilidad → Indicadores económicos y comprobar que la tarjeta enseña el acuerdo vigente.'))
    s.append(num(7, 'A partir de ahí, cada semana: la consulta diaria trae el acuerdo nuevo como PENDIENTE y Super Admin lo '
                    'aprueba. Las cuotas de 2027 llegan con la consulta diaria (salieron en el DOF del 22/12/2026).'))
    s.append(Spacer(1, 6))
    s.append(recuadro('El acuerdo semanal entra en vigor <b>al día siguiente</b> de publicarse. Si se aprueba tarde, '
                      'Indicadores dirá «Sin información vigente validada» los días que falte la aprobación. '
                      'Conviene revisar «Por revisar» cada viernes o sábado.'))

    s.append(P('De dónde lee NEXO (detalle técnico)', 'h2'))
    s.append(tabla([
        ['Tema', 'Cómo se resolvió'],
        ['Fuente', 'El <b>SIDOF</b> de Gobernación (sidof.segob.gob.mx), que da el índice de cada día y el contenido de '
            'cada nota en JSON. El enlace para personas apunta a dof.gob.mx.'],
        ['robots.txt', 'Se leen los de dof.gob.mx y del SIDOF en cada corrida y se salta cualquier ruta prohibida.'],
        ['Cabecera Accept', 'El SIDOF responde 406 si se pide sólo application/json; se manda una cabecera amplia.'],
        ['Certificados', 'Se usa dof.gob.mx sin «www» (el certificado del «www» no coincide). '
            'La verificación TLS <b>nunca</b> se desactiva.'],
        ['Ritmo', 'Una consulta por segundo en el histórico; ningún CAPTCHA ni bloqueo observado.'],
        ['API sin documentar', 'Las rutas JSON del SIDOF no son oficiales y pueden cambiar sin aviso: si la respuesta no '
            'tiene la forma esperada, la corrida falla de forma visible (ERROR_FUENTE) y no guarda nada dudoso.'],
    ], [1.5 * inch, 5.8 * inch]))
    s.append(P('Lo que todavía no hace', 'h2'))
    s.append(li('<b>Región fronteriza</b> norte y sur: se guardan, no se extraen.'))
    s.append(li('<b>Ligar el estímulo a la compra</b> (fase 7): leer el CFDI del combustible, llevarlo a tesorería o a una '
                'póliza y asociarlo a vehículos. Hoy la calculadora de Indicadores es informativa.'))
    construir(s, 'Estímulos a combustibles (DOF) — Super Admin')

{'indicadores': pdf_indicadores, 'superadmin': pdf_superadmin}[CUAL]()
print('ok', SALIDA)
