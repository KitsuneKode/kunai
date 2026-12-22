import { SiteFrame } from "@/components/layout/site-frame";
import type { ReactNode } from "react";

export default function PrivacyLayout({ children }: { readonly children: ReactNode }) {
  return <SiteFrame>{children}</SiteFrame>;
}
