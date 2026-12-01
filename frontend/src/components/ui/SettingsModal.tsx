import { useEffect, useState } from "react";
import { ArrowUp, LoaderCircle, Save, X } from "lucide-react";
import {
  ApiError,
  getProviderSettings,
  updateProviderSettings,
  type ProviderSettingsResponse,
  type ProviderSettingsUpdate,
} from "../../lib/api";

interface SettingsModalProps {
  onClose: () => void;
}

type SearchProviderId = "bing" | "ddgs";
type RetrievalProviderId = "scrapling" | "playwright";
type ProviderId = "ollama" | SearchProviderId | RetrievalProviderId;

function toUpdate(settings: ProviderSettingsResponse): ProviderSettingsUpdate {
  return {
    ollama_enabled: settings.ollama.enabled,
    bing_enabled: settings.bing.enabled,
    bing_scrapling_enabled: settings.bing.scrapling_enabled,
    bing_browser_fallback_enabled: settings.bing.browser_fallback_enabled,
    ddgs_enabled: settings.ddgs.enabled,
    scrapling_enabled: settings.scrapling.enabled,
    playwright_enabled: settings.playwright.enabled,
    search_order: [settings.search.primary_id, ...settings.search.fallback_ids],
    retrieval_order: [settings.retrieval.primary_id, ...settings.retrieval.fallback_ids],
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return "Provider settings could not be loaded or saved.";
}

interface ToggleProps {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}

function Toggle({ label, checked, disabled, onChange }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? "border-accent/60 bg-accent/30" : "border-hairline bg-raised"
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-4 w-4 rounded-full bg-ink shadow-sm transition-transform ${
          checked ? "translate-x-5" : "translate-x-1"
        }`}
      />
    </button>
  );
}

interface ProviderCardProps {
  id: ProviderId;
  name: string;
  description: string;
  enabled: boolean;
  disabled: boolean;
  orderLabel?: string;
  canMakePrimary?: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onMakePrimary?: () => void;
  children?: React.ReactNode;
}

function ProviderCard({
  id,
  name,
  description,
  enabled,
  disabled,
  orderLabel,
  canMakePrimary,
  onEnabledChange,
  onMakePrimary,
  children,
}: ProviderCardProps) {
  return (
    <section className="rounded-xl border border-hairline bg-abyss/50 p-3.5" aria-labelledby={`${id}-title`}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 id={`${id}-title`} className="text-sm font-semibold text-ink">{name}</h4>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
              enabled ? "border-accent/25 bg-accent/10 text-accent" : "border-hairline bg-raised/50 text-faint"
            }`}>
              {enabled ? "Enabled" : "Disabled"}
            </span>
            {orderLabel && (
              <span className="rounded-full border border-hairline bg-raised/50 px-2 py-0.5 text-[10px] text-muted">
                {orderLabel}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-faint">{description}</p>
          {children}
        </div>
        <Toggle label={`Enable ${name}`} checked={enabled} disabled={disabled} onChange={onEnabledChange} />
      </div>
      {canMakePrimary && onMakePrimary && (
        <button
          type="button"
          onClick={onMakePrimary}
          disabled={!enabled || disabled}
          className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-hairline px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:border-accent/40 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ArrowUp size={12} /> Make primary
        </button>
      )}
    </section>
  );
}

export function SettingsModal({ onClose }: SettingsModalProps) {
  const [saved, setSaved] = useState<ProviderSettingsResponse | null>(null);
  const [draft, setDraft] = useState<ProviderSettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function loadSettings(signal?: AbortSignal) {
    setLoading(true);
    setError(null);
    try {
      const response = await getProviderSettings({ signal });
      setSaved(response);
      setDraft(response);
    } catch (reason: unknown) {
      if (!(reason instanceof ApiError && reason.code === "aborted")) {
        setError(errorMessage(reason));
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void loadSettings(controller.signal);
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      controller.abort();
      window.removeEventListener("keydown", handleKeyDown);
    };
    // Settings are loaded once when this dialog mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isDirty = Boolean(saved && draft &&
    JSON.stringify(toUpdate(saved)) !== JSON.stringify(toUpdate(draft)));
  const controlsDisabled = loading || saving || !draft;

  function setProviderEnabled(id: ProviderId, enabled: boolean) {
    if (!draft) return;
    setError(null);
    setNotice(null);
    const next: ProviderSettingsResponse = {
      ...draft,
      ollama: { ...draft.ollama },
      bing: { ...draft.bing },
      ddgs: { ...draft.ddgs },
      scrapling: { ...draft.scrapling },
      playwright: { ...draft.playwright },
      search: { ...draft.search, fallback_ids: [...draft.search.fallback_ids] },
      retrieval: { ...draft.retrieval, fallback_ids: [...draft.retrieval.fallback_ids] },
    };

    if (id === "bing" && enabled && !next.bing.scrapling_enabled && !next.bing.browser_fallback_enabled) {
      setError("Enable at least one Bing search method before enabling Bing.");
      return;
    }
    if (id === "ollama") next.ollama.enabled = enabled;
    if (id === "bing") next.bing.enabled = enabled;
    if (id === "ddgs") next.ddgs.enabled = enabled;
    if (id === "scrapling") next.scrapling.enabled = enabled;
    if (id === "playwright") next.playwright.enabled = enabled;

    if (id === "bing" || id === "ddgs") {
      const availability: Record<SearchProviderId, boolean> = {
        bing: next.bing.enabled,
        ddgs: next.ddgs.enabled,
      };
      const nextOrder = [next.search.primary_id, ...next.search.fallback_ids];
      if (!enabled && nextOrder[0] === id) {
        const replacement = nextOrder.find((provider) => provider !== id && availability[provider]);
        if (!replacement) {
          setError("Keep at least one search provider enabled and selected as primary.");
          return;
        }
        next.search = {
          primary_id: replacement,
          fallback_ids: nextOrder.filter((provider): provider is SearchProviderId => provider !== replacement),
        };
      }
    }

    if (id === "scrapling" || id === "playwright") {
      const availability: Record<RetrievalProviderId, boolean> = {
        scrapling: next.scrapling.enabled,
        playwright: next.playwright.enabled,
      };
      const nextOrder = [next.retrieval.primary_id, ...next.retrieval.fallback_ids];
      if (!enabled && nextOrder[0] === id) {
        const replacement = nextOrder.find((provider) => provider !== id && availability[provider]);
        if (!replacement) {
          setError("Keep at least one webpage retrieval provider enabled and selected as primary.");
          return;
        }
        next.retrieval = {
          primary_id: replacement,
          fallback_ids: nextOrder.filter((provider): provider is RetrievalProviderId => provider !== replacement),
        };
      }
    }

    setDraft(next);
  }

  function setBingTransport(key: "scrapling_enabled" | "browser_fallback_enabled", enabled: boolean) {
    if (!draft) return;
    const nextBing = { ...draft.bing, [key]: enabled };
    if (nextBing.enabled && !nextBing.scrapling_enabled && !nextBing.browser_fallback_enabled) {
      setError("Bing needs at least one search method enabled.");
      return;
    }
    setDraft({ ...draft, bing: nextBing });
    setError(null);
    setNotice(null);
  }

  function makePrimary(role: "search" | "retrieval", id: SearchProviderId | RetrievalProviderId) {
    if (!draft) return;
    setError(null);
    setNotice(null);
    if (role === "search") {
      const order = [draft.search.primary_id, ...draft.search.fallback_ids] as SearchProviderId[];
      setDraft({
        ...draft,
        search: { primary_id: id as SearchProviderId, fallback_ids: order.filter((item) => item !== id) },
      });
    } else {
      const order = [draft.retrieval.primary_id, ...draft.retrieval.fallback_ids] as RetrievalProviderId[];
      setDraft({
        ...draft,
        retrieval: { primary_id: id as RetrievalProviderId, fallback_ids: order.filter((item) => item !== id) },
      });
    }
  }

  async function saveSettings() {
    if (!draft || !isDirty || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const response = await updateProviderSettings(toUpdate(draft));
      setSaved(response);
      setDraft(response);
      setNotice("Provider settings saved.");
    } catch (reason: unknown) {
      setError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  }

  function close() {
    if (saving) return;
    onClose();
  }

  const searchOrder = draft ? [draft.search.primary_id, ...draft.search.fallback_ids] : [];
  const retrievalOrder = draft ? [draft.retrieval.primary_id, ...draft.retrieval.fallback_ids] : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={close}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Provider settings"
        className="flex max-h-[min(90vh,52rem)] w-[620px] max-w-full flex-col overflow-hidden rounded-2xl border border-hairline bg-surface shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-4 border-b border-hairline px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-ink">Settings</h2>
            <p className="mt-1 text-xs text-faint">Manage the local providers TIA uses for answers and web evidence.</p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close settings"
            disabled={saving}
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {loading && (
            <div role="status" className="space-y-3 py-2" aria-label="Loading provider settings">
              <div className="h-4 w-36 animate-pulse rounded bg-raised" />
              <div className="h-20 animate-pulse rounded-xl bg-raised/70" />
              <div className="h-4 w-28 animate-pulse rounded bg-raised" />
              <div className="h-24 animate-pulse rounded-xl bg-raised/70" />
            </div>
          )}

          {!loading && error && !draft && (
            <div className="rounded-lg border border-rose-400/30 bg-rose-400/5 p-3" role="alert">
              <p className="text-sm text-ink">{error}</p>
              <button
                type="button"
                onClick={() => void loadSettings()}
                className="mt-2 rounded-md border border-hairline px-3 py-1.5 text-xs font-medium text-muted hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Try again
              </button>
            </div>
          )}

          {!loading && draft && (
            <>
              <section aria-labelledby="ai-provider-heading" className="space-y-2.5">
                <div>
                  <h3 id="ai-provider-heading" className="text-xs font-semibold tracking-wider text-faint uppercase">AI model</h3>
                  <p className="mt-1 text-xs text-faint">Local response generation.</p>
                </div>
                <ProviderCard
                  id="ollama"
                  name="Ollama"
                  description="Runs the selected local model on this computer. Turning it off pauses chat responses."
                  enabled={draft.ollama.enabled}
                  disabled={controlsDisabled}
                  onEnabledChange={(enabled) => setProviderEnabled("ollama", enabled)}
                >
                  <dl className="mt-3 grid gap-1.5 text-[11px] sm:grid-cols-2">
                    <div><dt className="inline text-faint">Model: </dt><dd className="inline text-muted">{draft.ollama.model}</dd></div>
                    <div><dt className="inline text-faint">Endpoint: </dt><dd className="inline break-all text-muted">{draft.ollama.endpoint}</dd></div>
                  </dl>
                </ProviderCard>
              </section>

              <section aria-labelledby="search-provider-heading" className="space-y-2.5">
                <div>
                  <h3 id="search-provider-heading" className="text-xs font-semibold tracking-wider text-faint uppercase">Search providers</h3>
                  <p className="mt-1 text-xs text-faint">Search discovery providers run in the order shown.</p>
                </div>
                <ProviderCard
                  id="bing"
                  name="Bing"
                  description="Primary web discovery provider."
                  enabled={draft.bing.enabled}
                  disabled={controlsDisabled}
                  orderLabel={searchOrder[0] === "bing" ? "Primary" : "Fallback"}
                  canMakePrimary={searchOrder[0] !== "bing"}
                  onEnabledChange={(enabled) => setProviderEnabled("bing", enabled)}
                  onMakePrimary={() => makePrimary("search", "bing")}
                >
                  <div className="mt-3 space-y-2 border-t border-hairline pt-3">
                    <p className="text-[11px] font-medium text-muted">Bing search methods</p>
                    <div className="flex items-center justify-between gap-4 text-xs text-faint">
                      <span>Scrapling request first</span>
                      <Toggle
                        label="Use Scrapling for Bing search"
                        checked={draft.bing.scrapling_enabled}
                        disabled={controlsDisabled}
                        onChange={(enabled) => setBingTransport("scrapling_enabled", enabled)}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-4 text-xs text-faint">
                      <span>Playwright browser fallback</span>
                      <Toggle
                        label="Use Playwright browser fallback for Bing search"
                        checked={draft.bing.browser_fallback_enabled}
                        disabled={controlsDisabled}
                        onChange={(enabled) => setBingTransport("browser_fallback_enabled", enabled)}
                      />
                    </div>
                  </div>
                </ProviderCard>
                <ProviderCard
                  id="ddgs"
                  name="DDGS"
                  description="Search fallback when Bing has no usable results."
                  enabled={draft.ddgs.enabled}
                  disabled={controlsDisabled}
                  orderLabel={searchOrder[0] === "ddgs" ? "Primary" : "Fallback"}
                  canMakePrimary={searchOrder[0] !== "ddgs"}
                  onEnabledChange={(enabled) => setProviderEnabled("ddgs", enabled)}
                  onMakePrimary={() => makePrimary("search", "ddgs")}
                />
              </section>

              <section aria-labelledby="retrieval-provider-heading" className="space-y-2.5">
                <div>
                  <h3 id="retrieval-provider-heading" className="text-xs font-semibold tracking-wider text-faint uppercase">Webpage retrieval</h3>
                  <p className="mt-1 text-xs text-faint">Extracts bounded page evidence after search results are found.</p>
                </div>
                <ProviderCard
                  id="scrapling"
                  name="Scrapling"
                  description="Primary page retrieval method."
                  enabled={draft.scrapling.enabled}
                  disabled={controlsDisabled}
                  orderLabel={retrievalOrder[0] === "scrapling" ? "Primary" : "Fallback"}
                  canMakePrimary={retrievalOrder[0] !== "scrapling"}
                  onEnabledChange={(enabled) => setProviderEnabled("scrapling", enabled)}
                  onMakePrimary={() => makePrimary("retrieval", "scrapling")}
                />
                <ProviderCard
                  id="playwright"
                  name="Playwright"
                  description="Browser fallback for page retrieval when Scrapling cannot provide usable content. This switch is independent of Bing's browser fallback."
                  enabled={draft.playwright.enabled}
                  disabled={controlsDisabled}
                  orderLabel={retrievalOrder[0] === "playwright" ? "Primary" : "Fallback"}
                  canMakePrimary={retrievalOrder[0] !== "playwright"}
                  onEnabledChange={(enabled) => setProviderEnabled("playwright", enabled)}
                  onMakePrimary={() => makePrimary("retrieval", "playwright")}
                />
              </section>
            </>
          )}

          {error && draft && <p role="alert" className="rounded-lg border border-rose-400/30 bg-rose-400/5 px-3 py-2 text-xs text-ink">{error}</p>}
          {notice && <p role="status" className="text-xs text-accent">{notice}</p>}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-5 py-3">
          <p className="text-[11px] text-faint">Settings are stored locally by the TIA backend.</p>
          <button
            type="button"
            onClick={() => void saveSettings()}
            disabled={controlsDisabled || !isDirty}
            className="inline-flex items-center gap-2 rounded-lg border border-accent/35 bg-accent/10 px-3 py-2 text-xs font-semibold text-accent transition-colors hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:border-hairline disabled:bg-raised/50 disabled:text-faint"
          >
            {saving ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}
            {saving ? "Saving…" : "Save changes"}
          </button>
        </footer>
      </div>
    </div>
  );
}
