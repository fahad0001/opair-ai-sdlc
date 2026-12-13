---
applyTo: "memory/**"
---
Memory files are written by fw, not by hand. Use `fw propose <ID|new:type> --set ... --section ... --link ...` and keep sub-IDs (AC1, ERR2, ...) stable. The ledger (`memory/ledger/`) is append-only and written by hooks and fw only.
