"""Genera docs/COBERTURA_BANCOS.pdf: qué estados de cuenta sabe leer NEXO.

POR QUÉ ESTE SCRIPT EXISTE. El PDF anterior se hizo a mano una vez y se quedó
un mes sin tocar: marcaba como «Pendiente» a Afirme, Bancrea, Nu, Mercado Pago
y Consubanco, que llevaban semanas funcionando, y no mencionaba las tarjetas de
crédito. Un documento de cobertura que no se regenera miente enseguida.

LO QUE AQUÍ NO VA: las claves ABM de cada banco. El PDF anterior las traía y
estaban mal pareadas —le daba a BBVA la 012 y la 072, y la 072 es Banorte—.
Una clave inventada en un documento que se enseña es peor que no ponerla.

    python -I scripts/docs/cobertura-bancos.py

La lista se mantiene A MANO y a propósito: sale de leer `detectarBanco`,
`detectarEmisorTarjeta` y el despachador de `extractor-movimientos.service.ts`.
Sacarla por regex del código daría la ilusión de estar siempre al día y se
rompería en silencio el día que alguien cambie el formato de una línea.
"""
import datetime
import os
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import cm
from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer, Table,
                                TableStyle)

AQUI = os.path.dirname(os.path.abspath(__file__))
SALIDA = os.path.normpath(os.path.join(AQUI, "..", "..", "..", "docs",
                                       "COBERTURA_BANCOS.pdf"))

VERDE = colors.HexColor("#15803d")
AZUL = colors.HexColor("#1e40af")
GRIS = colors.HexColor("#6b7280")
GRIS_CLARO = colors.HexColor("#f3f4f6")

# (banco, tipo de cuenta, lector, con qué se probó)
#
# «Lector propio»  = tiene su propio parser porque su formato no es tabular o
#                    su plantilla engaña al general.
# «Lector general» = lo lee el tabular de siempre (DIA · CONCEPTO · CARGO ·
#                    ABONO · SALDO).
CUENTAS = [
    ("BBVA México", "Cheques", "Propio (OPER/LIQ)", "Prueba automática"),
    ("BBVA México", "Cheques", "General (vertical)", "Prueba automática"),
    ("Banorte", "Cheques", "General", "Prueba automática"),
    ("Banamex (Citibanamex)", "Cheques", "Propio (por bloques)", "Estado real"),
    ("Santander", "Cheques + Dinero Creciente", "General (separa la inversión)", "Estado real"),
    ("Scotiabank", "Cheques", "General", "Estado real"),
    ("HSBC", "Cheques", "Propio (texto cifrado)", "Prueba automática"),
    ("BanRegio", "Cheques", "Propio (SPEI multilínea)", "Estado real"),
    ("Banco del Bajío", "Cheques", "General", "Estado real"),
    ("Ve por Más", "Cheques", "General", "Sin estado de muestra"),
    ("Afirme", "Cheques", "Propio (estado como CFDI)", "Estado real"),
    ("Bancrea", "Cheques", "Propio (importes al inicio)", "Estado real"),
    ("Consubanco", "Cheques", "Propio (CONSUCUENTA)", "Estado real"),
    ("Nu México", "Cuenta", "Propio (narrativo)", "Estado real"),
    ("Mercado Pago", "Cuenta", "Propio (valor+saldo pegados)", "Estado real"),
    ("Revolut", "Cuenta + INVERSIÓN diaria", "Propio (separa los dos productos)", "Estado real"),
    ("Stripe", "Cobrador de pagos", "Propio (bruto/comisión/neto)", "Prueba automática"),
    ("Banorte", "TARJETA DE CRÉDITO", "Propio (pasivo)", "Estado real"),
    ("Banco Plata", "TARJETA DE CRÉDITO", "Propio (pasivo)", "Prueba automática"),
    ("Stori", "TARJETA DE CRÉDITO", "Propio (pasivo)", "Sin estado de muestra"),
]

# Lo que todavía no se lee, dicho sin adornos.
FALTA = [
    ("PDF escaneado (sin texto)", "No hay OCR en el servidor. Se avisa en pantalla "
     "en vez de devolver un estado vacío."),
    ("Bancos sin estado de muestra", "El lector general los intenta; hasta ver un "
     "estado real no se puede prometer que cuadren."),
    ("Inbursa, Banco Azteca, BanCoppel, Mifel, Multiva, Intercam, Banco Base, "
     "CIBanco, Actinver, Invex, Bansi", "Sin lector probado. Caen en el lector "
     "general, que acierta cuando el estado es tabular."),
]


