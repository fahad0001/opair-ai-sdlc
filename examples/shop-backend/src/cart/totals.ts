// Cart totals in integer minor units. REQ-SHOP-DEYP.AC2, rule: RULE-SHOP-QF2N
export function cartTotal(lines: { unitPrice: number; quantity: number }[]): number {
  return lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
}
