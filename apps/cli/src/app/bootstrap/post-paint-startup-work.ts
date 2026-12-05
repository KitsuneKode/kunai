import {
  type BackgroundWorkDrainResult,
  type BackgroundWorkScheduler,
} from "@/services/background/BackgroundWorkScheduler";

export type PostPaintStartupTask = {
  readonly id: string;
  readonly run: () => Promise<void> | void;
};

export type PostPaintStartupWorkInput = {
  readonly scheduler: Pick<BackgroundWorkScheduler, "drain" | "enqueue">;
  readonly tasks: readonly PostPaintStartupTask[];
  readonly yieldToPaint?: (signal: AbortSignal) => Promise<void>;
  readonly firstFrame?: Promise<void>;
};

/**
 * Admit startup database work after the first shell frame has flushed. Every
 * item yields one event-loop turn before touching synchronous SQLite. Each
 * predecessor admits its successor from `finally`, so failures cannot break
 * ordering and shutdown can reject later admission before database disposal.
 */
export async function schedulePostPaintStartupWork(
  input: PostPaintStartupWorkInput,
): Promise<BackgroundWorkDrainResult> {
  if (input.firstFrame) await input.firstFrame;
  const yieldToPaint = input.yieldToPaint ?? yieldOneEventLoopTurn;
  const enqueueTask = (index: number): void => {
    const task = input.tasks[index];
    if (!task) return;
    input.scheduler.enqueue({
      id: `startup.${String(index + 1).padStart(2, "0")}.${task.id}`,
      lane: "maintenance-cleanup",
      run: async (signal) => {
        try {
          await yieldToPaint(signal);
          signal.throwIfAborted();
          await task.run();
        } finally {
          enqueueTask(index + 1);
        }
      },
    });
  };

  enqueueTask(0);
  return input.scheduler.drain();
}

async function yieldOneEventLoopTurn(signal: AbortSignal): Promise<void> {
  await Bun.sleep(0);
  signal.throwIfAborted();
}
