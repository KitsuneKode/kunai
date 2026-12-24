"use client";

import { useEffect } from "react";

// Every page downloads this file, so it stays plain: no router link, no component library.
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
    <main id="content" className="broken">
      <h1>This page did not load</h1>
      <p>Try again. If it keeps happening, the guides still work.</p>
      <div className="actions">
        <button type="button" className="button button--main" onClick={() => reset()}>
          Try again
        </button>
        <a className="link" href="/docs">
          Read the guides
        </a>
      </div>
    </main>
  );
}
