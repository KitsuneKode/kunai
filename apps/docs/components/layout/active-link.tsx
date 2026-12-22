"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** A menu link that says when it is the page you are on, and closes the phone menu. */
export function ActiveLink({
  href,
  children,
}: {
  readonly href: string;
  readonly children: ReactNode;
}) {
  const path = usePathname();
  const here = path === href || path?.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      prefetch={false}
      aria-current={here ? "page" : undefined}
      onClick={(event) => event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover()}
    >
      {children}
    </Link>
  );
}
