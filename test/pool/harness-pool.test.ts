import { describe, expect, test } from "bun:test";
import { HarnessPool, type PoolOptions, type PoolSkip, type PoolTask, RunScope } from "../../src/index.ts";
import { TestHarness } from "../harness/TestHarness.ts";
import { buildingRun, limits, log, mockClient, noRun } from "../harness-kit-utils.ts";
import { BrokenSource } from "../run/BrokenSource.ts";

const usage = (input: number) => ({
  inputTokens: input,
  outputTokens: 1,
  cacheReadTokens: undefined,
  cacheWriteTokens: undefined,
});

function options(overrides: Partial<PoolOptions> = {}): PoolOptions {
  return { parallel: 2, deadline: Number.POSITIVE_INFINITY, now: () => 0, run: noRun(), ...overrides };
}

function skippedText(job: string, why: PoolSkip): string {
  return why.kind === "deadline" ? `${job}: late` : `${job}: stopped (${why.error.message})`;
}

function pool(run: (job: string, task: PoolTask) => Promise<string>, overrides: Partial<PoolOptions> = {}) {
  return new HarnessPool<string, string>(
    {
      run,
      failed: (job, error) => `${job}: failed (${error instanceof Error ? error.message : String(error)})`,
      skipped: skippedText,
    },
    options(overrides),
  );
}

