import type { NewUsageEvent } from "@acg/db";

type PersistFn = (events: NewUsageEvent[]) => Promise<void>;

export class UsageEventBuffer {
  private readonly queue: NewUsageEvent[] = [];
  private timer: NodeJS.Timeout | null = null;
  private flushing = false;

  constructor(
    private readonly persistFn: PersistFn,
    private readonly flushEveryMs = 1000,
    private readonly flushBatchSize = 200,
    private readonly maxQueueSize = 10_000,
  ) {}

  start(): void {
    if (this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.flush();
    }, this.flushEveryMs);

    this.timer.unref();
  }

  stop(): void {
    if (!this.timer) {
      return;
    }

    clearInterval(this.timer);
    this.timer = null;
  }

  push(event: NewUsageEvent): void {
    this.queue.push(event);

    if (this.queue.length > this.maxQueueSize) {
      this.queue.splice(0, this.queue.length - this.maxQueueSize);
    }

    if (this.queue.length >= this.flushBatchSize) {
      void this.flush();
    }
  }

  async flush(): Promise<void> {
    if (this.flushing || this.queue.length === 0) {
      return;
    }

    this.flushing = true;
    const batch = this.queue.splice(0, this.flushBatchSize);

    try {
      await this.persistFn(batch);
    } catch (error) {
      this.queue.unshift(...batch);
      if (this.queue.length > this.maxQueueSize) {
        this.queue.splice(0, this.queue.length - this.maxQueueSize);
      }

      console.error("Failed to flush usage events", error);
    } finally {
      this.flushing = false;
    }
  }
}
