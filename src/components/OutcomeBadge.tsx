import { resolveSignalOutcome, type OutcomeSignal } from "@/lib/signalOutcome";

export default function OutcomeBadge({
  signal,
  large = false,
}: {
  signal: OutcomeSignal;
  large?: boolean;
}) {
  const outcome = resolveSignalOutcome(signal);
  return (
    <span className={`${outcome.className}${large ? " outcome-badge-lg" : ""}`} title={outcome.label}>
      {outcome.label}
    </span>
  );
}
