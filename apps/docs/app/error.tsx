"use client";

import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { useEffect } from "react";

export default function Error({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main
      id="content"
      className="mx-auto flex min-h-[60vh] w-full max-w-lg flex-col items-center justify-center gap-6 px-6 text-center"
    >
      <h1 className="kunai-type-title">This page did not load</h1>
      <p>Try again. If it keeps happening, the guides still work.</p>
      <div className="flex flex-wrap justify-center gap-3">
        <Button type="button" onClick={() => reset()}>
          Try again
        </Button>
        <Link href="/docs" className={cn(buttonVariants({ variant: "outline" }))}>
          Read the guides
        </Link>
      </div>
    </main>
  );
}
