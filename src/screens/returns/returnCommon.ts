import { purchaseApi, salesInvoiceApi, type PLookups, type ReturnKind } from "../../api";
import { adToBs } from "../../lib/nepaliDate";
import { toPLookups } from "../sales/SalesInvoiceScreen";
import type { StatusInfo } from "../../types";
import type { MutableRefObject } from "react";
import type { OpenRequest } from "../../lib/openRequest";

export interface ReturnsProps {
  kind: ReturnKind;
  companyId: number; branchId: number; userId: number; branchName: string; fyCode: string; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
  openRequest?: OpenRequest | null;
  /** "Return goods" on a sales invoice: open a new return of that invoice. */
  fromInvoice?: { id: number; n: number } | null;
  /** A purchase return against a bill is itself a bill: it is viewed on the Purchase Bill screen. */
  onOpenBill: (billId: number) => void;
}

export const returnWords = (kind: ReturnKind) => kind === "SALES"
  ? { title: "Sales Return", party: "Customer", bill: "invoice", bills: "invoices", note: "Customer's debit note no.", goods: "come back into stock" }
  : { title: "Purchase Return", party: "Vendor", bill: "bill", bills: "bills", note: "Vendor's credit note no.", goods: "leave stock" };

/** Parties, products, locations and charges, in one shape for both kinds. */
export async function returnLookups(kind: ReturnKind, companyId: number, branchId: number, userId: number): Promise<PLookups> {
  return kind === "SALES" ? toPLookups(await salesInvoiceApi.lookups({ companyId, branchId, userId })) : purchaseApi.lookups(companyId);
}

export const shownDate = (ad: string | null, calendar: "BS" | "AD") => (!ad ? "" : calendar === "BS" ? adToBs(ad) ?? ad : ad);
