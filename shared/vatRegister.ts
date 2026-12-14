// VAT REGISTERS (IRD books, VAT Rules rule 23): sales, purchase, sales return, purchase return.
// One description of each book's columns, used by the screen and by the Excel export, so the two cannot drift apart.
// Headings are the wording of the owner's register formats.
export type VatBook = "sales" | "purchase" | "salesReturn" | "purchaseReturn";
export const VAT_BOOKS: VatBook[] = ["sales", "purchase", "salesReturn", "purchaseReturn"];

export const VAT_AMOUNTS = ["total", "exempt", "taxable", "tax", "importValue", "importTax", "capitalValue", "capitalTax", "exportValue"] as const;
export type VatAmount = (typeof VAT_AMOUNTS)[number];
/** The "total" column adds up these: taxable, exempt and export values. VAT is never part of it. */
export const VAT_VALUE_AMOUNTS: VatAmount[] = ["exempt", "taxable", "importValue", "capitalValue", "exportValue"];

export type VatRow = Record<VatAmount, string> & {
  date: string; // AD, YYYY-MM-DD (shown in BS)
  invoiceNo: string;
  declarationNo: string;
  partyName: string;
  pan: string;
  item: string; // return books only: one row per returned line
  qty: string;
  unit: string;
  country: string; // sales book, exports
  exportDeclarationNo: string;
  exportDeclarationDate: string; // AD or ""
};
export type VatBookData = { rows: VatRow[]; totals: Record<VatAmount, string>; warnings: string[] };
export type VatRegisterReport = {
  company: { name: string; pan: string };
  from: string;
  to: string;
  books: Record<VatBook, VatBookData>;
  summary: { salesTax: string; salesReturnTax: string; purchaseTax: string; purchaseReturnTax: string; netPayable: string };
};

export type VatColumn = { key: keyof VatRow; label: string; kind: "date" | "text" | "qty" | "money"; width: number };
/** A block of the two-row heading: with `label` and several columns it spans them; with one column and no `label` that column spans both rows. */
export type VatGroup = { label?: string; columns: VatColumn[] };
export type VatLayout = { title: string; english: string; rule: string; sheet: string; groups: VatGroup[] };

const col = (key: keyof VatRow, label: string, kind: VatColumn["kind"] = "text", width = 14): VatColumn => ({ key, label, kind, width });
const alone = (key: keyof VatRow, label: string, kind: VatColumn["kind"] = "money", width = 16): VatGroup => ({ columns: [col(key, label, kind, width)] });
const pair = (label: string, value: keyof VatRow, tax: keyof VatRow, valueLabel = "मूल्य (रु)"): VatGroup => ({ label, columns: [col(value, valueLabel, "money"), col(tax, "कर (रु)", "money", 12)] });

const date = col("date", "मिति", "date", 12);
const supplierDoc: VatColumn[] = [date, col("invoiceNo", "बीजक नं."), col("declarationNo", "प्रज्ञापनपत्र नं."), col("partyName", "आपूर्तिकर्ताको नाम", "text", 28), col("pan", "आपूर्तिकर्ताको स्थायी लेखा नम्बर", "text", 18)];
const buyerDoc: VatColumn[] = [date, col("invoiceNo", "बीजक नम्बर"), col("partyName", "खरिदकर्ताको नाम", "text", 28), col("pan", "खरिदकर्ताको स्थायी लेखा नम्बर", "text", 18)];

export const VAT_LAYOUTS: Record<VatBook, VatLayout> = {
  sales: {
    title: "बिक्री खाता", english: "Sales register", sheet: "Sales",
    rule: "(नियम २३ को उपनियम (१) को खण्ड  (ज) संग सम्बन्धित )",
    groups: [
      { label: "बीजक", columns: buyerDoc },
      alone("total", "जम्मा बिक्री / निकासी (रु)"),
      alone("exempt", "स्थानीय कर छुटको बिक्री  मूल्य (रु)"),
      pair("करयोग्य बिक्री", "taxable", "tax"),
      { label: "निकासी", columns: [col("exportValue", "निर्यात गरेको वस्तु वा सेवाको मूल्य (रु)", "money", 16), col("country", "निर्यात गरेको देश"), col("exportDeclarationNo", "निर्यात प्रज्ञापनपत्र नम्बर"), col("exportDeclarationDate", "निर्यात प्रज्ञापनपत्र मिति", "date")] },
    ],
  },
  purchase: {
    title: "खरिद खाता", english: "Purchase register", sheet: "Purchase",
    rule: "(नियम २३ को उपनियम (१) को खण्ड  (छ) संग सम्बन्धित )",
    groups: [
      { label: "बीजक / प्रज्ञापनपत्र नम्बर", columns: supplierDoc },
      alone("total", "जम्मा खरिद मूल्य (रु)"),
      alone("exempt", "कर छुट हुने वस्तु वा सेवाको खरिद /आयात मूल्य (रु)"),
      pair("करयोग्य खरिद (पूंजीगत बाहेक)", "taxable", "tax"),
      pair("करयोग्य आयात (पूंजीगत बाहेक)", "importValue", "importTax"),
      pair("पूंजीगत करयोग्य खरिद / आयात", "capitalValue", "capitalTax"),
    ],
  },
  salesReturn: {
    title: "बिक्री फिर्ता खाता", english: "Sales return register", sheet: "Sales Return",
    rule: "(नियम २३ को उपनियम (१) को खण्ड  (ज) संग सम्बन्धित )",
    groups: [
      { label: "बीजक", columns: [...buyerDoc, col("item", "वस्तु वा सेवाको नाम", "text", 26), col("qty", "वस्तु वा सेवाको परिमाण", "qty"), col("unit", "वस्तु वा सेवाको एकाई", "text", 12)] },
      alone("total", "जम्मा फिर्ता (रु)"),
      alone("exempt", "स्थानीय कर छुटको फिर्ता  मूल्य (रु)"),
      pair("करयोग्य फिर्ता", "taxable", "tax"),
    ],
  },
  purchaseReturn: {
    title: "खरिद फिर्ता खाता", english: "Purchase return register", sheet: "Purchase Return",
    rule: "(नियम २३ को उपनियम (१) को खण्ड  (छ) संग सम्बन्धित )",
    groups: [
      { label: "बीजक / प्रज्ञापनपत्र नम्बर", columns: [...supplierDoc, col("item", "खरिद/पैठारी फिर्ता गरिएका वस्तु वा सेवाको विवरण", "text", 28), col("qty", "खरिद/पैठारी फिर्ता गरिएका वस्तु वा सेवाको परिमाण", "qty"), col("unit", "वस्तु वा सेवाको एकाई", "text", 12)] },
      alone("total", "जम्मा फिर्ता मूल्य (रु)"),
      alone("exempt", "कर छुट हुने वस्तु वा सेवाको फिर्ता मूल्य (रु)"),
      pair("करयोग्य फिर्ता (पूंजीगत बाहेक)", "taxable", "tax"),
      pair("करयोग्य पैठारी फिर्ता (पूंजीगत बाहेक)", "importValue", "importTax"),
      pair("पूंजीगत करयोग्य फिर्ता", "capitalValue", "capitalTax"),
    ],
  },
};
export const columnsOf = (book: VatBook) => VAT_LAYOUTS[book].groups.flatMap((g) => g.columns);
/** The value columns that add up to the book's "total" column. */
export const partsOf = (book: VatBook) => columnsOf(book).filter((c) => (VAT_VALUE_AMOUNTS as string[]).includes(c.key)).map((c) => c.key);
