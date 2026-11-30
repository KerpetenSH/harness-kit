import type { UsageTally } from "../../budget/UsageTally.ts";
import type { Run } from "../../run/Run.ts";

/** How a `HarnessPool` runs its jobs. */
export interface PoolOptions {
  /** The most jobs that run at the same time: a whole number of at least 1. */
  readonly parallel: number;
  /**
   * The one deadline of every job, on the clock of `now`: a job starts only while `now()` is before it. A job that
   * started in time runs to its end; the pool does not stop it, so the harness of each job gets the same deadline in
   * its own limits.
   */
  readonly deadline: number;
  /** The clock of the deadline. A reading of `NaN` stops the pool: `run` throws a `RangeError`. */
  readonly now: () => number;
  /**
   * The run the jobs run in: the pool enters it for every job, and its build failure stops the pool. Left out, the run
   * that is open when the pool is built, if any.
   */
  readonly run?: Run;
  /**
   * Asked before each job starts. An error stops the pool: no further job starts, and each job left gets the skipped
   * result `{ kind: "stopped", error }`. Give it when something outside the run can end every later job at once, such
   * as a model provider that refuses every further request.
   */
  readonly stop?: () => Error | undefined;
}

/** What the pool gives the work of one job. */
export interface PoolTask {
  /** The place of the job in the list, from 0. */
  readonly index: number;
  /**
   * The usage of the job's model calls: the job, or `skipped` for a job not started, adds its calls here, and the pool
   * adds them to its total when the job ends or is passed over, also when the job threw.
   */
  readonly usage: UsageTally;
}

/** Why a job was not started: the deadline had come, or the pool stopped with the error of its stop probe. */
export type PoolSkip = { readonly kind: "deadline" } | { readonly kind: "stopped"; readonly error: Error };

/**
 * The work of a pool on each job. Each method gives the result of the job; the pool calls one of them per job, at the
 * moment the job ends or is passed over, so what they log comes in the order things happen.
 */
export interface PoolWork<Job, Result> {
  /** Runs one job, such as one harness call. */
  run(job: Job, task: PoolTask): Promise<Result>;
  /** The result of a job whose run threw; the other jobs go on. Not asked when the run of the pool failed. */
  failed(job: Job, error: unknown, task: PoolTask): Result;
  /** The result of a job the pool did not start. */
  skipped(job: Job, why: PoolSkip, task: PoolTask): Result;
}

/** What a pool gives back: a result for every job, in the order of the jobs, and the usage of all of them. */
export interface PoolRun<Result> {
  readonly results: readonly Result[];
  readonly usage: UsageTally;
  /** The error of the stop probe that stopped the pool, or `undefined` when it did not stop. */
  readonly stopped: Error | undefined;
}
