"use client";

import { IconSearch } from "@tabler/icons-react";
import { useEffect, useState, type ComponentType } from "react";

type Dialog = ComponentType<{
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}>;

const load = () => import("./site-search-dialog").then((module) => module.SiteSearchDialog);

/**
 * Search, outside the docs. The button is all that ships with the page: the
 * dialog and its index arrive when someone reaches for them.
 */
export function SiteSearch() {
  const [open, setOpen] = useState(false);
  const [Dialog, setDialog] = useState<Dialog | null>(null);

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      setOpen(true);
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);

  useEffect(() => {
    if (open && !Dialog) void load().then((loaded) => setDialog(() => loaded));
  }, [open, Dialog]);

  return (
    <>
      <button
        type="button"
        className="site-search"
        aria-label="Search"
        aria-keyshortcuts="Control+K Meta+K"
        onPointerEnter={() => void load()}
        onFocus={() => void load()}
        onClick={() => setOpen(true)}
      >
        <IconSearch size={16} stroke={2} aria-hidden="true" />
        <span aria-hidden="true">Search</span>
        <kbd aria-hidden="true">Ctrl K</kbd>
      </button>
      {Dialog ? <Dialog open={open} onOpenChange={setOpen} /> : null}
    </>
  );
}
