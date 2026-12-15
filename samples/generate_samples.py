"""
Generates the sample project used by the TenderLens demo:

  ETP Pump House Package, Plant 2 (fictional client and vendors)

  01_Technical_Specification.pdf   RFQ technical spec + scope + commercial conditions
  02_BOQ.xlsx                      Bill of quantities with engineer's estimate
  03_Quotation_Apex_Fluid.pdf      Vendor A (PDF), fully compliant, one arithmetic error
  04_Quotation_Bharat_Pumps.xlsx   Vendor B (Excel), cheapest headline, many deviations
  05_Quotation_Coastal_Eng.docx    Vendor C (Word), unit mismatch, extra item, low GST

All companies, people and numbers are invented for demonstration.
Run:  python3 samples/generate_samples.py
"""
import os
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
from openpyxl import Workbook
from openpyxl.styles import Font, Alignment, PatternFill
from docx import Document
from docx.shared import Pt

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "project-etp-pumphouse")
os.makedirs(OUT, exist_ok=True)

ss = getSampleStyleSheet()
H1, H2, BODY = ss["Title"], ss["Heading2"], ss["BodyText"]


def inr(n):
    """Indian digit grouping: 1234567 -> 12,34,567"""
    neg = n < 0
    n = abs(n)
    whole = int(round(n))
    frac = round(n - whole, 2)
    s = str(whole)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ",".join(parts) + "," + tail
    if frac:
        s += f"{frac:.2f}"[1:]
    return ("-" if neg else "") + s


def table(data, widths, header=True):
    t = Table(data, colWidths=widths, repeatRows=1)
    style = [
        ("GRID", (0, 0), (-1, -1), 0.4, colors.grey),
        ("FONTSIZE", (0, 0), (-1, -1), 8.5),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]
    if header:
        style += [("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#dde6ee")),
                  ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold")]
    t.setStyle(TableStyle(style))
    return t


# ---------------------------------------------------------------- BOQ master
BOQ = [
    # no, description, unit, qty, estimate rate
    ("1", "Horizontal centrifugal pump, back pull-out, 150 m3/h @ 32 m head, SS316 impeller, with 22 kW IE3 motor", "Nos", 4, 285000),
    ("2", "Submersible sludge pump 40 m3/h @ 15 m head, 7.5 kW", "Nos", 2, 165000),
    ("3", "Chemical dosing pump, diaphragm type, 0-100 LPH, PVDF head", "Nos", 6, 48000),
    ("4", "Motor Control Centre (MCC) 415 V, 12 feeders, IP54, with VFD for 4 main pumps", "Set", 1, 1850000),
    ("5", "Ductile iron pipe DN200 K9 class with fittings", "m", 120, 4200),
    ("6", "Butterfly valve DN200 PN16, CI body, SS316 disc", "Nos", 12, 22500),
    ("7", "Non-return valve DN200 dual plate PN16", "Nos", 4, 28000),
    ("8", "Electromagnetic flow meter DN200, accuracy 0.5%", "Nos", 2, 135000),
    ("9", "Ultrasonic level transmitter 0-6 m range", "Nos", 3, 62000),
    ("10", "Installation, testing and commissioning", "Lot", 1, 650000),
]

PROJECT = "ETP Pump House Package - Plant 2, Chakan"
CLIENT = "Sahyadri Auto Components Ltd (fictional)"
RFQ = "RFQ/ETP/2026/118"

