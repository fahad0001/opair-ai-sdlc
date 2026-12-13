// Cart page. Implements REQ-SHOP-W31A (empty state) and REQ-SHOP-DEYP (quantity).
import { EmptyState } from '../ui/EmptyState';
import { CartLine } from './CartLine';

export function CartPage({ cart, onBrowse, onRetry }: CartPageProps) {
  if (cart.status === 'error') return <ErrorMessage onRetry={onRetry} />; // REQ-SHOP-W31A.ERR1
  if (cart.status === 'loading') return <CartSkeleton />; // REQ-SHOP-W31A.UF1
  if (!cart.lines.length) return <EmptyState title="Your cart is empty" action={{ label: 'Browse products', onClick: onBrowse }} />; // REQ-SHOP-W31A.AC1
  return <ul>{cart.lines.map((l) => <CartLine key={l.id} line={l} />)}</ul>;
}