def main():
    doc = SimpleDocTemplate(
        SALIDA, pagesize=letter,
        leftMargin=2 * cm, rightMargin=2 * cm,
        topMargin=1.8 * cm, bottomMargin=1.8 * cm,
        title="Cobertura de lectura de estados de cuenta",
        author="GDM NEXO",
    )

    h1 = ParagraphStyle("h1", fontName="Helvetica-Bold", fontSize=16,
                        textColor=AZUL, spaceAfter=2)
    h2 = ParagraphStyle("h2", fontName="Helvetica-Bold", fontSize=11,
                        textColor=AZUL, spaceBefore=14, spaceAfter=5)
    p = ParagraphStyle("p", fontName="Helvetica", fontSize=9.2, leading=12.6,
                       spaceAfter=4)
    chico = ParagraphStyle("chico", fontName="Helvetica", fontSize=8,
                           textColor=GRIS, leading=10.5)

    hoy = datetime.date.today().strftime("%d/%m/%Y")
    propios = sum(1 for c in CUENTAS if c[2].startswith("Propio"))
    reales = sum(1 for c in CUENTAS if c[3] == "Estado real")

    hist = []
    hist.append(Paragraph("GDM NEXO", h1))
    hist.append(Paragraph("Cobertura de lectura de estados de cuenta", h1))
    hist.append(Spacer(1, 4))
    hist.append(Paragraph(
        f"<b>{len(CUENTAS)}</b> formatos se leen · <b>{propios}</b> con lector propio · "
        f"<b>{reales}</b> comprobados contra un estado real. Elaborado: {hoy}.", p))
    hist.append(Paragraph(
        "El sistema lee el PDF del estado de cuenta y saca los movimientos para la "
        "conciliación. «Lector propio» significa que ese banco imprime de una forma "
        "que el lector general no entiende y tiene el suyo; no que sea mejor.", chico))

    hist.append(Paragraph("Lo que se lee hoy", h2))
    filas = [["Banco", "Cuenta", "Lector", "Comprobado con"]] + [list(c) for c in CUENTAS]
    t = Table(filas, colWidths=[4.6 * cm, 3.5 * cm, 4.9 * cm, 4.2 * cm], repeatRows=1)
    estilo = [
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8.2),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("BACKGROUND", (0, 0), (-1, 0), AZUL),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#d1d5db")),
    ]
    for i, c in enumerate(CUENTAS, start=1):
        if i % 2 == 0:
            estilo.append(("BACKGROUND", (0, i), (-1, i), GRIS_CLARO))
        if c[1].startswith("TARJETA"):
            estilo.append(("TEXTCOLOR", (1, i), (1, i), colors.HexColor("#b91c1c")))
            estilo.append(("FONTNAME", (1, i), (1, i), "Helvetica-Bold"))
        if c[3] == "Estado real":
            estilo.append(("TEXTCOLOR", (3, i), (3, i), VERDE))
    t.setStyle(TableStyle(estilo))
    hist.append(t)

    hist.append(Paragraph("Las tarjetas de crédito se leen al revés", h2))
    hist.append(Paragraph(
        "Una tarjeta de crédito no es una chequera: es un <b>pasivo</b>. Su cuadre no "
        "es un arrastre de saldo sino «adeudo del periodo anterior + cargos − pagos = "
        "adeudo actual». Una compra <b>sube</b> lo que debes y un pago lo <b>baja</b>, "
        "así que al contabilizar el cargo y el abono van al contrario que en una cuenta "
        "de cheques. El sistema lo distingue solo —busca pago mínimo, límite de crédito "
        "y fecha límite de pago en la carátula— y si ve señales de las dos cosas, gana "
        "la cuenta de depósito.", p))

    hist.append(Paragraph("Lo que todavía no se lee", h2))
    ft = Table([[Paragraph(f"<b>{a}</b>", chico), Paragraph(b, chico)] for a, b in FALTA],
               colWidths=[5.6 * cm, 11.6 * cm])
    ft.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LINEBELOW", (0, 0), (-1, -2), 0.4, colors.HexColor("#e5e7eb")),
    ]))
    hist.append(ft)

    hist.append(Paragraph("Dos cosas que conviene saber", h2))
    hist.append(Paragraph(
        "<b>El PDF del banco puede venir con contraseña.</b> Banorte lo manda cifrado. "
        "NEXO la pide al subirlo; no hace falta quitarle la protección reimprimiéndolo "
        "—eso le borra el texto y lo vuelve ilegible para el sistema—.", p))
    hist.append(Paragraph(
        "<b>Si el estado no cuadra, lo dice.</b> El lector compara los movimientos que "
        "sacó contra los totales y el saldo final que declara el propio banco. Cuando "
        "no coinciden avisa en vez de callarse: un estado al que le falta un renglón "
        "descuadra la conciliación entera.", p))
    hist.append(Spacer(1, 10))
    hist.append(Paragraph(
        "Las claves ABM de cada banco no se incluyen a propósito: la versión anterior "
        "de este documento las traía mal asignadas. Se añadirán cuando se tomen de la "
        "publicación oficial.", chico))
    hist.append(Paragraph(
        "Se regenera con: python -I backend/scripts/docs/cobertura-bancos.py", chico))

    doc.build(hist)
    print(f"escrito: {SALIDA}")


main()
