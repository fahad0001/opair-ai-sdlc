# Tagging tests with requirement IDs

Put the sub-ID where `fw trace` can find it: the test name, a comment on the line before, or an annotation.

| Stack | Example |
| --- | --- |
| Jest / Vitest | `it('shows the empty state [REQ-SHOP-PN6T.AC1]', ...)` |
| Playwright | `test('retry after timeout @REQ-SHOP-PN6T.ERR1', ...)` |
| JUnit | `@DisplayName("REQ-SHOP-PN6T.AC2 shows one line per item")` or `// REQ-SHOP-PN6T.AC2` |
| pytest | `def test_empty_state():  # REQ-SHOP-PN6T.AC1` |
| Go | `func TestEmptyState(t *testing.T) { // REQ-SHOP-PN6T.AC1` |
| Gherkin | `@REQ-SHOP-PN6T.AC1` tag on the scenario |

Test files match the topology's test globs (`**/*.test.*`, `**/*.spec.*`, `**/tests/**`, ...).
