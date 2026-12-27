// Cheque Management. A cleared cheque makes a draft Cash / Bank Voucher; nothing is posted to the ledger until the user posts it.
export type ChequeDirection = "RECEIVED" | "ISSUED";
export type ChequeStatus = "PENDING" | "DEPOSITED" | "PARTIAL" | "CLEARED" | "BOUNCED" | "RETURNED" | "CANCELLED";

/** Which status may follow which. */
export const NEXT_STATUS: Record<ChequeDirection, Partial<Record<ChequeStatus, ChequeStatus[]>>> = {
  RECEIVED: {
    PENDING: ["DEPOSITED", "PARTIAL", "CLEARED", "RETURNED", "CANCELLED"],
    DEPOSITED: ["PARTIAL", "CLEARED", "BOUNCED", "PENDING"],
    PARTIAL: ["PARTIAL", "CLEARED", "BOUNCED", "PENDING"],
    CLEARED: ["BOUNCED", "PENDING"],
    BOUNCED: ["DEPOSITED", "PARTIAL", "RETURNED", "CANCELLED"],
    RETURNED: ["PENDING"],
    CANCELLED: ["PENDING"],
  },
  ISSUED: {
    PENDING: ["PARTIAL", "CLEARED", "BOUNCED", "CANCELLED"],
    PARTIAL: ["PARTIAL", "CLEARED", "BOUNCED", "PENDING"],
    CLEARED: ["BOUNCED", "PENDING"],
    BOUNCED: ["PENDING", "PARTIAL", "CANCELLED"],
    CANCELLED: ["PENDING"],
  },
};

/**
 * What a cheque can be changed to, given the money already posted for it (`paid` and `amount` in paisa). A cleared cheque with its
 * vouchers standing is locked; reversing a voucher in Cash / Bank Voucher frees it again.
 */
export function allowedNext(direction: ChequeDirection, status: ChequeStatus, paid: bigint, amount: bigint): ChequeStatus[] {
  const next = NEXT_STATUS[direction][status] ?? [];
  if (paid <= 0n) return next;
  if (status === "CLEARED") return paid < amount ? ["PARTIAL", "CLEARED"] : [];
  return next.filter((s) => s !== "PENDING" && s !== "RETURNED" && s !== "CANCELLED");
}

/** Next unused leaf of a book (null when finished) and the unused ones below the highest used. At most 50 skipped leaves are listed. */
export function leaves(startNo: string, endNo: string, usedNumbers: string[]) {
  const start = BigInt(startNo), end = BigInt(endNo);
  const used = new Set(usedNumbers.filter((n) => /^\d+$/.test(n)).map((n) => BigInt(n)).filter((n) => n >= start && n <= end));
  let last = start - 1n;
  for (const n of used) if (n > last) last = n;
  const pad = (n: bigint) => String(n).padStart(startNo.length, "0");
  const skipped: string[] = [];
  for (let n = start; n < last && skipped.length < 50; n++) if (!used.has(n)) skipped.push(pad(n));
  return { next: last < end ? pad(last + 1n) : null, skipped };
}

/** Where a cheque stands against today, in days: only an open one is due or overdue. */
export function dueText(chequeDate: string, today: string) {
  const n = Math.round((Date.parse(chequeDate) - Date.parse(today)) / 86_400_000);
  return n > 0 ? `Due in ${n}` : n < 0 ? `Overdue ${-n}` : "Due today";
}

/** Puts values into a message template: {party}, {amount}, {chequeNo}... An unknown word is left as typed. */
export const fillTemplate = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (all, key) => (Object.hasOwn(values, key) ? values[key] : all));

/** A Nepali mobile number as WhatsApp wants it (977 first, digits only); "" when there is nothing usable. */
export function waNumber(phone: string) {
  const d = phone.replace(/\D/g, "");
  return /^9\d{9}$/.test(d) ? `977${d}` : d.length >= 11 ? d : "";
}
