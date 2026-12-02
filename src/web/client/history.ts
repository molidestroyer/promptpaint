// Undo / redo stack of the editor. Pure: no DOM, tested in Node.
// Each entry is the state BEFORE a change. Changes with the same `key` close in time
// (a slider, typing in one box) make one step.

export class History<T> {
  private past: { state: T; key: string; at: number }[] = [];
  private future: T[] = [];

  constructor(private readonly limit = 100, private readonly mergeMs = 1200) {}

  /** Call before a change, with the current state. */
  push(state: T, key = '', now = Date.now()): void {
    const last = this.past[this.past.length - 1];
    this.future = [];
    if (last && key && last.key === key && now - last.at < this.mergeMs) { last.at = now; return; }
    this.past.push({ state, key, at: now });
    if (this.past.length > this.limit) this.past.shift();
  }

  /** Give the current state; returns the state to go back to, or null. */
  undo(current: T): T | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(current);
    return prev.state;
  }

  redo(current: T): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push({ state: current, key: '', at: 0 });
    return next;
  }

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  clear(): void { this.past = []; this.future = []; }
}
