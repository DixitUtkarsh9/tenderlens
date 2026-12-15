# Edge-case test set: Compressed Air System, Plant 3

Seven invented documents in five formats. Each file targets inputs that break simple parsers. Drop all seven into TenderLens together (Add documents, or drag them onto the page), then check the results below.

Regenerate with `python3 samples/generate_edge_cases.py`. The same checks run automatically in `npm test`.

## Files and what each one tests

| File | Format | Edge cases inside |
|---|---|---|
| 01_BOQ_Compressed_Air.xlsx | Excel | Header split over two rows ("Engineer's Estimate" merged above "Rate / Amount"); section headings A, B, C; "Sub-total A/B/C" rows; an alternate item 11 marked optional |
| 02_Spec_Compressed_Air.docx | Word | No scope table; data sheet uses "Min.", "Max.", "Not exceeding", "or lower", "IP55 minimum", and "±1.5 % or better" (smaller is better); commercial conditions written as sentences with no "Payment:" style labels |
| 03_Quote_Kaveri_Compressors.csv | CSV | Own serial numbers in a different order from the BOQ; headers "Sl No. / Particulars / Qnty / UOM / Unit Price / Value"; abbreviations (Refrig., Al pipe, NRV, 63NB, flowmeter, Erection); units Each and RMT; "Rs." prefixes; one rate written as "5.2 lakh"; a dd/mm/yyyy date; 2% discount row; freight "extra at actuals" with no amount; terms packed in one cell with semicolons; technical table further down the same sheet |
| 04_Quote_Nilgiri_Air.txt | Plain text | Pipe-separated tables; terms as prose ("valid for 3 months", "warranty of 2 years", "60 days"); 25% advance; item 9 left out and excluded in a note; an optional VSD alternate; "Complied" answers; no flow-meter accuracy value |
| 05_Quote_Orion_Pneumatics.pdf | PDF, 2 pages | Price table runs onto page 2 with no repeated header; long wrapped descriptions; filters priced as 1 "Set" against BOQ 4 Nos; pipe quantity 300 m against 250 m; sub-total overstated by Rs 50,000; IGST; offer dated 01-Nov with 15 days validity; five technical deviations |
| 06_Cover_Letter_Orion.docx | Word | Covering letter with no prices; must not become a vendor in the comparison |
| 07_Quote_Zenith_Prose.pdf | PDF | Prices only in paragraphs, no table; the rules cannot read it and should ask for AI extraction |

## Expected results (analysis date 16-Dec-2026, default settings)

Check the build stamp at the bottom of the page first. These figures apply to build "2026-12-15 22:15 UTC" (03:45 IST on 16 Dec) or later. A tab opened earlier keeps the older code until you reload it (Cmd+Shift+R).

| Scenario | Bids | Discrepancies |
|---|---|---|
| Fresh page, upload the 7 files, no AI | 3 | 31 (9 high) |
| Then "Re-extract with AI" on 07_Quote_Zenith_Prose.pdf | 4 | about 30 (about 10 high); Zenith joins at about Rs 98 L but is technically not acceptable because it sent no data sheet |

AI output can vary slightly between runs, so the second row is approximate. Adding a fourth bid also moves the median rates, so some rate-outlier findings drop out.

**Documents tab**
- BOQ: 11 lines read, estimate rates present, item 11 marked optional.
- Spec: 12 technical parameters; advance 10%, delivery 14 weeks, warranty 24 months, validity 120 days, freight and P&F inclusive, GST 18%.
- Kaveri: 10 lines, dated 2026-12-02, sequencer rate 5,20,000.
- Nilgiri: 10 lines (1 optional), validity 90 days, warranty 24 months, advance 25%.
- Orion PDF: 10 lines across both pages.
- Cover letter: type "other", 0 lines.
- Zenith: 0 lines, warning "No priced line items found". With AI connected, "Re-extract with AI" should recover 10 lines.

**Commercial tab**
- Estimate Rs 1,02,11,000 over 10 base lines (the alternate stays out).
- Kaveri rates sit on the right BOQ lines even though its serial numbers differ (compressor on line 1 at 31,50,000; Al pipe on line 5 at 2,050/m).
- Kaveri: discount 1,98,590 deducted; freight loaded at 1.5% (1,48,943) because no amount was given.
- Nilgiri: item 9 "not quoted", loaded at 2 x 1,35,000.
- Orion: arithmetic correction -50,000; filters evaluated on the quoted 2,36,000; excess pipe evaluated at BOQ 250 m.
- Ranking: Orion L1 (93.58 L), Kaveri L2 (98.80 L), Nilgiri L3 (1.03 Cr).

**Technical tab**
- Orion: Not acceptable (specific power, dew point, IP54, GI pipe, flow-meter accuracy ±2%). ASME receiver code shows as Review.
- Kaveri: Conditional, one deviation (noise 75 dB(A) against max 72). Its ±1% accuracy is Compliant.
- Nilgiri: Conditional, flow-meter accuracy "Not stated" because it excluded item 9. IE4 shows as Exceeds.

**Discrepancies tab:** 31 in total (9 high). Look for the Orion expired offer, the Orion sub-total error, the "Set" unit finding, the Nilgiri missing scope, the BOQ alternate note and the Kaveri discount.

**Overview:** recommends Kaveri Compressors at Rs 98.80 L. Orion is L1 but not technically acceptable.

## Ideas for your own edge cases

- Change a unit in the Kaveri CSV to "Mtr" or "Pcs" and check the matching still holds.
- Delete the header row of a quotation and see the warning appear.
- Upload only quotations (no BOQ): the first quotation becomes the baseline.
- Upload a scanned image PDF: the rules return nothing, which shows the OCR limit noted in the README.
