// Core data model shared by parsers, extractors, analysis, reports, UI and CLI.

export type DocKind = 'quotation' | 'specification' | 'boq' | 'other';

/** A table as a grid of trimmed cell strings. */
export interface Grid {
  name?: string;
  rows: string[][];
}

/** Output of the format-specific parsers (PDF, XLSX, CSV, DOCX, TXT). */
export interface RawDoc {
  id: string;
  fileName: string;
  ext: string;
  text: string;      // full text, one logical line per line
  tables: Grid[];    // every table the parser could reconstruct
  pages?: number;
  sizeBytes?: number;
}

export interface LineItem {
  ref: string;
  description: string;
  qty: number | null;
  unit: string;
  rate: number | null;
  amount: number | null;
  optional?: boolean;
}

export interface Summary {
  subtotal?: number;
  pfAmount?: number;
  pfPct?: number;
  freightAmount?: number;
  freightIncluded?: boolean;
  gstPct?: number;
  gstAmount?: number;
  grandTotal?: number;
  discountAmount?: number;
  discountPct?: number;
  netTotal?: number;
}

export interface Terms {
  paymentText?: string;
  advancePct?: number;
  deliveryText?: string;
  deliveryWeeks?: number;
  warrantyText?: string;
  warrantyMonths?: number;
  validityText?: string;
  validityDays?: number;
  freightText?: string;
  freightIncluded?: boolean;
  freightAmount?: number;
  pfText?: string;
  pfIncluded?: boolean;
  pfPct?: number;
  gstPct?: number;
  ldText?: string;
}

export interface TechParam {
  name: string;
  value: string;
}

export interface ExtractedDoc {
  id: string;
  fileName: string;
  kind: DocKind;
  party: string;          // vendor name (quotation) or issuing org / title
  ref?: string;
  date?: string;          // ISO yyyy-mm-dd
  currency: string;
  items: LineItem[];
  summary: Summary;
  terms: Terms;
  techParams: TechParam[];
  notes: string[];
  project?: string;
  client?: string;
  text: string;           // full extracted text (used for AI context and the viewer)
  method: 'rules' | 'rules+ai' | 'ai';
  confidence: number;     // 0..1, how sure the extractor is
  warnings: string[];
}

export interface Settings {
  currency: string;
  analysisDate: string;          // ISO date used for validity checks
  weights: { commercial: number; technical: number; terms: number };
  outlierPct: number;            // flag a rate this % above the median of other bids
  estimateVariancePct: number;   // flag a rate this % above the engineer's estimate
  costOfCapitalPct: number;      // annual, used to price advance payments
  maxDeviationsForConditional: number;
  defaultGstPct: number;
  missingItemLoading: 'max' | 'estimate';
  unstatedFreightPct: number;    // loading when freight is "extra" but no amount is given
}

/** Today's date in local time (not UTC), as YYYY-MM-DD. */
export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const DEFAULT_SETTINGS: Settings = {
  currency: 'INR',
  analysisDate: localToday(),
  weights: { commercial: 60, technical: 30, terms: 10 },
  outlierPct: 12,
  estimateVariancePct: 10,
  costOfCapitalPct: 10,
  maxDeviationsForConditional: 2,
  defaultGstPct: 18,
  missingItemLoading: 'max',
  unstatedFreightPct: 1.5,
};

export type Severity = 'High' | 'Medium' | 'Low';

export type DiscrepancyCategory =
  | 'Arithmetic' | 'Scope' | 'Quantity' | 'Unit' | 'Rate' | 'Technical'
  | 'Commercial' | 'Tax' | 'Validity' | 'Cross-document';

export interface Discrepancy {
  id: string;
  severity: Severity;
  category: DiscrepancyCategory;
  vendor: string;        // vendor name, or 'Spec/BOQ'
  item?: string;         // BOQ ref + short description
  finding: string;
  impact?: number;       // money effect, positive = cost to buyer
  action: string;
}

export type TechStatus = 'Compliant' | 'Exceeds' | 'Deviation' | 'Not stated' | 'Review';

export interface TechCell {
  offered: string;
  status: TechStatus;
  note?: string;
}

export interface TechRow {
  parameter: string;
  requirement: string;
  cells: Record<string, TechCell>; // keyed by vendor id
}

export interface MatrixCell {
  qty: number | null;
  unit: string;
  rate: number | null;      // normalised to BOQ unit
  amount: number | null;    // recomputed qty x rate in BOQ unit
  statedAmount: number | null;
  status: 'ok' | 'missing' | 'qty' | 'unit' | 'arith';
  isL1?: boolean;
  outlier?: boolean;
}

export interface MatrixRow {
  ref: string;
  description: string;
  unit: string;
  qty: number;
  estimateRate: number | null;
  estimateAmount: number | null;
  specQty?: number | null;
  cells: Record<string, MatrixCell>;
  l1Vendor?: string;
  l1AcceptableVendor?: string;
}

export interface VendorEval {
  id: string;
  name: string;
  fileName: string;
  ref?: string;
  date?: string;
  quotedSubtotal: number | null;
  correctedBasic: number;
  arithmeticDelta: number;     // stated - corrected (positive = vendor over-totalled)
  pf: number;
  freight: number;
  discount: number;            // unconditional discount offered on the quote
  loadingMissing: number;
  loadingQty: number;
  evaluatedCost: number;       // ex-GST, comparable
  gstPct?: number;
  gstAmount: number;
  totalWithGst: number;
  advanceCost: number;         // financing cost of advance payment
  extras: LineItem[];          // optional / non-BOQ items quoted
  missingRefs: string[];
  techScore: number;           // 0..100
  deviations: number;
  techStatus: 'Acceptable' | 'Conditional' | 'Not acceptable';
  termsScore: number;          // 0..100
  termsChecks: { label: string; ok: boolean; detail: string }[];
  commercialScore: number;
  combinedScore: number;
  rank: number;                // by evaluated cost
  terms: Terms;
}

export interface Opportunity {
  id: string;
  title: string;
  detail: string;
  saving: number;
  confidence: 'High' | 'Medium' | 'Low';
  type: 'Negotiation' | 'Correction' | 'Award strategy' | 'Commercial terms' | 'Budget' | 'Scope';
}

export interface Analysis {
  generatedAt: string;
  settings: Settings;
  project: { name: string; ref?: string; client?: string };
  documents: ExtractedDoc[];
  baselineSource: 'boq' | 'specification' | 'quotation';
  estimateTotal: number | null;
  vendors: VendorEval[];
  matrix: MatrixRow[];
  tech: TechRow[];
  discrepancies: Discrepancy[];
  opportunities: Opportunity[];
  recommendation: {
    vendorId: string | null;
    lowestEvaluatedId: string | null;
    lowestAcceptableId: string | null;
    headline: string;
    reasons: string[];
    conditions: string[];
  };
  ai?: AiNarrative;
}

export interface AiNarrative {
  executiveSummary: string;
  negotiationPoints: string[];
  risks: string[];
  valueEngineering: string[];
  model: string;
}
