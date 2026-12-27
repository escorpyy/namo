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
