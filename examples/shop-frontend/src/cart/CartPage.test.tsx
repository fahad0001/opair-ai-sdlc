import { render, screen } from '@testing-library/react';
import { CartPage } from './CartPage';

test('REQ-SHOP-W31A.AC1 empty cart shows the empty state', () => {
  render(<CartPage cart={{ status: 'ready', lines: [] }} onBrowse={() => {}} onRetry={() => {}} />);
  expect(screen.getByText('Your cart is empty')).toBeVisible();
});

test('REQ-SHOP-W31A.AC2 browse products leaves the empty cart', () => {
  const onBrowse = vi.fn();
  render(<CartPage cart={{ status: 'ready', lines: [] }} onBrowse={onBrowse} onRetry={() => {}} />);
  screen.getByRole('button', { name: 'Browse products' }).click();
  expect(onBrowse).toHaveBeenCalled();
});

test('REQ-SHOP-W31A.ERR1 a failed cart request offers retry', () => {
  render(<CartPage cart={{ status: 'error', lines: [] }} onBrowse={() => {}} onRetry={() => {}} />);
  expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
});
