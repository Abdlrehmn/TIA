import { TIACore } from "../core/TIACore";

const CHIPS = [
  "Text chat · now",
  "Voice · soon",
  "Local AI · soon",
  "Automation · soon",
];

/** Shown in the conversation area when the active chat has no messages. */
export function WelcomeMessage() {
  return (
    <div className="flex w-full flex-col items-center justify-center px-6 py-8 text-center sm:px-8">
      <TIACore state="idle" size="clamp(280px, min(38vw, 54vh), 400px)" label="TIA Core" />
      <h1 className="mt-3 text-2xl font-bold text-ink">Welcome to TIA</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
        Your local-first desktop assistant. I'm being built to understand
        English and Roman Urdu — text chat works today, and voice, a local AI
        brain and automation arrive phase by phase.
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {CHIPS.map((chip) => (
          <span
            key={chip}
            className="rounded-full border border-hairline bg-raised/60 px-3 py-1 text-xs text-muted"
          >
            {chip}
          </span>
        ))}
      </div>
      <p className="mt-4 text-xs text-faint">
        Everything runs on your computer. No cloud. No telemetry.
      </p>
    </div>
  );
}
