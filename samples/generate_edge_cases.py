"""
Edge-case test project for TenderLens: Compressed Air System, Plant 3 (all names and numbers invented).

  01_BOQ_Compressed_Air.xlsx          two-row merged header, section headings, section sub-totals, alternate item
  02_Spec_Compressed_Air.docx         Word spec; requirements as "Min.", "Not exceeding", "or lower", "or better" on accuracy;
                                      commercial conditions written as prose with no "Label:" prefixes
  03_Quote_Kaveri_Compressors.csv     CSV; own serial numbers in a different order; abbreviations (Al, NRV, Refrig.);
                                      units Each / RMT; "Rs." prefixes; a rate written as "5.2 lakh"; discount row;
                                      freight extra with no amount; tech table further down the same sheet
  04_Quote_Nilgiri_Air.txt            plain text with pipe tables; terms in prose (months, years, days); item 9 missing;
                                      alternate VSD item; "Complied" answers
  05_Quote_Orion_Pneumatics.pdf       PDF table that runs onto page 2 without a repeated header; filters priced as
                                      "Set of 4" (unit cannot convert); pipe quantity in excess; sub-total overstated;
                                      offer expired; IGST; several technical deviations
  06_Cover_Letter_Orion.docx          letter with no tables (should not count as a priced quotation)
  07_Quote_Zenith_Prose.pdf           quotation written only as paragraphs (rules find no lines; AI extraction needed)

Run:  python3 samples/generate_edge_cases.py
"""
import csv
import os
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak
from openpyxl import Workbook
from openpyxl.styles import Font, Alignment, PatternFill
from docx import Document

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "edge-cases-compressed-air")
os.makedirs(OUT, exist_ok=True)
ss = getSampleStyleSheet()
H1, H2, BODY = ss["Title"], ss["Heading2"], ss["BodyText"]

PROJECT = "Compressed Air System - Plant 3, Hosur"
CLIENT = "Deccan Forge & Castings Ltd (fictional)"
RFQ = "RFQ/CA/2026/207"


def inr(n):
    s = str(int(round(n)))
    if len(s) <= 3:
        return s
    head, tail = s[:-3], s[-3:]
    parts = []
    while len(head) > 2:
        parts.insert(0, head[-2:])
        head = head[:-2]
    if head:
        parts.insert(0, head)
    return ",".join(parts) + "," + tail


# section, no, description, unit, qty, estimate rate
BOQ = [
    ("A. MECHANICAL", None),
    ("1", "Oil-free screw air compressor 500 cfm @ 7.5 bar, 75 kW, IE3 motor", "Nos", 2, 3200000),
    ("2", "Refrigerated air dryer 600 cfm, pressure dew point +3 deg C", "Nos", 2, 450000),
    ("3", "Air receiver 5 m3, 10 bar design, IBR approved", "Nos", 1, 380000),
    ("4", "Coalescing filter 0.01 micron, 600 cfm", "Nos", 4, 65000),
    ("Sub-total A", "sub"),
    ("B. PIPING", None),
    ("5", "Aluminium compressed air pipe 63 mm with fittings", "m", 250, 2100),
    ("6", "Ball valve 63 mm", "Nos", 20, 6500),
    ("7", "Non-return valve 80 mm", "Nos", 2, 18000),
    ("Sub-total B", "sub"),
    ("C. ELECTRICAL AND INSTRUMENTATION", None),
    ("8", "Compressor master controller (sequencer) for 4 compressors", "Set", 1, 550000),
    ("9", "Thermal mass flow meter 80 mm, accuracy 1.5% of reading", "Nos", 2, 140000),
    ("10", "Installation, testing and commissioning", "Lot", 1, 750000),
    ("Sub-total C", "sub"),
]
ALT = ("11", "ALTERNATE (optional): variable speed drive compressor 500 cfm in lieu of item 1", "Nos", 2, 4100000)


