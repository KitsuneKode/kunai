import { MotionProvider } from "@/components/providers/motion-provider";
import { LazySearchDialog } from "@/components/search/lazy-search-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { baseOptions, docsSidebar } from "@/lib/layout.shared";
import { source } from "@/lib/source";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { RootProvider } from "fumadocs-ui/provider/next";
import type { ReactNode } from "react";

/**
 * The docs framework lives here and nowhere else, so the home page and the other
 * standalone pages do not download it.
 */
export default function Layout({ children }: { readonly children: ReactNode }) {
  return (
    <RootProvider
      search={{
        SearchDialog: LazySearchDialog,
        links: [
          ["Getting started", "/docs/users/getting-started"],
          ["Troubleshooting", "/docs/users/troubleshooting"],
          ["CLI Reference", "/docs/users/cli-reference"],
          ["Documentation index", "/docs"],
        ],
        options: { api: "/api/search" },
      }}
      theme={{ enabled: false }}
    >
      <MotionProvider>
        <TooltipProvider>
          <DocsLayout {...baseOptions()} tree={source.getPageTree()} sidebar={docsSidebar}>
            {children}
          </DocsLayout>
        </TooltipProvider>
      </MotionProvider>
    </RootProvider>
  );
}
