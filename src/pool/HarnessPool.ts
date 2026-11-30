import { UsageTally } from "../budget/UsageTally.ts";
import type { Run } from "../run/Run.ts";
import { RunScope } from "../run/RunScope.ts";
import type { RunFailure } from "../run/types/run.ts";
import type { PoolOptions, PoolRun, PoolSkip, PoolTask, PoolWork } from "./types/pool.ts";

/**
 * Runs one piece of work, such as a harness call, over a list of jobs: at most `parallel` jobs at a time, each started
 * only before the one shared `deadline`. A pool is a value object for one list of jobs: build it with `new` where the
 * jobs are known, inside the flow step, and call `run` once. It keeps that list's state, so a singleton keeps no pool
 * in a field.
 *
 * Every job gets exactly one result, and the results keep the order of the jobs, whatever order the jobs end in:
 * - a job whose run gives a result has that result;
 * - a job whose run throws gets the result of `failed`, and the other jobs go on;
 * - a job not started before the deadline gets the result of `skipped` with `{ kind: "deadline" }`;
 * - after the stop probe of the options gave an error, every job not yet started gets the result of `skipped` with
 *   `{ kind: "stopped", error }`, and `stopped` of the pool's run holds that error. The pool does not throw then: what
 *   the stop means for the command is the caller's to say.
 *
 * The jobs run in the run of the options, or the open run: the pool enters that run for every job, so a job's
 * `@RunValue` and `@Use` fields read it whatever run is open where `run` is called.
 *
 * Each job adds the usage of its model calls to the tally of its task, and the pool sums all of them into `usage`,
 * those of a job that threw and those a `skipped` added included.
 *
 * A run component that cannot be built ends the whole run, as it ends a harness run and a workflow: the run of the
 * options, or the open run, keeps the build's error as its `failure`. Once the pool sees it, before a job starts or
 * when one ends, it starts no further job, asks no `failed` for the job whose run threw then, waits for the jobs that
 * are running and throws the build's error as it is. A pool that starts in a failed run throws at once and runs no job.
 *
 * An error thrown by `failed` or `skipped` themselves stops the pool in the same way: no further job starts, the
 * running ones end, and `run` throws that error. So does a clock that reads `NaN` when a job would start: `run` throws a
 * `RangeError`.
 */
export class HarnessPool<Job, Result> {
  private readonly work: PoolWork<Job, Result>;
  private readonly options: PoolOptions;
  private readonly runIn: Run | undefined;
  private readonly results: (Result | undefined)[] = [];
  private readonly tally = new UsageTally();
  private jobs: readonly Job[] | undefined;
  private next = 0;
  private stopError: Error | undefined;
  private thrown: RunFailure | undefined;

  public constructor(work: PoolWork<Job, Result>, options: PoolOptions) {
    if (!Number.isInteger(options.parallel) || options.parallel < 1) {
      throw new RangeError(`a pool runs at least 1 job at a time, in whole jobs, not ${options.parallel}`);
    }

    if (Number.isNaN(options.deadline)) throw new RangeError("the deadline of a pool is a number, not NaN");

    this.work = work;
    this.options = options;
    this.runIn = options.run ?? RunScope.find();
  }

  /**
   * Runs every job of `jobs` and gives their results in their order; a pool runs once. It takes a copy of `jobs`, so a
   * change to the list while the pool runs changes neither the jobs nor the results.
   */
  public async run(jobs: readonly Job[]): Promise<PoolRun<Result>> {
    if (this.jobs !== undefined) throw new Error("this pool has run; build a new pool for another list of jobs");

    const list = [...jobs];

    this.jobs = list;
    this.runIn?.throwFailure();

    const workers = Math.min(this.options.parallel, list.length);
    const runIn = this.runIn;

    await (runIn === undefined ? this.start(workers) : RunScope.enter(runIn, () => this.start(workers)));

    this.runIn?.throwFailure();

    if (this.thrown !== undefined) throw this.thrown.error;

    return { results: this.complete(list), usage: this.tally, stopped: this.stopError };
  }

  private async start(workers: number): Promise<void> {
    await Promise.all(Array.from({ length: workers }, () => this.worker()));
  }

  private halted(): boolean {
    return this.thrown !== undefined || this.runIn?.failure !== undefined;
  }

  private async worker(): Promise<void> {
    const jobs = this.jobs ?? [];

    while (this.next < jobs.length && !this.halted()) {
      const index = this.next;

      this.next++;

      try {
        await this.one(jobs[index] as Job, { index, usage: new UsageTally() });
      } catch (error) {
        this.thrown ??= { error };
      }
    }
  }

  private async one(job: Job, task: PoolTask): Promise<void> {
    try {
      await this.settle(job, task);
    } finally {
      this.tally.add(task.usage.calls);
    }
  }

  private async settle(job: Job, task: PoolTask): Promise<void> {
    const { index } = task;
    const skip = this.skip();

    if (skip !== undefined) {
      this.results[index] = this.work.skipped(job, skip, task);

      return;
    }

    try {
      this.results[index] = await this.work.run(job, task);
    } catch (error) {
      if (this.runIn?.failure !== undefined) return;

      this.results[index] = this.work.failed(job, error, task);
    }
  }

  private skip(): PoolSkip | undefined {
    this.stopError ??= this.options.stop?.();

    if (this.stopError !== undefined) return { kind: "stopped", error: this.stopError };

    const now = this.options.now();

    if (Number.isNaN(now)) throw new RangeError("the clock of a pool read NaN; a job starts only before the deadline");

    return now >= this.options.deadline ? { kind: "deadline" } : undefined;
  }

  private complete(jobs: readonly Job[]): readonly Result[] {
    return jobs.map((_job, index) => {
      if (!(index in this.results)) throw new Error(`the pool has no result for job ${index}`);

      return this.results[index] as Result;
    });
  }
}