# ------------------------------------------------------------- 1. Spec (PDF)
def make_spec():
    doc = SimpleDocTemplate(os.path.join(OUT, "01_Technical_Specification.pdf"), pagesize=A4,
                            leftMargin=16 * mm, rightMargin=16 * mm, topMargin=14 * mm, bottomMargin=14 * mm)
    s = []
    s.append(Paragraph("Technical Specification and Scope of Work", H1))
    s.append(Paragraph(f"Project: {PROJECT}<br/>Client: {CLIENT}<br/>Enquiry ref: {RFQ}<br/>Document no: SPEC-ETP-PH-001 Rev 2, dated 05-Oct-2026", BODY))
    s.append(Spacer(1, 6))
    s.append(Paragraph("1. Scope", H2))
    s.append(Paragraph("Design, supply, installation, testing and commissioning of the pump house package for the 1,200 m3/day effluent treatment plant. "
                       "Main transfer pumps operate 3 working + 1 standby. The vendor shall quote every item in the BOQ; "
                       "partial offers will be loaded with the highest rate quoted by other bidders for evaluation.", BODY))
    s.append(Paragraph("2. Scope of Supply", H2))
    scope = [["Item", "Description", "Qty", "Unit"]]
    scope_qty = {"9": 4}  # deliberate conflict with BOQ (3)
    for no, d, u, q, _ in BOQ:
        scope.append([no, Paragraph(d, BODY), str(scope_qty.get(no, q)), u])
    s.append(table(scope, [12 * mm, 120 * mm, 18 * mm, 18 * mm]))
    s.append(Paragraph("Note: one ultrasonic level transmitter is required per sump (4 sumps).", BODY))
    s.append(Paragraph("3. Technical Data Sheet (main transfer pumps and electricals)", H2))
    tds = [["Parameter", "Requirement"],
           ["Rated flow", ">= 150 m3/h"],
           ["Rated head", ">= 32 m"],
           ["Pump efficiency at duty point", ">= 78 %"],
           ["Pump speed", "<= 1500 rpm"],
           ["NPSH required", "<= 4.5 m"],
           ["Impeller material", "SS316"],
           ["Casing material", "CI FG260 or better"],
           ["Mechanical seal", "Cartridge type"],
           ["Motor efficiency class", "IE3 or better"],
           ["Motor protection", "IP55 or better"],
           ["Insulation class", "Class F"],
           ["MCC enclosure", "IP54 or better"],
           ["Flow meter accuracy", "<= 0.5 %"],
           ["Valve pressure rating", "PN16"]]
    s.append(table(tds, [80 * mm, 88 * mm]))
    s.append(Paragraph("4. Commercial Conditions", H2))
    for line in [
        "Payment terms: 10% advance against bank guarantee, 80% against delivery, 10% after commissioning. Advance above 10% is not acceptable.",
        "Delivery: within 12 weeks from date of purchase order.",
        "Warranty: minimum 18 months from date of commissioning.",
        "Offer validity: minimum 90 days from date of quotation.",
        "Price basis: firm prices, FOR site Chakan, freight and packing inclusive.",
        "GST: 18% applicable on all supply items; quote GST separately.",
        "Liquidated damages: 0.5% per week of delay, maximum 5% of order value.",
    ]:
        s.append(Paragraph("&bull; " + line, BODY))
    doc.build(s)


# -------------------------------------------------------------- 2. BOQ (XLSX)
def make_boq():
    wb = Workbook()
    ws = wb.active
    ws.title = "BOQ"
    ws["A1"] = "BILL OF QUANTITIES"
    ws["A1"].font = Font(bold=True, size=14)
    ws["A2"] = f"Project: {PROJECT}"
    ws["A3"] = f"Enquiry ref: {RFQ}   |   Engineer's estimate (INR, excluding GST)"
    hdr = ["Item No", "Description", "Unit", "Quantity", "Estimated Rate", "Estimated Amount"]
    ws.append([])
    ws.append(hdr)
    for c in ws[5]:
        c.font = Font(bold=True)
        c.fill = PatternFill("solid", fgColor="DDE6EE")
    for no, d, u, q, r in BOQ:
        ws.append([no, d, u, q, r, q * r])
    last = ws.max_row
    ws.append(["", "Total (excluding GST)", "", "", "", sum(q * r for _, _, _, q, r in BOQ)])
    ws.cell(ws.max_row, 2).font = Font(bold=True)
    for col, w in zip("ABCDEF", [8, 80, 8, 10, 16, 18]):
        ws.column_dimensions[col].width = w
    for row in ws.iter_rows(min_row=6, max_row=ws.max_row):
        row[1].alignment = Alignment(wrap_text=True)
    wb.save(os.path.join(OUT, "02_BOQ.xlsx"))