def make_boq():
    wb = Workbook()
    ws = wb.active
    ws.title = "BOQ"
    ws.append(["BILL OF QUANTITIES"])
    ws["A1"].font = Font(bold=True, size=14)
    ws.append([f"Project: {PROJECT}"])
    ws.append([f"Enquiry ref: {RFQ}"])
    ws.append([])
    ws.append(["Item", "Description", "Unit", "Qty", "Engineer's Estimate (Rs.)", ""])
    ws.append(["", "", "", "", "Rate", "Amount"])
    ws.merge_cells("E5:F5")
    for r in (5, 6):
        for c in ws[r]:
            c.font = Font(bold=True)
            c.fill = PatternFill("solid", fgColor="DDE6EE")
    section_sum = 0
    total = 0
    for row in BOQ:
        if row[1] is None:
            ws.append(["", row[0]])
            ws.cell(ws.max_row, 2).font = Font(bold=True)
        elif row[1] == "sub":
            ws.append(["", row[0], "", "", "", section_sum])
            section_sum = 0
        else:
            no, d, u, q, r = row
            ws.append([no, d, u, q, r, q * r])
            section_sum += q * r
            total += q * r
    ws.append(["", "Total (A+B+C), excluding GST", "", "", "", total])
    ws.append([])
    no, d, u, q, r = ALT
    ws.append([no, d, u, q, r, q * r])
    for col, w in zip("ABCDEF", [7, 78, 7, 7, 14, 16]):
        ws.column_dimensions[col].width = w
    wb.save(os.path.join(OUT, "01_BOQ_Compressed_Air.xlsx"))
    return total


def make_spec():
    d = Document()
    d.add_heading("Technical Specification: Compressed Air System", 0)
    d.add_paragraph(f"Project: {PROJECT}")
    d.add_paragraph(f"Client: {CLIENT}")
    d.add_paragraph(f"Enquiry ref: {RFQ}    Document no: SPEC-CA-007 Rev 0, dated 10-Oct-2026")
    d.add_heading("1. Scope of work", 1)
    d.add_paragraph("Supply, installation, testing and commissioning of an oil-free compressed air plant with two 500 cfm "
                    "compressors (1 working + 1 standby), dryers, receiver, filtration, aluminium ring main and a master "
                    "controller. Bidders shall quote all BOQ items. Alternate offers may be quoted separately and will be "
                    "evaluated only if the base offer is complete.")
    d.add_heading("2. Technical data sheet", 1)
    t = d.add_table(rows=1, cols=2)
    t.style = "Table Grid"
    t.rows[0].cells[0].text = "Parameter"
    t.rows[0].cells[1].text = "Requirement"
    for p, v in [
        ("Free air delivery", "Min. 500 cfm at 7.5 bar"),
        ("Working pressure", "7.5 bar(g)"),
        ("Specific power", "Not exceeding 18 kW/100 cfm"),
        ("Oil content at outlet", "Class 0 as per ISO 8573-1"),
        ("Noise level", "Max. 72 dB(A) at 1 m"),
        ("Pressure dew point", "+3 deg C or lower"),
        ("Motor efficiency class", "IE3 or better"),
        ("Motor enclosure", "IP55 minimum"),
        ("Receiver design code", "IS 2825, IBR approved"),
        ("Pipe material", "Aluminium alloy, powder coated"),
        ("Controller", "Sequencer for minimum 4 compressors"),
        ("Flow meter accuracy", "±1.5 % of reading or better"),
    ]:
        c = t.add_row().cells
        c[0].text, c[1].text = p, v
    d.add_heading("3. Commercial conditions", 1)
    d.add_paragraph("The bidder shall quote firm prices on FOR site basis, inclusive of freight, packing and forwarding. "
                    "An advance of maximum 10% will be released against an advance bank guarantee; the balance will be paid "
                    "against delivery and commissioning. Delivery shall be completed within 14 weeks from the purchase order. "
                    "The equipment shall be guaranteed for a period of 24 months from commissioning. "
                    "Offers shall remain valid for 120 days from the due date. GST at 18% shall be quoted extra.")
    d.save(os.path.join(OUT, "02_Spec_Compressed_Air.docx"))


