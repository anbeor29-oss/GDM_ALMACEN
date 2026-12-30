"""Convierte un .md sencillo de docs/ a PDF (titulos, parrafos, listas, tablas, bloques de codigo).

Uso:  python docs/md_a_pdf.py docs/ABC_PRODUCCION.md docs/ABC_PRODUCCION.pdf ["texto del pie"]
"""
import re
import sys
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import cm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (Paragraph, Preformatted, SimpleDocTemplate, Spacer, Table,
                                TableStyle, KeepTogether)

F = 'C:/Windows/Fonts/'
pdfmetrics.registerFont(TTFont('Arial', F + 'arial.ttf'))
pdfmetrics.registerFont(TTFont('Arial-Bold', F + 'arialbd.ttf'))
pdfmetrics.registerFont(TTFont('Arial-Italic', F + 'ariali.ttf'))
pdfmetrics.registerFont(TTFont('Arial-BoldItalic', F + 'arialbi.ttf'))
pdfmetrics.registerFont(TTFont('Consolas', F + 'consola.ttf'))
from reportlab.pdfbase.pdfmetrics import registerFontFamily
registerFontFamily('Arial', normal='Arial', bold='Arial-Bold', italic='Arial-Italic',
                   boldItalic='Arial-BoldItalic')

AZUL = colors.HexColor('#1d4ed8')
S = {
    'h1': ParagraphStyle('h1', fontName='Arial-Bold', fontSize=17, leading=21, textColor=AZUL, spaceAfter=8),
    'h2': ParagraphStyle('h2', fontName='Arial-Bold', fontSize=14, leading=18, textColor=AZUL, spaceBefore=10, spaceAfter=6),
    'h3': ParagraphStyle('h3', fontName='Arial-Bold', fontSize=11.5, leading=15, spaceBefore=8, spaceAfter=4),
    'p': ParagraphStyle('p', fontName='Arial', fontSize=9.5, leading=13, spaceAfter=5),
    'li': ParagraphStyle('li', fontName='Arial', fontSize=9.5, leading=13, leftIndent=14, bulletIndent=4, spaceAfter=2),
    'q': ParagraphStyle('q', fontName='Arial', fontSize=9.5, leading=13, leftIndent=10, backColor=colors.HexColor('#fef3c7'),
                        borderPadding=6, spaceBefore=4, spaceAfter=8),
    'td': ParagraphStyle('td', fontName='Arial', fontSize=8.2, leading=10.5),
    'th': ParagraphStyle('th', fontName='Arial-Bold', fontSize=8.2, leading=10.5, textColor=colors.white),
    'code': ParagraphStyle('code', fontName='Consolas', fontSize=7.8, leading=10, backColor=colors.HexColor('#f1f5f9'),
                           borderPadding=6, spaceBefore=4, spaceAfter=8),
}

SUSTITUIR = {'＋': '+', '▶': '>', '₂': '2'}


def limpia(t):
    for a, b in SUSTITUIR.items():
        t = t.replace(a, b)
    return t


def inline(t):
    t = escape(limpia(t))
    t = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', t)
    t = re.sub(r'`([^`]+)`', r'<font name="Consolas">\1</font>', t)
    t = re.sub(r'(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)', r'<i>\1</i>', t)
    t = re.sub(r'(https?://[^\s<·]+)', r'<link href="\1" color="blue">\1</link>', t)
    return t.replace('\\*', '*')


def tabla(filas, ancho):
    filas = [f for f in filas if not re.match(r'^\|\s*:?-+', f)]
    celdas = [[c.strip() for c in f.strip().strip('|').split('|')] for f in filas]
    n = max(len(c) for c in celdas)
    datos = []
    for i, c in enumerate(celdas):
        c += [''] * (n - len(c))
        datos.append([Paragraph(inline(x), S['th'] if i == 0 else S['td']) for x in c])
    largos = [max(len(celdas[r][k]) if k < len(celdas[r]) else 0 for r in range(len(celdas))) for k in range(n)]
    pesos = [min(max(l, 9), 60) for l in largos]
    tot = sum(pesos)
    t = Table(datos, colWidths=[ancho * p / tot for p in pesos], repeatRows=1)
    t.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), AZUL),
        ('GRID', (0, 0), (-1, -1), 0.4, colors.HexColor('#cbd5e1')),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#f8fafc')]),
        ('TOPPADDING', (0, 0), (-1, -1), 3), ('BOTTOMPADDING', (0, 0), (-1, -1), 3),
    ]))
    return t


def convertir(md, pdf, texto_pie='ABC del módulo de Producción'):
    lineas = open(md, encoding='utf-8').read().splitlines()
    doc = SimpleDocTemplate(pdf, pagesize=letter, leftMargin=1.8 * cm, rightMargin=1.8 * cm,
                            topMargin=1.6 * cm, bottomMargin=1.6 * cm, title=texto_pie)
    ancho = letter[0] - 3.6 * cm
    h = []
    i = 0
    par = []

    def vacia_par():
        if par:
            h.append(Paragraph(inline(' '.join(par)), S['p']))
            par.clear()

    while i < len(lineas):
        l = lineas[i]
        if l.startswith('```'):
            vacia_par()
            j = i + 1
            bloque = []
            while j < len(lineas) and not lineas[j].startswith('```'):
                bloque.append(limpia(lineas[j]))
                j += 1
            h.append(Preformatted('\n'.join(bloque), S['code']))
            i = j + 1
            continue
        if l.startswith('|'):
            vacia_par()
            filas = []
            while i < len(lineas) and lineas[i].startswith('|'):
                filas.append(lineas[i])
                i += 1
            h.append(tabla(filas, ancho))
            h.append(Spacer(1, 6))
            continue
        m = re.match(r'^(#{1,3}) (.*)', l)
        if m:
            vacia_par()
            h.append(Paragraph(inline(m.group(2)), S['h' + str(len(m.group(1)))]))
        elif l.strip() == '---':
            vacia_par()
            h.append(Spacer(1, 6))
        elif l.startswith('> '):
            vacia_par()
            q = [l[2:]]
            while i + 1 < len(lineas) and lineas[i + 1].startswith('> '):
                i += 1
                q.append(lineas[i][2:])
            h.append(Paragraph(inline(' '.join(q)), S['q']))
        elif re.match(r'^\s*([-*]|\d+\.) ', l):
            vacia_par()
            m2 = re.match(r'^\s*([-*]|\d+\.) (.*)', l)
            texto = [m2.group(2)]
            while i + 1 < len(lineas) and re.match(r'^\s{2,}\S', lineas[i + 1]) and not re.match(r'^\s*([-*]|\d+\.) ', lineas[i + 1]):
                i += 1
                texto.append(lineas[i].strip())
            viñeta = '•' if m2.group(1) in '-*' else m2.group(1)
            h.append(Paragraph(inline(' '.join(texto)), S['li'], bulletText=viñeta))
        elif not l.strip():
            vacia_par()
        else:
            par.append(l.strip())
        i += 1
    vacia_par()

    def pie(c, d):
        c.saveState()
        c.setFont('Arial', 7.5)
        c.setFillColor(colors.grey)
        c.drawString(1.8 * cm, 1 * cm, 'GDM NEXO — ' + texto_pie)
        c.drawRightString(letter[0] - 1.8 * cm, 1 * cm, f'Página {d.page}')
        c.restoreState()

    doc.build(h, onFirstPage=pie, onLaterPages=pie)


if __name__ == '__main__':
    convertir(*sys.argv[1:4])
