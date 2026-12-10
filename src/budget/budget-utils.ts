import { AsyncLocalStorage } from "node:async_hooks";
import type { DeadlineClock } from "./DeadlineClock.ts";

const CLOCKS = new AsyncLocalStorage<DeadlineClock>();

/** Runs a tool call of a harness run with the run's clock as the one `offTheClock` stops. */
export function onTheClock<T>(clock: DeadlineClock, call: () => T): T {
  return CLOCKS.run(clock, call);
}

/**
 * Waits for `wait` without its time counting against the deadlines of the harness run whose tool call is waiting,
 * as a capability does while a person approves its work. Outside a tool call it only runs `wait`.
 */
export async function offTheClock<T>(wait: () => T | Promise<T>): Promise<T> {
  const clock = CLOCKS.getStore();

  if (clock === undefined) return wait();

  clock.stop();

  try {
    return await wait();
  } finally {
    clock.resume();
  }
}
