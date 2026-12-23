import type { Logger } from "@/infra/logger/Logger";
import type { DiagnosticsService } from "@/services/diagnostics/DiagnosticsService";

import type { ActiveWorkControl, WorkControlService } from "./WorkControlService";

export class WorkControlServiceImpl implements WorkControlService {
  private active: ActiveWorkControl | null = null;
  private launching = false;
  private cancelledEarly: string | null = null;

  constructor(
    private readonly deps: {
      logger: Logger;
      diagnostics: Pick<DiagnosticsService, "record">;
    },
  ) {}

  beginLaunch({ join = false }: { readonly join?: boolean } = {}): void {
    if (join && this.launching) return;
    this.launching = true;
    this.cancelledEarly = null;
  }

  endLaunch(): void {
    this.launching = false;
    this.cancelledEarly = null;
  }

  setActive(control: ActiveWorkControl | null): void {
    this.active = control;
    if (!control) return;
    const reason = this.cancelledEarly;
    this.endLaunch();
    if (reason !== null) this.cancelActive(reason);
  }

  getActive(): ActiveWorkControl | null {
    return this.active;
  }

  cancelActive(reason = "user-requested"): boolean {
    const active = this.active;
    if (!active && this.launching) {
      this.cancelledEarly = reason;
      return true;
    }
    if (!active) {
      this.deps.diagnostics.record({
        category: "session",
        message: "Work cancellation requested without active work",
        context: { reason },
      });
      return false;
    }

    this.deps.logger.info("Cancelling active work", {
      id: active.id,
      label: active.label,
      reason,
    });
    this.deps.diagnostics.record({
      category: "session",
      message: "Cancelling active work",
      context: {
        id: active.id,
        label: active.label,
        reason,
      },
    });
    active.cancel(reason);
    return true;
  }
}