describe("HarnessPool", () => {
  test("never runs more jobs at once than parallel, and keeps the order of the jobs whatever order they end in", async () => {
    let running = 0;
    let most = 0;

    const result = await pool(
      async (job) => {
        running++;
        most = Math.max(most, running);

        await Bun.sleep(job === "a" ? 30 : 5);

        running--;

        return job.toUpperCase();
      },
      { parallel: 2 },
    ).run(["a", "b", "c", "d", "e"]);

    expect(most).toBe(2);
    expect(result.results).toEqual(["A", "B", "C", "D", "E"]);
    expect(result.stopped).toBeUndefined();
  });

  test("with parallel 1 the jobs run one after the other", async () => {
    const events: string[] = [];

    await pool(
      async (job) => {
        events.push(`start ${job}`);

        await Bun.sleep(1);

        events.push(`end ${job}`);

        return job;
      },
      { parallel: 1 },
    ).run(["a", "b"]);

    expect(events).toEqual(["start a", "end a", "start b", "end b"]);
  });

  test("a job that throws gets the result of failed, and the other jobs go on", async () => {
    const result = await pool(async (job) => {
      if (job === "b") throw new Error("b broke");

      return job;
    }).run(["a", "b", "c"]);

    expect(result.results).toEqual(["a", "b: failed (b broke)", "c"]);
  });

  test("a job not started before the shared deadline is skipped; a job that started runs to its end", async () => {
    const clock = { now: 0 };
    const started: string[] = [];

    const result = await pool(
      async (job) => {
        started.push(job);
        clock.now += 60;

        return job;
      },
      { parallel: 1, deadline: 100, now: () => clock.now },
    ).run(["a", "b", "c"]);

    expect(started).toEqual(["a", "b"]);
    expect(result.results).toEqual(["a", "b", "c: late"]);
  });

  test("an error of the stop probe starts no further job and skips every job left with that error", async () => {
    const refusal = new Error("the provider refuses every request");
    const provider: { failure: Error | undefined } = { failure: undefined };
    const started: string[] = [];

    const result = await pool(
      async (job) => {
        started.push(job);

        if (job === "b") provider.failure = refusal;

        return job;
      },
      { parallel: 1, stop: () => provider.failure },
    ).run(["a", "b", "c", "d"]);

    expect(started).toEqual(["a", "b"]);

    expect(result.results).toEqual([
      "a",
      "b",
      "c: stopped (the provider refuses every request)",
      "d: stopped (the provider refuses every request)",
    ]);

    expect(result.stopped).toBe(refusal);
  });

  test("a run component that cannot be built stops the pool: it waits for the running jobs and throws the build's error", async () => {
    const run = await buildingRun({ group: "all", every: true }, [BrokenSource]);
    const started: string[] = [];
    const ended: string[] = [];
    const failed: string[] = [];

    const running = new HarnessPool<string, string>(
      {
        run: async (job) => {
          started.push(job);

          if (job === "a") await run.ready(BrokenSource);

          await Bun.sleep(20);

          ended.push(job);

          return job;
        },
        failed: (job) => {
          failed.push(job);

          return job;
        },
        skipped: skippedText,
      },
      options({ parallel: 2, run }),
    ).run(["a", "b", "c", "d"]);

    await expect(running).rejects.toBe(BrokenSource.FAILURE);
    expect(started).toEqual(["a", "b"]);
    expect(ended).toEqual(["b"]);
    expect(failed).toEqual([]);
  });

  test("a pool in a run whose build failed before throws at once and runs no job", async () => {
    const run = await buildingRun({ group: "all", every: true }, [BrokenSource]);
    const started: string[] = [];

    await run.ready(BrokenSource).catch(() => undefined);

    const running = pool(
      async (job) => {
        started.push(job);

        return job;
      },
      { run },
    ).run(["a"]);

    await expect(running).rejects.toBe(BrokenSource.FAILURE);
    expect(started).toEqual([]);
  });

  test("without a run in its options the pool watches the open run", async () => {
    const run = await buildingRun({ group: "all", every: true }, [BrokenSource]);

    await run.ready(BrokenSource).catch(() => undefined);

    const { run: _named, ...unnamed } = options();

    const running = RunScope.enter(run, () =>
      new HarnessPool<string, string>(
        { run: async (job) => job, failed: (job) => job, skipped: skippedText },
        unnamed,
      ).run(["a"]),
    );

    await expect(running).rejects.toBe(BrokenSource.FAILURE);
  });

  test("the jobs run in the run of the options, not in the run that is open", async () => {
    const given = noRun();
    const open = noRun();
    const seen: unknown[] = [];

    const result = await RunScope.enter(open, () =>
      pool(
        async (job) => {
          seen.push(RunScope.find());

          await Bun.sleep(1);

          seen.push(RunScope.find());

          return job;
        },
        { run: given },
      ).run(["a", "b"]),
    );

    expect(result.results).toEqual(["a", "b"]);
    expect(seen).toHaveLength(4);
    expect(seen.every((run) => run === given)).toBe(true);
  });

  test("a change to the list of jobs during the run changes neither the jobs nor the results", async () => {
    const jobs = ["a", "b"];
    const started: string[] = [];

    const result = await pool(
      async (job) => {
        started.push(job);

        if (job === "a") jobs.push("c");

        return job;
      },
      { parallel: 1 },
    ).run(jobs);

    expect(started).toEqual(["a", "b"]);
    expect(result.results).toEqual(["a", "b"]);
  });

  test("a clock that reads NaN stops the pool with a RangeError before any job starts", async () => {
    const started: string[] = [];

    const running = pool(
      async (job) => {
        started.push(job);

        return job;
      },
      { deadline: 100, now: () => Number.NaN },
    ).run(["a", "b"]);

    await expect(running).rejects.toThrow(RangeError);
    expect(started).toEqual([]);
  });

  test("sums the usage a skipped job adds to its task", async () => {
    const result = await new HarnessPool<string, string>(
      {
        run: async (job) => job,
        failed: (job) => job,
        skipped: (job, why, task) => {
          task.usage.add([usage(task.index + 1)]);

          return skippedText(job, why);
        },
      },
      options({ deadline: 0 }),
    ).run(["a", "b"]);

    expect(result.results).toEqual(["a: late", "b: late"]);
    expect(result.usage.totals).toMatchObject({ inputTokens: 3, outputTokens: 2, calls: 2 });
  });

  test("an error of failed itself ends the pool after the running jobs and is thrown", async () => {
    const mapping = new Error("failed broke");
    const started: string[] = [];

    const running = new HarnessPool<string, string>(
      {
        run: async (job) => {
          started.push(job);

          await Bun.sleep(job === "a" ? 1 : 20);

          if (job === "a") throw new Error("a broke");

          return job;
        },
        failed: () => {
          throw mapping;
        },
        skipped: skippedText,
      },
      options({ parallel: 2 }),
    ).run(["a", "b", "c"]);

    await expect(running).rejects.toBe(mapping);
    expect(started).toEqual(["a", "b"]);
  });

  test("sums the usage every job adds to its task, also of a job that threw", async () => {
    const result = await pool(async (job, task) => {
      task.usage.add([usage(task.index + 1)]);

      if (job === "b") throw new Error("b broke");

      return job;
    }).run(["a", "b", "c"]);

    expect(result.usage.totals).toMatchObject({ inputTokens: 6, outputTokens: 3, calls: 3 });
  });

  test("runs a harness over its jobs and sums the usage of every harness run", async () => {
    const mock = mockClient([
      [{ text: "done" }, { input: 10 }],
      [{ text: '{"n":1}' }, { input: 20 }],
      [{ text: "done" }, { input: 30 }],
      [{ text: '{"n":2}' }, { input: 40 }],
    ]);

    const harness = new TestHarness();
    const run = noRun();

    const result = await new HarnessPool<string, number | undefined>(
      {
        run: async (job, task) => {
          const done = await harness.run(job, { llm: mock.client, run, limits: limits(), now: () => 0, log });

          task.usage.add(done.usage);

          return done.value?.n;
        },
        failed: () => undefined,
        skipped: () => undefined,
      },
      options({ parallel: 1, run }),
    ).run(["first", "second"]);

    expect(result.results).toEqual([1, 2]);
    expect(result.usage.totals).toMatchObject({ inputTokens: 100, calls: 4 });
  });

  test("an empty list of jobs gives no result and runs nothing", async () => {
    const result = await pool(async () => {
      throw new Error("no job runs");
    }).run([]);

    expect(result.results).toEqual([]);
    expect(result.usage.totals.calls).toBe(0);
  });

  test("refuses a parallel that is no whole number of at least 1 and a NaN deadline", () => {
    for (const parallel of [0, -1, 1.5, Number.NaN]) {
      expect(() => pool(async (job) => job, { parallel })).toThrow(RangeError);
    }

    expect(() => pool(async (job) => job, { deadline: Number.NaN })).toThrow(RangeError);
  });

  test("a pool runs once", async () => {
    const once = pool(async (job) => job);

    await once.run(["a"]);

    await expect(once.run(["a"])).rejects.toThrow("this pool has run; build a new pool for another list of jobs");
  });
});