def make_kaveri():
    # own numbering in a different order from the BOQ, abbreviations, odd units
    lines = [
        ("1", "Refrig. dryer 600 CFM, PDP +3 C", "Each", 2, "4,40,000"),
        ("2", "Screw compressor oil free 500 CFM 7.5 bar 75kW", "Nos", 2, "Rs. 31,50,000"),
        ("3", "Air receiver 5 m3 IBR", "Nos", 1, "3,60,000"),
        ("4", "Coalescing filter 0.01 micron", "Each", 4, "62,000"),
        ("5", "Al pipe 63 mm incl. fittings", "RMT", 250, "2,050"),
        ("6", "Ball valve 63NB", "Nos", 20, "6,200"),
        ("7", "NRV 80 NB", "Nos", 2, "17,500"),
        ("8", "Master controller / sequencer", "Set", 1, "5.2 lakh"),
        ("9", "Thermal mass flowmeter 80 mm", "Nos", 2, "1,35,000"),
        ("10", "Erection, testing & commissioning", "Lot", 1, "6,80,000"),
    ]
    def num(s):
        s = s.replace("Rs.", "").strip()
        if "lakh" in s:
            return float(s.split()[0]) * 100000
        return float(s.replace(",", ""))
    rows = [["Kaveri Compressors Pvt. Ltd."], ["No. 18, SIPCOT Phase II, Hosur 635109"],
            ["Quote No:", "KCPL/Q/2026/311"], ["Quote Date:", "02/12/2026"], [f"To: {CLIENT}"], [f"Ref: {RFQ}"], [],
            ["Sl No.", "Particulars", "Qnty", "UOM", "Unit Price (Rs.)", "Value (Rs.)"]]
    total = 0
    for sl, d, u, q, rate in lines:
        v = q * num(rate)
        total += v
        rows.append([sl, d, q, u, rate, "Rs. " + inr(v)])
    disc = round(total * 0.02)
    rows += [["", "Total", "", "", "", inr(total)],
             ["", "Less: special discount @ 2%", "", "", "", "-" + inr(disc)],
             ["", "Net total", "", "", "", inr(total - disc)],
             ["", "GST @ 18% extra", "", "", "", ""],
             [],
             ["Terms: Payment 10% advance, balance against delivery; Delivery 12 weeks from PO; Warranty 18 months from commissioning; Validity 60 days; Freight extra at actuals; Packing included"],
             [],
             ["Parameter", "Offered"],
             ["Free air delivery", "500 cfm at 7.5 bar"],
             ["Working pressure", "7.5 bar"],
             ["Specific power", "17.8 kW/100 cfm"],
             ["Oil content at outlet", "Class 0"],
             ["Noise level", "75 dB(A)"],
             ["Pressure dew point", "+3 deg C"],
             ["Motor efficiency class", "IE3"],
             ["Motor enclosure", "IP55"],
             ["Receiver design code", "IS 2825, IBR"],
             ["Pipe material", "Aluminium"],
             ["Controller", "Sequencer, 6 compressors"],
             ["Flow meter accuracy", "±1 % of reading"]]
    with open(os.path.join(OUT, "03_Quote_Kaveri_Compressors.csv"), "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows(rows)


def make_nilgiri():
    items = [
        ("1", "Oil free screw compressor 500 cfm, 7.5 bar, 75 kW, IE4 motor", 2, "No", 3090000),
        ("2", "Refrigerated dryer 600 cfm", 2, "No", 470000),
        ("3", "Air receiver 5 m3", 1, "No", 395000),
        ("4", "Coalescing filter 0.01 micron", 4, "No", 70000),
        ("5", "Aluminium pipe 63 mm", 250, "m", 2250),
        ("6", "Ball valve 63 mm", 20, "No", 7000),
        ("7", "NRV 80 mm", 2, "No", 19000),
        ("8", "Sequencer controller", 1, "Set", 580000),
        ("10", "Installation and commissioning", 1, "Lot", 720000),
    ]
    total = sum(q * r for _, _, q, _, r in items)
    L = ["NILGIRI AIR SYSTEMS LLP",
         "14 Race Course Road, Coimbatore 641018",
         "",
         "Offer Ref: NAS/2026/0091      Date: 28 Nov 2026",
         f"To: {CLIENT}",
         f"Sub: Our offer against your enquiry {RFQ}",
         "",
         "Dear Sir, we are pleased to submit our offer as below.",
         "",
         "Item | Description | Qty | Unit | Rate | Amount"]
    for no, d, q, u, r in items:
        L.append(f"{no} | {d} | {q} | {u} | {inr(r)} | {inr(q * r)}")
    L.append(f" | Total | | | | {inr(total)}")
    L.append("11 | ALTERNATE: VSD compressor 500 cfm in lieu of item 1 (optional) | 2 | No | 39,50,000 | 79,00,000")
    L += ["",
          "Note: Thermal mass flow meters are not in our scope.",
          "",
          "Our prices are valid for 3 months. The compressors carry a warranty of 2 years from commissioning. "
          "Delivery: 60 days from receipt of PO with advance. Payment: 25% advance along with PO, 75% against "
          "pro-forma invoice before dispatch. Freight and insurance extra at actuals. P&F included. GST 18% extra.",
          "",
          "Parameter | Offered",
          "Free air delivery | 505 cfm at 7.5 bar",
          "Working pressure | 7.5 bar",
          "Specific power | 16.9 kW/100 cfm",
          "Oil content at outlet | Class 0",
          "Noise level | 70 dB(A)",
          "Pressure dew point | +3 deg C",
          "Motor efficiency class | IE4",
          "Motor enclosure | IP55",
          "Receiver design code | IS 2825, IBR approved",
          "Pipe material | Aluminium alloy, powder coated",
          "Controller | Complied",
          "",
          "For Nilgiri Air Systems LLP, Authorised Signatory"]
    with open(os.path.join(OUT, "04_Quote_Nilgiri_Air.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(L) + "\n")


def make_orion():
    doc = SimpleDocTemplate(os.path.join(OUT, "05_Quote_Orion_Pneumatics.pdf"), pagesize=A4,
                            leftMargin=14 * mm, rightMargin=14 * mm, topMargin=12 * mm, bottomMargin=12 * mm)
    s = [Paragraph("Orion Pneumatics Pvt Ltd", H1),
         Paragraph("Plot 7, Bommasandra Industrial Area, Bengaluru 560099", BODY),
         Paragraph("QUOTATION", H2),
         Paragraph(f"Quotation No: OPPL/26/Q-1488<br/>Date: 01-Nov-2026<br/>To: {CLIENT}<br/>Ref: {RFQ}", BODY),
         Paragraph("We thank you for your enquiry and are pleased to quote as follows. "
                   "Scope descriptions are given in detail to avoid ambiguity during execution. " * 3, BODY),
         Spacer(1, 6)]
    long = " Includes all accessories, foundation bolts, anti-vibration pads, first fill of consumables, "\
           "pre-dispatch inspection at our works and documentation in three sets."
    items = [
        ("1", "Oil free screw air compressor 500 cfm @ 7.5 bar, 75 kW premium efficiency (IE3) motor." + long, "2", "Nos", 2985000),
        ("2", "Refrigerated air dryer 600 cfm, dew point +5 deg C." + long, "2", "Nos", 420000),
        ("3", "Air receiver 5 m3, 10 bar, designed to ASME Sec VIII Div 1." + long, "1", "Nos", 340000),
        ("4", "Coalescing filter 0.01 micron, set of 4 filters with auto drains." + long, "1", "Set", 236000),
        ("5", "Compressed air pipe 63 mm, GI (galvanised iron) heavy class with fittings." + long, "300", "m", 1650),
        ("6", "Ball valve 63 mm." + long, "20", "Nos", 5900),
        ("7", "Non-return valve 80 mm." + long, "2", "Nos", 16800),
        ("8", "Master controller (sequencer) for 4 compressors." + long, "1", "Set", 510000),
        ("9", "Thermal mass flow meter 80 mm." + long, "2", "Nos", 129000),
        ("10", "Installation, testing and commissioning at site." + long, "1", "Lot", 640000),
    ]
    data = [["Sr", "Description", "Qty", "Unit", "Rate (INR)", "Amount (INR)"]]
    total = 0
    for no, d, q, u, r in items:
        amt = int(q) * r
        total += amt
        data.append([no, Paragraph(d, BODY), q, u, inr(r), inr(amt)])
    stated = total + 50000  # deliberate: sub-total overstated
    data += [["", "Sub Total", "", "", "", inr(stated)],
             ["", "IGST @ 18%", "", "", "", inr(round(stated * 0.18))],
             ["", "Grand Total", "", "", "", inr(round(stated * 1.18))]]
    t = Table(data, colWidths=[10 * mm, 96 * mm, 12 * mm, 12 * mm, 24 * mm, 28 * mm], repeatRows=0)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, colors.grey), ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                           ("VALIGN", (0, 0), (-1, -1), "TOP"),
                           ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#dde6ee"))]))
    s.append(t)
    s.append(Paragraph("Technical Particulars", H2))
    tech = [["Parameter", "Offered"],
            ["Free air delivery", "500 cfm at 7.5 bar"], ["Working pressure", "7.5 bar"],
            ["Specific power", "18.6 kW/100 cfm"], ["Oil content at outlet", "Class 0"],
            ["Noise level", "71 dB(A)"], ["Pressure dew point", "+5 deg C"],
            ["Motor efficiency class", "IE3"], ["Motor enclosure", "IP54"],
            ["Receiver design code", "ASME Sec VIII Div 1"], ["Pipe material", "GI heavy class"],
            ["Controller", "Complied"], ["Flow meter accuracy", "±2 % of reading"]]
    tt = Table(tech, colWidths=[70 * mm, 70 * mm])
    tt.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, colors.grey), ("FONTSIZE", (0, 0), (-1, -1), 8.5)]))
    s.append(tt)
    s.append(Paragraph("Terms and Conditions", H2))
    for line in ["Payment: 10% advance, 90% against delivery.",
                 "Delivery: 10 weeks from PO.",
                 "Warranty: 12 months from commissioning or 18 months from supply, whichever is earlier.",
                 "Validity: 15 days.",
                 "Freight: included up to site.",
                 "Packing & forwarding: included.",
                 "Taxes: IGST @ 18% extra."]:
        s.append(Paragraph("&bull; " + line, BODY))
    doc.build(s)


