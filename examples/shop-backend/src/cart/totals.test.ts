import { cartTotal } from './totals';

test('REQ-SHOP-DEYP.AC2 total is the sum of line prices in minor units', () => {
  expect(cartTotal([{ unitPrice: 1999, quantity: 3 }, { unitPrice: 250, quantity: 2 }])).toBe(6497);
});
