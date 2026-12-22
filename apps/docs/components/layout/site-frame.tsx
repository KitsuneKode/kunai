import type { ReactNode } from "react";

import { SiteHeader } from "./site-header";

/**
 * Every page outside the docs: the bar, then the page.
 *
 * These pages used to borrow the docs framework's own home layout, which brought
 * its menu, popover and theme code to pages that need a row of links.
 */
export function SiteFrame({ children }: { readonly children: ReactNode }) {
  return (
    <>
      <SiteHeader />
      {children}
    </>
  );
}
