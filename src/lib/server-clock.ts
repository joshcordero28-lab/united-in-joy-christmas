/**
 * Client clock correction for voting countdowns.
 * Remaining time is always deadline minus estimated server time.
 * Device Date.now() is not the authority: a monotonic clock measures elapsed
 * time after the snapshot, and the server timestamp sets the offset.
 */

export type ClockSample = {
  /** serverNow minus the client clock at response receipt, after RTT compensation. */
  offsetMs: number;
  /** Date.now() when the response arrived. */
  receivedAtMs: number;
  /** performance.now() when the response arrived. */
  receivedPerf: number;
  rttMs: number;
};

export function clockOffsetMs(args: {
  serverNowMs: number;
  requestStartedPerf: number;
  responseReceivedPerf: number;
  responseReceivedAtMs: number;
}): ClockSample {
  const rttMs = Math.max(0, args.responseReceivedPerf - args.requestStartedPerf);
  // serverNow is stamped while the response is built, before it travels back.
  // Half the round trip estimates the server time at receipt.
  const estimatedServerAtReceipt = args.serverNowMs + rttMs / 2;
  return {
    offsetMs: estimatedServerAtReceipt - args.responseReceivedAtMs,
    receivedAtMs: args.responseReceivedAtMs,
    receivedPerf: args.responseReceivedPerf,
    rttMs,
  };
}

/** Estimated server time, using monotonic elapsed time since the sample. */
export function estimatedServerNowMs(
  sample: ClockSample,
  perfNow: number,
): number {
  const elapsed = Math.max(0, perfNow - sample.receivedPerf);
  return sample.receivedAtMs + elapsed + sample.offsetMs;
}

export function remainingUntilDeadlineMs(
  closesAtMs: number | null,
  serverNowMs: number,
): number {
  if (closesAtMs == null || !Number.isFinite(closesAtMs)) return 0;
  return Math.max(0, closesAtMs - serverNowMs);
}

/**
 * True when the wall clock jumped relative to the monotonic clock.
 * Sleep, manual clock changes, and large NTP steps show up here.
 */
export function wallClockDrifted(
  sample: ClockSample,
  nowMs: number,
  perfNow: number,
  thresholdMs = 2000,
): boolean {
  const wallElapsed = nowMs - sample.receivedAtMs;
  const monoElapsed = perfNow - sample.receivedPerf;
  return Math.abs(wallElapsed - monoElapsed) > thresholdMs;
}
