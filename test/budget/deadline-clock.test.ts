import { describe, expect, test } from "bun:test";
import { onTheClock } from "../../src/budget/budget-utils.ts";
import { DeadlineClock } from "../../src/budget/DeadlineClock.ts";
import { offTheClock } from "../../src/index.ts";
import { WaitingHarness } from "../harness/WaitingHarness.ts";
import { capturingLogger, limits, mockClient, noRun } from "../harness-kit-utils.ts";

const STEP_MS = 80;

const WAIT_MS = 220;

describe("the deadline clock", () => {
  test("the clock stands still while it is stopped, however often", () => {
    let time = 1000;
    const clock = new DeadlineClock(() => time);

    time = 1100;

    expect(clock.now()).toBe(1100);

    clock.stop();
    clock.stop();
    time = 5000;

    expect(clock.now()).toBe(1100);

    clock.resume();
    time = 6000;

    expect(clock.now()).toBe(1100);

    clock.resume();
    time = 6050;

    expect(clock.now()).toBe(1150);
    expect(() => clock.resume()).toThrow("the deadline clock was resumed more often than it was stopped");

    clock.close();
  });

  test("a deadline aborts when the clock reaches it, not while the clock stands, and never after the close", async () => {
    const clock = new DeadlineClock(Date.now);
    const soon = clock.deadline(Date.now() + 30);

    clock.stop();

    await Bun.sleep(60);

    expect(soon.aborted).toBe(false);

    clock.resume();

    await Bun.sleep(60);

    expect(soon.aborted).toBe(true);
    expect((soon.reason as Error).name).toBe("TimeoutError");

    const closed = clock.deadline(Date.now() + 10);

    clock.close();

    await Bun.sleep(30);

    expect(closed.aborted).toBe(false);
    expect(clock.deadline(0).aborted).toBe(false);
  });

  test("a deadline of a run whose now stands still is reached in real time", async () => {
    const clock = new DeadlineClock(() => 0);
    const soon = clock.deadline(30);

    await Bun.sleep(60);

    expect(soon.aborted).toBe(true);

    clock.close();
  });

  test("offTheClock stops the clock of the tool call it is in, and outside one it only waits", async () => {
    let time = 0;
    const clock = new DeadlineClock(() => time);

    const waited = await onTheClock(clock, () =>
      offTheClock(async () => {
        time = 900;

        return "approved";
      }),
    );

    expect(waited).toBe("approved");
    expect(clock.now()).toBe(0);
    expect(await offTheClock(() => "plain")).toBe("plain");

    await expect(
      onTheClock(clock, () =>
        offTheClock(() => {
          throw new Error("nobody answered");
        }),
      ),
    ).rejects.toThrow("nobody answered");

    time = 950;

    expect(clock.now()).toBe(50);

    clock.close();
  });

  test("a tool that waits for a person off the clock does not use the run's time up", async () => {
    const mock = mockClient([
      { toolCalls: [{ name: "asking", input: { waitMs: WAIT_MS } }] },
      { text: "done" },
      { text: '{"n":4}' },
    ]);

    const captured = capturingLogger();
    const start = Date.now();

    const run = await new WaitingHarness().run("request", {
      llm: mock.client,
      run: noRun(),
      limits: limits({ stepDeadline: start + STEP_MS, finalizeDeadline: start + 60_000 }),
      now: Date.now,
      log: captured.log,
    });

    expect(Date.now() - start).toBeGreaterThanOrEqual(WAIT_MS);
    expect(run).toMatchObject({ value: { n: 4 }, partialReason: undefined, toolCalls: 1, steps: 2 });
    expect(captured.lines.filter((line) => line.level === "warn")).toEqual([]);
  });
});
