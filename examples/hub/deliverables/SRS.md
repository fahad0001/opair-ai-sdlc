# Software Requirements Specification (ISO/IEC/IEEE 29148)

Shop · generated 2026-12-13 16:03 UTC · source: fw memory

## 1. 1 Introduction

Purpose, scope, definitions, references and overview of Shop.

## 2. 2 Overall description

### FEAT-SHOP-NTC0 Cart page

<small>v2 · priority: P1 · owner: alice · state: ready</small>

**Objective.** Shoppers see what is in their cart and change it before checkout. Success: fewer abandoned carts on the cart page.

**Scope.** 

In scope: list lines, change quantity, remove a line, empty state.
Out of scope: saved carts, promotions.

**Stakeholders.** Product (alice), engineering (bob), QA (carol), UX (dan)

## 3. 3 Specific requirements

### 3.1 FEAT-SHOP-NTC0

#### REQ-SHOP-DEYP Quantity change updates the total

<small>v5 · priority: P1 · verification: test · state: designed</small>

**Statement.** When the shopper changes the quantity of a line, the cart shall update the line price and the cart total.

**Acceptance criteria.** 

AC1: Given a line with quantity 1 at 1999 cents, when the shopper sets quantity 3, then the line shows 5997 cents and the total updates.
AC2: Given any quantity change, when the backend answers, then the total equals the sum of line prices in minor units.

**Unhappy flows.** UF1: the backend is slow; the stepper stays usable and the total shows "updating".

**Error cases.** ERR1: the backend rejects the quantity (stock); the previous quantity is restored with a message.

**Edge cases.** EDGE1: quantity 0 removes the line (see removal).

_Trace: refines FEAT-SHOP-NTC0; derives-from PROTO-SHOP-996D.CLM2; decided-by ADR-SHOP-W2ZP_

#### REQ-SHOP-W31A Empty cart state

<small>v7 · priority: P1 · verification: test · state: accepted</small>

**Statement.** When the cart has no items, the cart page shall show an empty state with a way back to the products.

**Acceptance criteria.** 

AC1: Given an empty cart, when the shopper opens the cart page, then an empty state with a "Browse products" action is shown.
AC2: Given an empty cart, when the shopper selects "Browse products", then the product list opens.

**Unhappy flows.** UF1: the cart request is slow; a skeleton is shown until it answers.

**Error cases.** ERR1: the cart request fails; an error message with a retry action is shown.

**Edge cases.** EDGE1: the last line is removed while the page is open; the empty state replaces the list without a reload.

_Trace: refines FEAT-SHOP-NTC0; derives-from PROTO-SHOP-996D.CLM1_

#### REQ-SHOP-WFDH Undo a line removal

<small>v1 · priority: P1 · verification: test · state: draft</small>

**Statement.** When the shopper removes a line, the cart page shall offer to undo the removal for 5 seconds.

**Acceptance criteria.** AC1: Given a removed line, when the shopper selects "Undo" within 5 seconds, then the line returns with its quantity.

_Trace: refines FEAT-SHOP-NTC0; derives-from PROTO-SHOP-996D.CLM3_

## 4. 4 Verification

| requirement | title | state | test (verifies) |
|---|---|---|---|
| REQ-SHOP-DEYP | Quantity change updates the total | designed | TC-SHOP-KQBY (AC1) draft<br>TC-SHOP-QVVF (AC2) draft<br>TC-SHOP-X61X (ERR1) draft |
| REQ-SHOP-W31A | Empty cart state | accepted | TC-SHOP-26XP (ERR1) draft<br>TC-SHOP-GW8G (AC1) draft<br>TC-SHOP-JTP6 (AC2) draft |
| REQ-SHOP-WFDH | Undo a line removal | draft | **none** |

Coverage: 2/3 (67%).

## 5. Appendix A Risks

### RSK-SHOP-3ATW Price service latency at peak

<small>v1</small>

**Description.** The price service slows down during sales; the cart total may lag behind quantity changes.
