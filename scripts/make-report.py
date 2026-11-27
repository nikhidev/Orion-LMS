import sys
from pathlib import Path
from xml.sax.saxutils import escape
import re
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Preformatted, PageBreak, Table, TableStyle, Spacer

root = Path(sys.argv[1])
src = (root / "README.md").read_text(encoding="utf-8")
out = root / "output/pdf/Orion-LMS-Project-Report.pdf"
ink = colors.HexColor("#173631")
green = colors.HexColor("#28634E")
pale = colors.HexColor("#E7EFE3")
muted = colors.HexColor("#4D6058")
body = ParagraphStyle("body", fontName="Helvetica", fontSize=9.25, leading=13, spaceAfter=7, textColor=ink)
heading = ParagraphStyle("heading", parent=body, fontName="Helvetica-Bold", fontSize=15, leading=18, spaceBefore=12, spaceAfter=8)
title = ParagraphStyle("title", parent=heading, fontSize=37, leading=41, spaceBefore=0, spaceAfter=16)
cell = ParagraphStyle("cell", parent=body, fontSize=8.6, leading=11.2)
sub = ParagraphStyle("sub", parent=heading, fontSize=11.5, leading=14, spaceBefore=8)
mono = ParagraphStyle("code", parent=body, fontName="Courier", fontSize=8.4)
story = []
rows = []
snippet = None

def paragraph(text, style=body):
    text = escape(text).replace(chr(96), "")
    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r"\1", text)
    text = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", text)
    return Paragraph(text, style)

for line in src.splitlines() + [""]:
    if line.startswith("|"):
        fields = [value.strip() for value in line.strip("|").split("|")]
        if fields[0] != "---":
            rows.append([paragraph(value if rows else "**" + value + "**", cell) for value in fields])
        continue
    if rows:
        widths = [100, 129, 260] if rows[0][0].getPlainText() == "Demo role" else [29, 138, 322]
        table = Table(rows, colWidths=widths, repeatRows=1, hAlign="LEFT")
        table.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("BACKGROUND", (0, 0), (-1, 0), pale),
            ("LINEBELOW", (0, 0), (-1, -1), .5, pale),
            ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ]))
        story.extend([table, Spacer(1, 8)])
        rows = []
    if line.startswith(chr(96) * 3):
        if snippet is None:
            snippet = []
        else:
            story.append(Preformatted("\n".join(snippet), mono))
            snippet = None
    elif snippet is not None:
        snippet.append(line)
    elif line.startswith("# "):
        story.append(paragraph(line[2:], title))
    elif line in ("### Run with Docker Compose", "## Assessment evidence"):
        story.append(PageBreak())
        story.append(paragraph(line.lstrip("# "), heading))
    elif line.startswith("### "):
        story.append(paragraph(line[4:], sub))
    elif line.startswith("## "):
        story.append(paragraph(line[3:], heading))
    elif line:
        story.append(paragraph(line))

def frame(canvas, doc):
    canvas.setFillColor(green)
    canvas.rect(49, 788, 44, 2, fill=1, stroke=0)
    canvas.setFillColor(muted)
    canvas.setFont("Helvetica", 8)
    canvas.drawString(49, 800, "ORION LMS  /  LOCAL REVIEW REPORT")
    canvas.drawString(49, 35, "COURSE AUTHORING, LEARNING & ASSESSMENT")
    canvas.drawRightString(546, 35, str(doc.page))

document = SimpleDocTemplate(str(out), pagesize=A4, leftMargin=49, rightMargin=49,
                             topMargin=65, bottomMargin=53, title="Orion LMS Project Report")
document.build(story, onFirstPage=frame, onLaterPages=frame)
