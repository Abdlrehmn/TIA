import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Check, LoaderCircle, RefreshCw, Save, X } from "lucide-react";
import {
  ApiError,
  checkProviderStatuses,
  getOllamaModels,
  getProviderSettings,
  updateProviderSettings,
  type ProviderAvailabilityState,
  type ProviderSettingsResponse,
  type ProviderSettingsUpdate,
} from "../../lib/api";
import { Badge, type BadgeTone } from "./Badge";
import { Button } from "./Button";
import { Card } from "./Card";
import { IconButton } from "./IconButton";
import { Toggle } from "./Toggle";

interface SettingsModalProps {
  onClose: () => void;
}

type SearchProviderId = "ddgs";
type RetrievalProviderId = "scrapling" | "playwright";
type ProviderId = SearchProviderId | RetrievalProviderId;

function toUpdate(settings: ProviderSettingsResponse): ProviderSettingsUpdate {
  return {
    ollama_enabled: settings.ollama.enabled,
    ollama_model: settings.ollama.model,
    ddgs_enabled: settings.ddgs.enabled,
    scrapling_enabled: settings.scrapling.enabled,
    playwright_enabled: settings.playwright.enabled,
    search_order: [settings.search.primary_id, ...settings.search.fallback_ids],
    retrieval_order: [settings.retrieval.primary_id, ...settings.retrieval.fallback_ids],
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "network" || error.code === "timeout") return "TIA could not reach its local backend. Check that TIA is running and try again.";
    if (error.code === "auth_unavailable") return "The authenticated TIA session is unavailable. Restart TIA and try again.";
    if (error.code === "http" && error.status === 503) return "The local Ollama service is unavailable.";
    if (error.code === "http" && error.status === 422) return "The backend rejected these settings. Review the selections and try again.";
    return error.message;
  }
  return "Provider settings could not be loaded or saved.";
}

function AvailabilityBadge({ state, checking = false }: { state: ProviderAvailabilityState; checking?: boolean }) {
  const label = checking
    ? "Checking"
    : state === "available"
      ? "Online"
      : state === "unavailable"
        ? "Offline"
        : state === "degraded"
          ? "Degraded"
          : "Not checked";
  const tone: BadgeTone = state === "available"
    ? "success"
    : state === "unavailable"
      ? "error"
      : state === "degraded"
        ? "warning"
        : "neutral";
  return (
    <Badge tone={tone}>
      {checking && <LoaderCircle size={10} className="animate-spin" aria-hidden="true" />}
      {label}
    </Badge>
  );
}

interface ProviderCardProps {
  id: ProviderId;
  name: string;
  description: string;
  enabled: boolean;
  availability?: ProviderAvailabilityState;
  checkingAvailability?: boolean;
  disabled: boolean;
  orderLabel?: string;
  canMakePrimary?: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onMakePrimary?: () => void;
  children?: ReactNode;
  showToggle?: boolean;
}

