export interface ActiveWorkControl {
  readonly id: string;
  readonly label: string;
  cancel(reason?: string): void;
}

export interface WorkControlService {
  /**
   * A title was picked and its work is about to be set. A cancel that arrives
   * in between is kept and handed to that work, so an early Esc is never lost.
   * The phase that follows joins the same launch instead of starting another.
   */
  beginLaunch(options?: { readonly join?: boolean }): void;
  endLaunch(): void;
  setActive(control: ActiveWorkControl | null): void;
  getActive(): ActiveWorkControl | null;
  cancelActive(reason?: string): boolean;
}