def make_cover_letter():
    d = Document()
    d.add_paragraph("Orion Pneumatics Pvt Ltd")
    d.add_paragraph("01-Nov-2026")
    d.add_paragraph(f"To: The Purchase Manager, {CLIENT}")
    d.add_paragraph(f"Sub: Submission of offer against {RFQ}")
    d.add_paragraph("Dear Sir,")
    d.add_paragraph("With reference to the above enquiry, please find enclosed our techno-commercial offer. "
                    "We have supplied similar compressed air systems to several forging units in Tamil Nadu and Karnataka. "
                    "Our service engineer is based in Hosur and can attend breakdowns within four hours.")
    d.add_paragraph("We look forward to your valued order.")
    d.add_paragraph("Yours faithfully, for Orion Pneumatics Pvt Ltd")
    d.save(os.path.join(OUT, "06_Cover_Letter_Orion.docx"))


def make_prose_quote():
    doc = SimpleDocTemplate(os.path.join(OUT, "07_Quote_Zenith_Prose.pdf"), pagesize=A4)
    s = [Paragraph("Zenith Air Tech", H1),
         Paragraph(f"Offer No. ZAT/OFF/2026/52 dated 30-Nov-2026<br/>To: {CLIENT}<br/>Ref: {RFQ}", BODY),
         Spacer(1, 8)]
    for p in [
        "Dear Sir, we are pleased to offer two numbers of 500 cfm oil-free screw compressors with IE3 motors at "
        "INR 30,40,000 each, and two refrigerated dryers of 600 cfm at INR 4,35,000 each.",
        "The 5 m3 IBR air receiver is offered at INR 3,70,000 and the four coalescing filters at INR 64,000 each.",
        "Aluminium piping of 250 metres will be supplied at INR 2,150 per metre, with twenty ball valves at INR 6,400 "
        "each and two non-return valves at INR 17,900 each.",
        "The master sequencer is priced at INR 5,60,000 and the two thermal mass flow meters at INR 1,38,000 each. "
        "Installation, testing and commissioning will be done for a lump sum of INR 7,10,000.",
        "Payment terms are 10% advance and the balance against delivery. Delivery will be within 13 weeks. "
        "Warranty is 24 months from commissioning. This offer is valid for 90 days. Prices are FOR site, "
        "inclusive of freight and packing. GST at 18% is extra.",
    ]:
        s.append(Paragraph(p, BODY))
        s.append(Spacer(1, 6))
    doc.build(s)


if __name__ == "__main__":
    est = make_boq()
    make_spec()
    make_kaveri()
    make_nilgiri()
    make_orion()
    make_cover_letter()
    make_prose_quote()
    print("written to", OUT, "| BOQ estimate", inr(est))
    for f in sorted(os.listdir(OUT)):
        print(" ", f)
