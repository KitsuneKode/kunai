/**
 * Columns a footer-style row may use. The narrow footer and the Now Playing
 * GO strip share this budget (`width - 2`, never below 18) so a second
 * breakpoint ladder cannot drift from the footer.
 */
export function footerRowBudget(terminalWidth: number): number {
  return Math.max(18, terminalWidth - 2);
}
