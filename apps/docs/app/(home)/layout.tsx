import { SiteFrame } from "@/components/layout/site-frame";
import type { ReactNode } from "react";

export default function HomeLayout({ children }: { readonly children: ReactNode }) {
  return <SiteFrame>{children}</SiteFrame>;
}
