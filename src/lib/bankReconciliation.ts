export function statementAmountText(minorUnits: bigint): string {
  const absolute = minorUnits < 0n ? -minorUnits : minorUnits;
  return `${minorUnits < 0n ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function isStatementAmount(value: string): boolean {
  return /^-?\d+(?:\.\d{0,2})?$/.test(value.trim());
}
