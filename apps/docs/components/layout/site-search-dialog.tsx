"use client";

/* eslint-disable import/no-unassigned-import */
import "@/app/docs.css";
/* eslint-enable import/no-unassigned-import */
import { KunaiSearchDialog } from "@/components/search/kunai-search-dialog";
import { RootProvider } from "fumadocs-ui/provider/next";

/** The docs search dialog with the context it expects, for pages that do not carry it. */
export function SiteSearchDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <RootProvider search={{ enabled: false }} theme={{ enabled: false }}>
      <KunaiSearchDialog {...props} />
    </RootProvider>
  );
}
