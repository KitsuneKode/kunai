/** The parts of the drawn terminal the page talks to. */
export type TermTier = "kitty" | "cells" | "text";

export type TermOptions = {
  readonly cols?: number;
  readonly rows?: number;
  readonly tier?: TermTier;
  /** Draws one screen and ignores keys and pointers. */
  readonly still?: boolean;
  /** Reads the current screen out to assistive tech. */
  readonly say?: ((text: string) => void) | null;
};

export class Term {
  constructor(canvas: HTMLCanvasElement, options?: TermOptions);
  readonly canvas: HTMLCanvasElement;
  /** The title the opening screen shows behind the prompt. */
  first: string;
  readonly s: { v: string; id: string; ep: number; row: number; sel: number };
  set(options: Partial<TermOptions>): void;
  go(view: string, state?: { readonly q?: string }): void;
  play(id: string, episode: number): void;
  /** Redraws from scratch once artwork has arrived. */
  fresh(): void;
  draw(): void;
  /** Stops timers, observers and the frame loop. */
  destroy(): void;
}
