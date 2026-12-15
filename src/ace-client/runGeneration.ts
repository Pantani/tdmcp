import type { ToolExtra } from "../tools/types.js";
import type { Logger } from "../utils/logger.js";
import type { AceStepClient } from "./aceStepClient.js";
import { AceApiError, AceConnectionError, AceTimeoutError } from "./types.js";
import type { AceGenerateRequest, GenerateResult, JobStatus } from "./validators.js";

/**
 * The single generation driver shared by `generate_music`,
 * `generate_music_reactive` and `submit_music_job`: submit -> poll -> emit honest
 * progress -> honor client aborts -> decide sync-vs-job.
 *
 * What we report as progress is real elapsed wall-clock plus the server's own
 * job state; `total` is omitted (MCP-legal indeterminate progress) unless the
 * operator calibrated `TDMCP_ACE_RTF`. No fake percentages.
 */

/** Rough stand-in when the model picks the length, used only for the RTF estimate. */
export const UNSPECIFIED_DURATION_ASSUMPTION = 120;

export interface RunGenerationOptions {
  /** Per-call MCP context. Undefined on the CLI path -> progress + abort are no-ops. */
  extra?: ToolExtra;
  /** "auto" (estimate decides), "sync" (always block), "job" (always return a job_id). */
  mode: "auto" | "sync" | "job";
  /** TDMCP_ACE_SYNC_MAX_SECONDS. Estimates above this go async in "auto". */
  syncMaxSeconds: number;
  /**
   * TDMCP_ACE_RTF — wall-clock seconds of compute per second of audio at
   * `defaultSteps`. 0/undefined = UNCALIBRATED -> no estimate, no `total`, and
   * "auto" stays SYNC.
   */
  rtf?: number;
  /** TDMCP_ACE_DEFAULT_STEPS — the RTF calibration baseline. */
  defaultSteps: number;
  /** TDMCP_ACE_POLL_MS — poll + progress cadence. */
  pollMs: number;
  /** TDMCP_ACE_TIMEOUT_MS — how long a blocking generation may run. */
  timeoutMs: number;
  logger?: Logger;
  /** Injectable clock/sleep for deterministic tests. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export type RunGenerationOutcome =
  | { kind: "sync"; result: GenerateResult; elapsedSeconds: number; observedRtf?: number }
  | { kind: "job"; jobId: string; estimatedSeconds?: number };

/** Conservative estimator: `undefined` whenever RTF is uncalibrated. */
export function estimateSeconds(
  req: AceGenerateRequest,
  opts: { rtf?: number; defaultSteps: number },
): number | undefined {
  if (!opts.rtf || opts.rtf <= 0) return undefined;
  const audio = req.audio_duration ?? UNSPECIFIED_DURATION_ASSUMPTION;
  return audio * opts.rtf * stepScale(req, opts.defaultSteps);
}

/** Diffusion steps are ~linear in wall-clock, so scale the estimate by them. */
function stepScale(req: AceGenerateRequest, defaultSteps: number): number {
  const steps = req.inference_steps ?? defaultSteps;
  return defaultSteps > 0 ? steps / defaultSteps : 1;
}

export interface ProgressReporter {
  emit(progressSeconds: number, message: string): void;
}

const NOOP_REPORTER: ProgressReporter = { emit: () => {} };

/**
 * MCP `notifications/progress` emitter. Silent unless the client supplied a
 * `progressToken`. `progress` is elapsed seconds (real); `total` is the RTF
 * estimate and is OMITTED when uncalibrated. Notification failures are swallowed:
 * progress must never be able to fail a generation.
 */
export function progressReporter(
  extra: ToolExtra | undefined,
  total: number | undefined,
): ProgressReporter {
  const token = extra?._meta?.progressToken;
  if (extra === undefined || token === undefined) return NOOP_REPORTER;
  let last = -1;
  return {
    emit(progressSeconds: number, message: string) {
      // Never report 100% before the audio exists.
      const progress =
        total !== undefined ? Math.min(progressSeconds, total * 0.99) : progressSeconds;
      if (progress <= last) return; // MCP requires strictly increasing progress
      last = progress;
      void extra
        .sendNotification({
          method: "notifications/progress",
          params: {
            progressToken: token,
            progress,
            ...(total !== undefined ? { total } : {}),
            message,
          },
        })
        .catch(() => {});
    },
  };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Wall-clock per audio-second, normalized back to the `defaultSteps` baseline. */
function observedRtf(
  req: AceGenerateRequest,
  seconds: number,
  elapsedSeconds: number,
  defaultSteps: number,
): number | undefined {
  if (seconds <= 0 || elapsedSeconds <= 0) return undefined;
  const scale = stepScale(req, defaultSteps);
  if (scale <= 0) return undefined;
  return elapsedSeconds / seconds / scale;
}

/**
 * Throws `AceError` subclasses on transport/job failure — by design: every caller
 * wraps this in `guardAce()`, which turns them into friendly `isError` results.
 */
export async function runGeneration(
  client: AceStepClient,
  req: AceGenerateRequest,
  opts: RunGenerationOptions,
): Promise<RunGenerationOutcome> {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? defaultSleep;
  const est = estimateSeconds(req, opts);
  const wantJob =
    opts.mode === "job" || (opts.mode === "auto" && est !== undefined && est > opts.syncMaxSeconds);
  const started = now();
  const elapsed = () => (now() - started) / 1000;
  const reporter = progressReporter(opts.extra, est);

  const { job_id: jobId } = await client.submitGenerate(req);

  if (wantJob) {
    reporter.emit(0, `job ${jobId} submitted`);
    return { kind: "job", jobId, estimatedSeconds: est };
  }
  return pollToCompletion(client, req, jobId, opts, {
    reporter,
    elapsed,
    sleep,
    signal: opts.extra?.signal,
  });
}

interface PollDeps {
  reporter: ProgressReporter;
  elapsed: () => number;
  sleep: (ms: number) => Promise<void>;
  signal?: AbortSignal;
}

/**
 * Maps a terminal job status to an outcome (or throws on error).
 * Returns `undefined` while the job is still running, so the poll loop keeps going.
 */
function terminalOutcome(
  st: JobStatus,
  req: AceGenerateRequest,
  elapsedSeconds: number,
  defaultSteps: number,
): RunGenerationOutcome | undefined {
  if (st.status === "error") throw new AceApiError(st.error ?? "ACE-Step job failed.");
  if (st.status !== "done") return undefined;
  if (!st.wavPath) throw new AceApiError("ACE-Step job finished without an audio file.");
  // Upstream can omit the duration when the model chose the length; leave `seconds`
  // unset then rather than reporting a false 0 (`observedRtf` already guards on it).
  const seconds = st.seconds ?? req.audio_duration;
  const seed = st.seed ?? req.seed;
  return {
    kind: "sync",
    result: {
      wavPath: st.wavPath,
      ...(seconds !== undefined ? { seconds } : {}),
      ...(seed !== undefined ? { seed } : {}),
    },
    elapsedSeconds,
    observedRtf: observedRtf(req, seconds ?? 0, elapsedSeconds, defaultSteps),
  };
}

function statusMessage(st: JobStatus, elapsedSeconds: number): string {
  return `${st.stage ?? st.status} — ${Math.round(elapsedSeconds)}s elapsed`;
}

/**
 * Re-wraps a recoverable poll failure (timeout, API error, or dropped connection)
 * so its message names the submitted job id and the recovery path. Errors that
 * already name the job, and anything that isn't a recognized ACE error, pass
 * through unchanged.
 */
function withJobIdHint(err: unknown, jobId: string): unknown {
  const recoverable =
    err instanceof AceTimeoutError ||
    err instanceof AceApiError ||
    err instanceof AceConnectionError;
  if (!recoverable || err.message.includes(jobId)) return err;
  const hint = `${err.message} Job ${jobId} may still be running on the server; collect it with get_music_job {job_id:"${jobId}"}.`;
  if (err instanceof AceTimeoutError) return new AceTimeoutError(hint, { cause: err });
  if (err instanceof AceApiError) return new AceApiError(hint, { status: err.status, cause: err });
  return new AceConnectionError(hint, { cause: err });
}

/**
 * Polls one job, but makes sure a `getJob` transport failure (a `/query_result`
 * timeout, a dropped connection, or an error response) carries the submitted job
 * id and the recovery path. Without this the caller sees generic failure text
 * after a successful submit, cannot resume with `get_music_job`, and a retry
 * submits a second job. The `signal` aborts the query + audio download in flight.
 */
async function pollJob(
  client: AceStepClient,
  jobId: string,
  signal: AbortSignal | undefined,
): Promise<JobStatus> {
  try {
    return await client.getJob(jobId, signal);
  } catch (err) {
    throw withJobIdHint(err, jobId);
  }
}

/**
 * ACE-Step 1.5 has no cancel route, so a client abort or the elapsed-vs-timeout
 * deadline only stops the WAITING: the job keeps generating on the server and can
 * still be collected with `get_music_job`. Both errors say so and name the job.
 * Checked at the top of every poll, after any in-flight failure, and once more
 * after a terminal result lands — so a `done` that arrives post-cancel is refused.
 */
function stopIfAsked(jobId: string, opts: RunGenerationOptions, deps: PollDeps): void {
  if (deps.signal?.aborted) {
    throw new AceApiError(
      `Stopped waiting: the client cancelled. ACE-Step has no cancel API, so job ${jobId} keeps running on the server; collect it later with get_music_job.`,
    );
  }
  if (deps.elapsed() * 1000 > opts.timeoutMs) {
    throw new AceTimeoutError(
      `Stopped waiting after ${opts.timeoutMs}ms (TDMCP_ACE_TIMEOUT_MS). Job ${jobId} keeps running on the server; collect it later with get_music_job.`,
    );
  }
}

/**
 * One poll. If the in-flight `getJob` (query + audio download) is aborted by the
 * client signal or runs past the deadline, surface the honest "job keeps running"
 * message rather than a raw transport error; any other failure keeps the job-id
 * recovery hint `pollJob` already attached.
 */
async function pollOnce(
  client: AceStepClient,
  jobId: string,
  opts: RunGenerationOptions,
  deps: PollDeps,
): Promise<JobStatus> {
  try {
    return await pollJob(client, jobId, deps.signal);
  } catch (err) {
    stopIfAsked(jobId, opts, deps);
    throw err;
  }
}

/**
 * Waits one poll interval but resolves EARLY (never rejects) the moment the client
 * signal aborts, so the loop re-checks instead of sleeping out the whole interval.
 * Races the injected `sleep` seam, which keeps tests deterministic.
 */
function interruptibleSleep(
  ms: number,
  signal: AbortSignal | undefined,
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  const base = sleep(ms);
  if (!signal) return base;
  return new Promise<void>((resolve) => {
    const onAbort = () => resolve();
    signal.addEventListener("abort", onAbort, { once: true });
    void base.finally(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    });
  });
}

/** Submit-then-poll loop; cancellation/deadline handling lives in `stopIfAsked`. */
async function pollToCompletion(
  client: AceStepClient,
  req: AceGenerateRequest,
  jobId: string,
  opts: RunGenerationOptions,
  deps: PollDeps,
): Promise<RunGenerationOutcome> {
  for (;;) {
    stopIfAsked(jobId, opts, deps);
    const st = await pollOnce(client, jobId, opts, deps);
    const elapsedSeconds = deps.elapsed();
    deps.reporter.emit(elapsedSeconds, statusMessage(st, elapsedSeconds));
    const outcome = terminalOutcome(st, req, elapsedSeconds, opts.defaultSteps);
    if (outcome) {
      // A terminal result that landed AFTER the client cancelled (or the deadline
      // passed) must not be accepted as success — re-check before returning sync.
      stopIfAsked(jobId, opts, deps);
      return outcome;
    }
    await interruptibleSleep(opts.pollMs, deps.signal, deps.sleep);
  }
}
