// Cheque Management: a register only. Nothing here posts to the ledger; post a Cash / Bank Voucher when a cheque clears.
export type ChequeDirection = "RECEIVED" | "ISSUED";
export type ChequeStatus = "PENDING" | "DEPOSITED" | "CLEARED" | "BOUNCED" | "RETURNED" | "CANCELLED";

/** Which status may follow which. CLEARED can be undone (a wrong click, or the bank reverses it). */
export const NEXT_STATUS: Record<ChequeDirection, Partial<Record<ChequeStatus, ChequeStatus[]>>> = {
  RECEIVED: {
    PENDING: ["DEPOSITED", "CLEARED", "RETURNED", "CANCELLED"],
    DEPOSITED: ["CLEARED", "BOUNCED", "PENDING"],
    CLEARED: ["BOUNCED", "PENDING"],
    BOUNCED: ["DEPOSITED", "RETURNED", "CANCELLED"],
    RETURNED: ["PENDING"],
    CANCELLED: ["PENDING"],
  },
  ISSUED: {
    PENDING: ["CLEARED", "BOUNCED", "CANCELLED"],
    CLEARED: ["BOUNCED", "PENDING"],
    BOUNCED: ["PENDING", "CANCELLED"],
    CANCELLED: ["PENDING"],
  },
};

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
