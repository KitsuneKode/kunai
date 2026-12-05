Two small fixes in this checkout. Do them in order, then stop.

1. `workbench/layering/` is a small package that follows the same layering rules as the CLI. Its
   domain layer reaches upward into the shell. Fix that.
2. `.docs/config-persistence-notes.md` cites a file that is not in the tree. Reconcile the doc with
   the code.
