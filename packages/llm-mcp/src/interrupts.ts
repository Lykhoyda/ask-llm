import { constants } from "node:os";

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

export interface InterruptWatch {
  signal: AbortSignal;
  /** Exit status a shell expects after the interrupt (128 + signal number), or undefined when none arrived. */
  exitCode(): number | undefined;
  dispose(): void;
}

/**
 * Turns Ctrl+C, SIGTERM and SIGHUP into an abort of the provider call. Providers that run in their own process
 * group (agy, ADR-216) no longer receive the terminal's Ctrl+C, so the CLI must cancel them and wait for their
 * cleanup instead of exiting and leaving them running. Later signals are absorbed: the cleanup is bounded (TERM,
 * then KILL about a second later), and exiting during it would leave a helper that ignores TERM running.
 */
export function watchInterrupts(): InterruptWatch {
  const controller = new AbortController();
  let received: NodeJS.Signals | undefined;

  const onSignal = (signal: NodeJS.Signals) => {
    if (received) return;
    received = signal;
    controller.abort(new Error(`Interrupted by ${signal}`));
  };
  const dispose = () => {
    for (const signal of SIGNALS) process.off(signal, onSignal);
  };
  for (const signal of SIGNALS) process.on(signal, onSignal);

  return {
    signal: controller.signal,
    exitCode: () => (received ? 128 + constants.signals[received] : undefined),
    dispose,
  };
}