# ------------------------------------------------ 3. Vendor A quotation (PDF)
def make_vendor_a():
    rates = {"1": 272000, "2": 158000, "3": 46500, "4": 1940000, "5": 3950, "6": 21800,
             "7": 26500, "8": 128000, "9": 58500, "10": 620000}
    doc = SimpleDocTemplate(os.path.join(OUT, "03_Quotation_Apex_Fluid.pdf"), pagesize=A4,
                            leftMargin=14 * mm, rightMargin=14 * mm, topMargin=12 * mm, bottomMargin=12 * mm)
    s = []
    s.append(Paragraph("Apex Fluid Systems Pvt Ltd", H1))
    s.append(Paragraph("Plot 44, MIDC Bhosari, Pune 411026 | GSTIN 27AAACA0000A1Z5 (sample)", BODY))
    s.append(Paragraph("COMMERCIAL QUOTATION", H2))
    s.append(Paragraph(f"Quotation No: AFS/Q/2611/0417<br/>Date: 20-Nov-2026<br/>To: {CLIENT}<br/>Ref: Your enquiry {RFQ}<br/>"
                       f"Subject: Offer for {PROJECT}", BODY))
    s.append(Spacer(1, 6))
    data = [["Sr", "Description", "Qty", "Unit", "Unit Rate (INR)", "Amount (INR)"]]
    subtotal = 0
    for no, d, u, q, _ in BOQ:
        amt = q * rates[no]
        written = amt + (10000 if no == "6" else 0)  # deliberate arithmetic error
        subtotal += written
        data.append([no, Paragraph(d, BODY), str(q), u, inr(rates[no]), inr(written)])
    pf = round(subtotal * 0.01)
    gst = round((subtotal + pf) * 0.18)
    data += [["", "Sub Total", "", "", "", inr(subtotal)],
             ["", "Packing & Forwarding @ 1%", "", "", "", inr(pf)],
             ["", "Freight", "", "", "", "Included"],
             ["", "GST @ 18%", "", "", "", inr(gst)],
             ["", "Grand Total", "", "", "", inr(subtotal + pf + gst)]]
    s.append(table(data, [10 * mm, 92 * mm, 12 * mm, 12 * mm, 26 * mm, 28 * mm]))
    s.append(Paragraph("Technical Particulars (main transfer pumps)", H2))
    tech = [["Parameter", "Offered"],
            ["Rated flow", "150 m3/h"], ["Rated head", "33 m"], ["Pump efficiency at duty point", "79 %"],
            ["Pump speed", "1475 rpm"], ["NPSH required", "4.2 m"], ["Impeller material", "SS316"],
            ["Casing material", "CI FG260"], ["Mechanical seal", "Cartridge type"],
            ["Motor efficiency class", "IE3"], ["Motor protection", "IP55"], ["Insulation class", "Class F"],
            ["MCC enclosure", "IP54"], ["Flow meter accuracy", "0.5 %"], ["Valve pressure rating", "PN16"]]
    s.append(table(tech, [80 * mm, 80 * mm]))
    s.append(Paragraph("Terms and Conditions", H2))
    for line in ["Payment terms: 10% advance against ABG, 80% against delivery, 10% after commissioning.",
                 "Delivery: 10-12 weeks from date of PO.",
                 "Warranty: 18 months from date of commissioning.",
                 "Validity: 90 days from date of quotation.",
                 "Freight: included up to site. Packing & forwarding: 1% extra.",
                 "GST: 18% extra as applicable."]:
        s.append(Paragraph("&bull; " + line, BODY))
    s.append(Paragraph("For Apex Fluid Systems Pvt Ltd - Authorised Signatory", BODY))
    doc.build(s)


# ---------------------------------------------- 4. Vendor B quotation (XLSX)
def make_vendor_b():
    rates = {"1": 248000, "2": 149000, "3": 52000, "4": 1720000, "5": 3800, "6": 19900,
             "7": 24000, "9": 61000, "10": 510000}
    qty_override = {"5": 100}  # quantity short vs BOQ 120 m
    wb = Workbook()
    ws = wb.active
    ws.title = "Price Schedule"
    rows = [["Bharat Pumps & Controls"],
            ["Survey No 12, Kurkumbh Industrial Area, Daund"],
            ["Quotation Ref:", "BPC/2026/ETP/882"],
            ["Quotation Date:", "28-Oct-2026"],
            ["Customer:", CLIENT],
            ["Enquiry:", RFQ],
            [],
            ["S.No", "Item Description", "Qty", "UOM", "Rate", "Total Amount"]]
    for r in rows:
        ws.append(r)
    ws["A1"].font = Font(bold=True, size=14)
    for c in ws[8]:
        c.font = Font(bold=True)
    sub = 0
    for no, d, u, q, _ in BOQ:
        if no not in rates:
            continue
        qq = qty_override.get(no, q)
        desc = d
        if no == "1":
            desc = "Horizontal centrifugal pump 150 m3/h @ 32 m, SS304 impeller, 22 kW IE2 motor"
        ws.append([no, desc, qq, u, rates[no], qq * rates[no]])
        sub += qq * rates[no]
    ws.append([])
    ws.append(["", "Sub Total", "", "", "", sub])
    ws.append(["", "P&F @ 2%", "", "", "", round(sub * 0.02)])
    ws.append(["", "Freight (extra, lump sum)", "", "", "", 120000])
    ws.append(["", "GST @ 18%", "", "", "", round((sub + sub * 0.02 + 120000) * 0.18)])
    ws.append(["", "Note: Electromagnetic flow meters not in our scope - to be supplied by client."])
    ws.column_dimensions["B"].width = 80

    t = wb.create_sheet("Technical")
    for r in [["Parameter", "Offered Value"],
              ["Rated flow", "150 m3/h"], ["Rated head", "32 m"], ["Pump efficiency at duty point", "76 %"],
              ["Pump speed", "2900 rpm"], ["NPSH required", "5.1 m"], ["Impeller material", "SS304"],
              ["Casing material", "CI FG260"], ["Mechanical seal", "Gland packing"],
              ["Motor efficiency class", "IE2"], ["Motor protection", "IP55"], ["Insulation class", "Class F"],
              ["MCC enclosure", "IP54"], ["Valve pressure rating", "PN16"]]:
        t.append(r)
    t.column_dimensions["A"].width = 34
    t.column_dimensions["B"].width = 24

    c = wb.create_sheet("Terms")
    for r in [["Commercial Terms"],
              ["Payment terms: 30% advance with PO, balance 70% against proforma invoice before dispatch"],
              ["Delivery: 16 weeks from receipt of advance"],
              ["Warranty: 12 months from date of commissioning"],
              ["Validity: 30 days"],
              ["Freight: extra at actuals, estimated INR 1,20,000"],
              ["GST: 18% extra"]]:
        c.append(r)
    c.column_dimensions["A"].width = 100
    wb.save(os.path.join(OUT, "04_Quotation_Bharat_Pumps.xlsx"))