function ProviderCard({
  id,
  name,
  description,
  enabled,
  availability = "unknown",
  checkingAvailability = false,
  disabled,
  orderLabel,
  canMakePrimary,
  onEnabledChange,
  onMakePrimary,
  children,
  showToggle = true,
}: ProviderCardProps) {
  return (
    <Card className="bg-abyss/50 p-3.5 sm:p-4" aria-labelledby={`${id}-title`}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 id={`${id}-title`} className="text-sm font-semibold text-ink">{name}</h4>
            <Badge tone={enabled ? "accent" : "neutral"} className={enabled ? "" : "text-faint"}>
              {enabled ? "Enabled" : "Disabled"}
            </Badge>
            <AvailabilityBadge state={availability} checking={checkingAvailability} />
            {orderLabel && (
              <span className="rounded-full border border-hairline bg-raised/50 px-2 py-0.5 text-[10px] text-muted">
                {orderLabel}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-faint">{description}</p>
        </div>
        {showToggle && <Toggle label={`Enable ${name}`} checked={enabled} disabled={disabled} onChange={onEnabledChange} />}
      </div>
      {canMakePrimary && onMakePrimary && (
        <Button
          size="small"
          type="button"
          onClick={onMakePrimary}
          disabled={!enabled || disabled}
          className="mt-3 text-[11px]"
        >
          <ArrowUp size={12} aria-hidden="true" /> Make primary
        </Button>
      )}
      {children}
    </Card>
  );
}

function SectionHeading({ id, title, description }: { id: string; title: string; description: string }) {
  return (
    <div>
      <h3 id={id} className="text-xs font-semibold tracking-wider text-faint uppercase">{title}</h3>
      <p className="mt-1 text-xs leading-relaxed text-faint">{description}</p>
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div role="status" aria-label="Loading provider settings" className="space-y-5 py-2">
      <span className="sr-only">Loading provider settings</span>
      {["w-28", "w-36", "w-32"].map((width, index) => (
        <section key={width} className="space-y-2.5">
          <div className={`h-3 ${width} animate-pulse rounded bg-raised`} />
          <div className="h-24 animate-pulse rounded-xl border border-hairline bg-raised/50" />
          {index > 0 && <div className="h-20 animate-pulse rounded-xl border border-hairline bg-raised/50" />}
        </section>
      ))}
    </div>
  );
}

export function SettingsModal({ onClose }: SettingsModalProps) {
  const [saved, setSaved] = useState<ProviderSettingsResponse | null>(null);
  const [draft, setDraft] = useState<ProviderSettingsResponse | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [ollamaAvailable, setOllamaAvailable] = useState<boolean | null>(null);
  const [runtimeStatus, setRuntimeStatus] = useState<ProviderSettingsResponse["runtime_status"] | null>(null);
  const [checkingStatuses, setCheckingStatuses] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const discardCancelRef = useRef<HTMLButtonElement>(null);
  const requestCloseRef = useRef<() => void>(() => undefined);
  const confirmDiscardRef = useRef(false);

  const isDirty = Boolean(saved && draft &&
    JSON.stringify(toUpdate(saved)) !== JSON.stringify(toUpdate(draft)));
  const controlsDisabled = loading || saving || !draft;
  const selectedModelIsInstalled = Boolean(draft && models.includes(draft.ollama.model));

  function availabilityFor(providerId: string): ProviderAvailabilityState {
    return runtimeStatus?.[providerId] ?? "unknown";
  }

  async function loadSettings(signal?: AbortSignal) {
    setLoading(true);
    setModelsLoading(true);
    setError(null);
    setModelError(null);

    const settingsRequest = getProviderSettings({ signal })
      .then((response) => {
        if (signal?.aborted) return;
        setSaved(response);
        setDraft(response);
        setRuntimeStatus(response.runtime_status);
        void refreshProviderStatuses(signal);
      })
      .catch((reason: unknown) => {
        if (!signal?.aborted) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!signal?.aborted) setLoading(false);
      });

    const modelsRequest = getOllamaModels({ signal })
      .then((response) => {
        if (signal?.aborted) return;
        const installedModels = response.models.map((model) => model.name);
        setModels(installedModels);
        setOllamaAvailable(true);
        setModelError(installedModels.length === 0 ? "No Ollama models are installed yet." : null);
      })
      .catch((reason: unknown) => {
        if (signal?.aborted) return;
        setModels([]);
        setOllamaAvailable(false);
        setModelError(errorMessage(reason));
      })
      .finally(() => {
        if (!signal?.aborted) setModelsLoading(false);
      });

    await Promise.all([settingsRequest, modelsRequest]);
  }

  async function refreshProviderStatuses(signal?: AbortSignal) {
    setCheckingStatuses(true);
    setStatusError(null);
    try {
      const response = await checkProviderStatuses({ signal, timeoutMs: 30_000 });
      if (!signal?.aborted) setRuntimeStatus(response.runtime_status);
    } catch (reason: unknown) {
      if (!signal?.aborted && !(reason instanceof ApiError && reason.code === "aborted")) {
        setStatusError("Could not check provider availability. Try again in a moment.");
      }
    } finally {
      if (!signal?.aborted) setCheckingStatuses(false);
    }
  }

  function requestClose() {
    if (saving) return;
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }

  requestCloseRef.current = requestClose;
  confirmDiscardRef.current = confirmDiscard;

  useEffect(() => {
    const controller = new AbortController();
    void loadSettings(controller.signal);
    const previousFocus = document.activeElement;
    closeButtonRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (confirmDiscardRef.current) setConfirmDiscard(false);
        else requestCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const root = dialogRef.current;
      if (!root) return;
      const focusable = Array.from(root.querySelectorAll<HTMLElement>(
        'button:not(:disabled), select:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
      )).filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      controller.abort();
      window.removeEventListener("keydown", handleKeyDown);
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
    // This modal instance loads once. Draft values are read through the close ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (confirmDiscard) discardCancelRef.current?.focus();
  }, [confirmDiscard]);

  function clearFeedback() {
    setError(null);
    setNotice(null);
  }

  function setProviderEnabled(id: ProviderId, enabled: boolean) {
    if (!draft) return;
    clearFeedback();
    const next: ProviderSettingsResponse = {
      ...draft,
      ddgs: { ...draft.ddgs },
      scrapling: { ...draft.scrapling },
      playwright: { ...draft.playwright },
      search: { ...draft.search, fallback_ids: [...draft.search.fallback_ids] },
      retrieval: { ...draft.retrieval, fallback_ids: [...draft.retrieval.fallback_ids] },
    };
    if (id === "scrapling") next.scrapling.enabled = enabled;
    if (id === "playwright") next.playwright.enabled = enabled;

    if (id === "scrapling" || id === "playwright") {
      const availability: Record<RetrievalProviderId, boolean> = {
        scrapling: next.scrapling.enabled,
        playwright: next.playwright.enabled,
      };
      const order = [next.retrieval.primary_id, ...next.retrieval.fallback_ids];
      if (!enabled && order[0] === id) {
        const replacement = order.find((provider) => provider !== id && availability[provider]);
        if (!replacement) {
          setError("Keep at least one webpage retrieval provider enabled and selected as primary.");
          return;
        }
        next.retrieval = {
          primary_id: replacement,
          fallback_ids: order.filter((provider): provider is RetrievalProviderId => provider !== replacement),
        };
      }
    }
    setDraft(next);
  }

  function setSelectedModel(model: string) {
    if (!draft || !models.includes(model)) return;
    setDraft({ ...draft, ollama: { ...draft.ollama, model } });
    clearFeedback();
  }

  function makePrimary(id: RetrievalProviderId) {
    if (!draft) return;
    clearFeedback();
    const order = [draft.retrieval.primary_id, ...draft.retrieval.fallback_ids] as RetrievalProviderId[];
    setDraft({
      ...draft,
      retrieval: { primary_id: id, fallback_ids: order.filter((item) => item !== id) },
    });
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
      try {
        const refreshed = await getProviderSettings();
        setSaved(refreshed);
        setDraft(refreshed);
        setNotice("Provider settings saved.");
      } catch (refreshError: unknown) {
        setNotice("Settings were saved, but the latest values could not be reloaded. Reopen Settings to refresh.");
        setError(errorMessage(refreshError));
      }
    } catch (reason: unknown) {
      // Keep the local draft so the user can correct or retry it.
      setError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  }

  function discardChanges() {
    if (saved) setDraft(saved);
    clearFeedback();
    setConfirmDiscard(false);
  }

  const retrievalOrder = draft ? [draft.retrieval.primary_id, ...draft.retrieval.fallback_ids] : [];
  const ollamaAvailability = availabilityFor("ollama") !== "unknown"
    ? availabilityFor("ollama")
    : ollamaAvailable === true
      ? "available"
      : ollamaAvailable === false
        ? "unavailable"
        : "unknown";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-2 backdrop-blur-[2px] sm:p-4"
      onClick={(event) => { if (event.target === event.currentTarget) requestClose(); }}
      role="presentation"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        aria-describedby="settings-description"
        className="settings-dialog-theme relative flex max-h-[min(92dvh,56rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-hairline bg-surface shadow-2xl sm:max-h-[min(90vh,56rem)]"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-4 border-b border-hairline px-4 py-4 sm:px-6">
          <div>
            <h2 id="settings-title" className="text-base font-bold text-ink">Settings</h2>
            <p id="settings-description" className="mt-1 text-xs leading-relaxed text-faint">
              Choose the local models and providers TIA uses for answers and web evidence.
            </p>
          </div>
          <IconButton
            ref={closeButtonRef}
            onClick={requestClose}
            label="Close settings"
            disabled={saving}
            className="h-9 w-9 rounded-lg"
            icon={<X size={16} aria-hidden="true" />}
          >
          </IconButton>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 sm:space-y-6 sm:px-6 sm:py-5">
          {loading && <SettingsSkeleton />}

          {!loading && error && !draft && (
            <div className="rounded-xl border border-error/30 bg-error/5 p-4" role="alert">
              <p className="text-sm font-medium text-ink">Settings could not be loaded</p>
              <p className="mt-1 text-xs leading-relaxed text-faint">{error}</p>
              <button
                type="button"
                onClick={() => void loadSettings()}
                  className="mt-3 inline-flex items-center gap-2 rounded-lg border border-hairline px-3 py-2 text-xs font-medium text-muted transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <RefreshCw size={13} aria-hidden="true" /> Try again
              </button>
            </div>
          )}

          {!loading && draft && (
            <>
              <section aria-labelledby="ai-provider-heading" className="space-y-2.5">
                <SectionHeading id="ai-provider-heading" title="AI models" description="Local response generation through Ollama." />
                <Card className="bg-abyss/50 p-3.5 sm:p-4" aria-labelledby="ollama-title">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <h4 id="ollama-title" className="text-sm font-semibold text-ink">Ollama</h4>
                      <AvailabilityBadge state={ollamaAvailability} checking={checkingStatuses || ollamaAvailable === null} />
                    </div>
                    <span className="text-[10px] text-faint">Required model provider</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-faint">Select an installed model to generate TIA responses.</p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                    <label className="min-w-0 text-xs font-medium text-muted" htmlFor="ollama-model-select">
                      Model
                      <select
                        id="ollama-model-select"
                        value={selectedModelIsInstalled ? draft.ollama.model : ""}
                        onChange={(event) => setSelectedModel(event.currentTarget.value)}
                        disabled={controlsDisabled || modelsLoading || !ollamaAvailable || models.length === 0}
                        className="mt-1.5 block w-full rounded-lg border border-hairline bg-raised px-3 py-2.5 text-sm text-ink outline-none transition-colors focus:border-focus-ring focus:ring-2 focus:ring-focus-ring/20 disabled:cursor-not-allowed disabled:opacity-55"
                      >
                        {!selectedModelIsInstalled && <option value="">Choose an installed model</option>}
                        {models.map((model) => <option key={model} value={model}>{model}</option>)}
                      </select>
                    </label>
                    {modelsLoading && (
                      <div role="status" aria-label="Loading installed Ollama models" className="h-10 w-28 animate-pulse rounded-lg bg-raised" />
                    )}
                  </div>
                  <p className="mt-2 text-[11px] text-faint">
                    Persisted selection: <span className="font-medium text-muted">{draft.ollama.model}</span>
                  </p>
                  {modelError && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-raised/40 px-3 py-2" role={ollamaAvailable ? "status" : "alert"}>
                      <p className="text-xs leading-relaxed text-muted">{modelError}</p>
                      {!modelsLoading && (
                        <button
                          type="button"
                          onClick={() => {
                            setModelsLoading(true);
                            setModelError(null);
                            void getOllamaModels().then((result) => {
                              const names = result.models.map((model) => model.name);
                              setModels(names);
                              setOllamaAvailable(true);
                              setModelError(names.length === 0 ? "No Ollama models are installed yet." : null);
                            }).catch((reason: unknown) => {
                              setModels([]);
                              setOllamaAvailable(false);
                              setModelError(errorMessage(reason));
                            }).finally(() => setModelsLoading(false));
                          }}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium text-accent-text hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                        >
                          <RefreshCw size={12} aria-hidden="true" /> Retry
                        </button>
                      )}
                    </div>
                  )}
                </Card>
              </section>

              <section aria-labelledby="search-provider-heading" className="space-y-2.5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <SectionHeading id="search-provider-heading" title="Search providers" description="Discovery providers are tried in the order shown." />
                  <Button
                    size="small"
                    type="button"
                    onClick={() => void refreshProviderStatuses()}
                    disabled={checkingStatuses || loading || saving}
                    className="shrink-0 text-[11px]"
                  >
                    <RefreshCw size={12} className={checkingStatuses ? "animate-spin" : ""} aria-hidden="true" />
                    {checkingStatuses ? "Checking providers" : "Check online status"}
                  </Button>
                </div>
                {statusError && <p role="alert" className="text-xs text-error">{statusError}</p>}
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <ProviderCard
                    id="ddgs"
                    name="DDGS"
                    description="Search discovery provider. Scrapling and Playwright remain dedicated to webpage retrieval."
                    enabled={draft.ddgs.enabled}
                    availability={availabilityFor("ddgs")}
                    checkingAvailability={checkingStatuses}
                    disabled={controlsDisabled}
                    orderLabel="Only provider"
                    onEnabledChange={() => undefined}
                    showToggle={false}
                  />
                </div>
              </section>

              <section aria-labelledby="retrieval-provider-heading" className="space-y-2.5">
                <SectionHeading id="retrieval-provider-heading" title="Page retrieval" description="Fetches bounded page content for search evidence." />
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <ProviderCard
                    id="scrapling"
                    name="Scrapling"
                    description="Primary webpage retrieval provider for extracting readable page content."
                    enabled={draft.scrapling.enabled}
                    availability={availabilityFor("scrapling")}
                    checkingAvailability={checkingStatuses}
                    disabled={controlsDisabled}
                    orderLabel={retrievalOrder[0] === "scrapling" ? "Primary" : "Fallback"}
                    canMakePrimary={retrievalOrder[0] !== "scrapling"}
                    onEnabledChange={(enabled) => setProviderEnabled("scrapling", enabled)}
                    onMakePrimary={() => makePrimary("scrapling")}
                  />
                  <ProviderCard
                    id="playwright"
                    name="Playwright"
                    description="Fallback browser for webpage retrieval when Scrapling cannot extract a page."
                    enabled={draft.playwright.enabled}
                    availability={availabilityFor("playwright")}
                    checkingAvailability={checkingStatuses}
                    disabled={controlsDisabled}
                    orderLabel={retrievalOrder[0] === "playwright" ? "Primary" : "Fallback"}
                    canMakePrimary={retrievalOrder[0] !== "playwright"}
                    onEnabledChange={(enabled) => setProviderEnabled("playwright", enabled)}
                    onMakePrimary={() => makePrimary("playwright")}
                  />
                </div>
              </section>
            </>
          )}

          {error && draft && <p role="alert" className="rounded-lg border border-error/30 bg-error/5 px-3 py-2 text-xs leading-relaxed text-ink">{error}</p>}
          {notice && <p role="status" className="flex items-center gap-2 text-xs text-success"><Check size={13} aria-hidden="true" />{notice}</p>}
        </div>

        <footer className="border-t border-hairline px-4 py-3 sm:px-6">
          {saving && <div className="mb-3 h-1 animate-pulse rounded-full bg-accent/40" aria-hidden="true" />}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-faint">
              {isDirty ? "Unsaved changes · Save to apply them." : "Settings are stored by TIA's local backend."}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={discardChanges}
                disabled={controlsDisabled || !isDirty}
                className="rounded-lg border border-hairline px-3 py-2 text-xs font-medium text-muted transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-40"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={() => void saveSettings()}
                disabled={controlsDisabled || !isDirty}
                className="inline-flex items-center gap-2 rounded-lg border border-accent/35 bg-accent/10 px-3 py-2 text-xs font-semibold text-accent-text transition-colors hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:border-hairline disabled:bg-raised/50 disabled:text-faint"
              >
                {saving ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}
                {saving ? "Saving settings…" : "Save changes"}
              </button>
            </div>
          </div>
        </footer>

        {confirmDiscard && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/65 p-4" role="presentation">
            <section
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="discard-title"
              aria-describedby="discard-description"
              className="w-full max-w-sm rounded-xl border border-hairline bg-surface p-5 shadow-2xl"
            >
              <h3 id="discard-title" className="text-sm font-semibold text-ink">Discard unsaved changes?</h3>
              <p id="discard-description" className="mt-2 text-xs leading-relaxed text-faint">
                Your provider changes have not been saved. Discard them and close Settings?
              </p>
              <div className="mt-4 flex justify-end gap-2">
                <button
                  ref={discardCancelRef}
                  type="button"
                  onClick={() => setConfirmDiscard(false)}
                  className="rounded-lg border border-hairline px-3 py-2 text-xs font-medium text-muted hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  onClick={() => { discardChanges(); onClose(); }}
                  className="rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-xs font-semibold text-ink hover:bg-error/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                >
                  Discard and close
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
