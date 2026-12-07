import { formatTime } from "../../lib/time";
import { TIACore } from "../core/TIACore";

interface AssistantLoadingSkeletonProps {
  createdAt: number;
}

/** Placeholder for the pending assistant turn until its first text delta arrives. */
export function AssistantLoadingSkeleton({ createdAt }: AssistantLoadingSkeletonProps) {
  return (
    <div className="flex w-full justify-start gap-3" role="status" aria-label="TIA is preparing a response">
      <TIACore state="thinking" size={28} className="mt-1" decorative />
      <div className="w-[min(70%,32rem)] rounded-2xl border border-hairline bg-surface px-4 py-3">
        <span className="sr-only">TIA is preparing a response</span>
        <div aria-hidden="true" className="space-y-2.5 py-1">
          <div className="h-2.5 w-[88%] animate-pulse rounded-full bg-raised" />
          <div className="h-2.5 w-[72%] animate-pulse rounded-full bg-raised [animation-delay:120ms]" />
          <div className="h-2.5 w-[48%] animate-pulse rounded-full bg-raised [animation-delay:240ms]" />
        </div>
        <p className="mt-2 text-[10px] text-faint">{formatTime(createdAt)}</p>
      </div>
    </div>
  );
}
