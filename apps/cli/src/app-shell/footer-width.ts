/**
 * Columns a footer-style row may use. `width - 2`, never below 18.
 */
export function footerRowBudget(terminalWidth: number): number {
  return Math.max(18, terminalWidth - 2);
}
