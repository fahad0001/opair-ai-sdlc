# Software Test Documentation (IEEE 829)

Shop · generated 2026-12-13 16:03 UTC · source: fw memory

## 1. 1 Test plan

Scope, approach and entry and exit criteria: the gates G3 and G4 of Shop.

## 2. 2 Test cases

### 2.1 Unit

#### TC-SHOP-26XP Cart request failure offers retry

<small>v1 · slice: frontend · automatedId: — · state: draft</small>

**Objective.** Covers REQ-SHOP-W31A.ERR1

**Steps.** 

Given the cart request fails
When the page opens
Then an error and a retry action are shown

**Expected results.** As stated in the criterion

_Trace: verifies REQ-SHOP-W31A.ERR1_

#### TC-SHOP-GW8G Empty cart shows the empty state

<small>v2 · slice: frontend · automatedId: src/cart/CartPage.test.tsx · state: draft</small>

**Objective.** Covers REQ-SHOP-W31A.AC1

**Steps.** 

Given an empty cart
When the cart page opens
Then the empty state and "Browse products" are visible

**Expected results.** As stated in the criterion

_Trace: verifies REQ-SHOP-W31A.AC1_

#### TC-SHOP-JTP6 Browse products leaves the empty cart

<small>v1 · slice: frontend · automatedId: — · state: draft</small>

**Objective.** Covers REQ-SHOP-W31A.AC2

**Steps.** 

Given the empty state
When "Browse products" is selected
Then the product list opens

**Expected results.** As stated in the criterion

_Trace: verifies REQ-SHOP-W31A.AC2_

### 2.2 Integration

#### TC-SHOP-KQBY REQ-SHOP-DEYP AC1

<small>v1 · slice: frontend · automatedId: — · state: draft</small>

**Objective.** Covers REQ-SHOP-DEYP.AC1

**Steps.** Given / When / Then as in the criterion

**Expected results.** As stated in the criterion

_Trace: verifies REQ-SHOP-DEYP.AC1_

#### TC-SHOP-QVVF REQ-SHOP-DEYP AC2

<small>v1 · slice: backend · automatedId: — · state: draft</small>

**Objective.** Covers REQ-SHOP-DEYP.AC2

**Steps.** Given / When / Then as in the criterion

**Expected results.** As stated in the criterion

_Trace: verifies REQ-SHOP-DEYP.AC2_

#### TC-SHOP-X61X REQ-SHOP-DEYP ERR1

<small>v1 · slice: frontend · automatedId: — · state: draft</small>

**Objective.** Covers REQ-SHOP-DEYP.ERR1

**Steps.** Given / When / Then as in the criterion

**Expected results.** As stated in the criterion

_Trace: verifies REQ-SHOP-DEYP.ERR1_

## 3. 3 Traceability

| requirement | title | state | test (verifies) |
|---|---|---|---|
| REQ-SHOP-DEYP | Quantity change updates the total | designed | TC-SHOP-KQBY (AC1) draft<br>TC-SHOP-QVVF (AC2) draft<br>TC-SHOP-X61X (ERR1) draft |
| REQ-SHOP-W31A | Empty cart state | accepted | TC-SHOP-26XP (ERR1) draft<br>TC-SHOP-GW8G (AC1) draft<br>TC-SHOP-JTP6 (AC2) draft |
| REQ-SHOP-WFDH | Undo a line removal | draft | **none** |

Coverage: 2/3 (67%).
