export type GroupTotalsPlacement = "above" | "below";

const key = (userId: number) => `namo.reportGroupTotals.${userId}`;

/** Read the user's shared placement preference. Invalid, unavailable, or unset storage safely defaults below. */
export function readGroupTotalsPlacement(userId: number): GroupTotalsPlacement {
  try {
    const value = localStorage.getItem(key(userId));
    return value === "above" || value === "below" ? value : "below";
  } catch {
    return "below";
  }
}

/** Persist only validated choices; storage failure does not prevent the current screen from updating. */
export function writeGroupTotalsPlacement(userId: number, placement: GroupTotalsPlacement): boolean {
  if (placement !== "above" && placement !== "below") return false;
  try {
    localStorage.setItem(key(userId), placement);
    return true;
  } catch {
    return false;
  }
}