# ---------------------------------------------- 5. Vendor C quotation (DOCX)
def make_vendor_c():
    rates = {"1": 279000, "2": 161000, "3": 44000, "4": 1810000, "6": 23900,
             "7": 27500, "8": 124000, "9": 56000, "10": 690000}
    d = Document()
    st = d.styles["Normal"]
    st.font.name = "Calibri"
    st.font.size = Pt(10)
    d.add_heading("Coastal Engineering Works", 0)
    d.add_paragraph("Unit 7, Ambernath Industrial Estate, Thane 421506")
    d.add_heading("Techno-Commercial Offer", 1)
    d.add_paragraph("Offer No.: CEW/OF/26/1193")
    d.add_paragraph("Date: 25-Nov-2026")
    d.add_paragraph(f"Kind Attn: Purchase Head, {CLIENT}")
    d.add_paragraph(f"Ref: {RFQ} - {PROJECT}")
    d.add_heading("Price Schedule", 2)
    tbl = d.add_table(rows=1, cols=6)
    tbl.style = "Table Grid"
    for i, h in enumerate(["Item", "Description", "Unit", "Qty", "Rate (Rs.)", "Amount (Rs.)"]):
        tbl.rows[0].cells[i].text = h
    sub = 0
    for no, desc, u, q, _ in BOQ:
        if no == "5":
            # priced per 6 m length instead of per metre
            vals = [no, "DI pipe DN200 K9 with fittings (6 m lengths)", "Length (6 m)", "20", "24,600", "4,92,000"]
            sub += 492000
        else:
            amt = q * rates[no]
            sub += amt
            vals = [no, desc, u, str(q), inr(rates[no]), inr(amt)]
        cells = tbl.add_row().cells
        for i, v in enumerate(vals):
            cells[i].text = v
    cells = tbl.add_row().cells
    for i, v in enumerate(["11", "Recommended spares for 2 years operation (optional)", "Lot", "1", "1,45,000", "1,45,000"]):
        cells[i].text = v
    for label, val in [("Total (excluding optional spares)", inr(sub)),
                       ("GST @ 12%", inr(round(sub * 0.12))),
                       ("Total including GST", inr(round(sub * 1.12)))]:
        cells = tbl.add_row().cells
        cells[1].text = label
        cells[5].text = val
    d.add_heading("Technical Compliance", 2)
    t2 = d.add_table(rows=1, cols=2)
    t2.style = "Table Grid"
    t2.rows[0].cells[0].text = "Parameter"
    t2.rows[0].cells[1].text = "Offered"
    for p, v in [("Rated flow", "155 m3/h"), ("Rated head", "32 m"), ("Pump efficiency at duty point", "80 %"),
                 ("Pump speed", "1470 rpm"), ("NPSH required", "4.0 m"), ("Impeller material", "SS316"),
                 ("Casing material", "SG iron"), ("Mechanical seal", "Cartridge type"),
                 ("Motor efficiency class", "IE3"), ("Motor protection", "IP55"), ("Insulation class", "Class F"),
                 ("MCC enclosure", "IP42"), ("Flow meter accuracy", "0.5 %"), ("Valve pressure rating", "PN16")]:
        c = t2.add_row().cells
        c[0].text, c[1].text = p, v
    d.add_heading("Commercial Terms", 2)
    for line in ["Payment terms: 20% advance, 70% on delivery, 10% after commissioning",
                 "Delivery: 12 weeks from PO",
                 "Warranty: 24 months from commissioning",
                 "Validity: 60 days",
                 "Freight: inclusive, FOR site",
                 "Packing & forwarding: inclusive",
                 "GST: 12%"]:
        d.add_paragraph(line, style="List Bullet")
    d.save(os.path.join(OUT, "05_Quotation_Coastal_Eng.docx"))


if __name__ == "__main__":
    make_spec()
    make_boq()
    make_vendor_a()
    make_vendor_b()
    make_vendor_c()
    print("written to", OUT)
    for f in sorted(os.listdir(OUT)):
        print(" ", f)
