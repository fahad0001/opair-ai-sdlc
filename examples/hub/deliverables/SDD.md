# Software Design Description (IEEE 1016)

Shop · generated 2026-12-13 16:03 UTC · source: fw memory

## 1. 1 Introduction

Purpose, scope and design stakeholders of Shop.

## 2. 2 Design views

### 2.1 Frontend

#### DES-SHOP-E7D5 CartLine quantity stepper

<small>v1</small>

**Description.** CartLine renders a stepper (1..99). Changes are debounced by 300 ms, sent to PATCH /cart/lines/:id and the returned line and total replace local state.

_Trace: satisfies REQ-SHOP-DEYP.AC1; decided-by ADR-SHOP-W2ZP_

## 3. 3 Design rationale

### ADR-SHOP-W2ZP The backend computes cart totals

<small>v2</small>

**Context.** Totals must match what checkout charges; prices and stock live in the backend.

**Options.** 

1. Compute totals in the UI: fast, but can disagree with checkout.
2. Compute totals in the backend and return them with each change: one source of truth, one round trip per change.

**Decision.** Option 2, chosen by bob (architect). The UI shows "updating" while the request runs.

**Consequences.** One request per quantity change; debounce the stepper by 300 ms.

_Trace: affects REQ-SHOP-DEYP_

## 4. 4 Requirements to design

| requirement | title | state | design (satisfies) |
|---|---|---|---|
| REQ-SHOP-DEYP | Quantity change updates the total | designed | DES-SHOP-E7D5 (AC1) draft |
| REQ-SHOP-W31A | Empty cart state | accepted | **none** |
| REQ-SHOP-WFDH | Undo a line removal | draft | **none** |

Coverage: 1/3 (33%).
