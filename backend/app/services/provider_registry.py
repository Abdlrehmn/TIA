"""Typed provider contracts, registrations, and immutable runtime snapshots."""

from __future__ import annotations

import threading
import ipaddress
import re
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Callable, Literal, Protocol, TypeAlias, runtime_checkable
from urllib.parse import urlsplit

from app.core import config

ProviderRole: TypeAlias = Literal["model", "search", "retrieval"]
AvailabilityState: TypeAlias = Literal["unknown", "available", "degraded", "unavailable"]


class ProviderConfigurationError(ValueError):
    """Raised when provider configuration references an invalid provider or role."""


@dataclass(frozen=True, slots=True)
class OllamaProviderConfig:
    provider_id: Literal["ollama"]
    display_name: str
    role: Literal["model"]
    enabled: bool
    base_url: str
    model: str
    timeout_seconds: float
    keep_alive: str


@dataclass(frozen=True, slots=True)
class BingProviderConfig:
    provider_id: Literal["bing"]
    display_name: str
    role: Literal["search"]
    enabled: bool
    region: str
    safesearch: str
    timeout_seconds: int
    max_results: int
    scrapling_enabled: bool
    browser_fallback_enabled: bool


@dataclass(frozen=True, slots=True)
class DDGSProviderConfig:
    provider_id: Literal["ddgs"]
    display_name: str
    role: Literal["search"]
    enabled: bool
    region: str
    safesearch: str
    timeout_seconds: int
    max_results: int


@dataclass(frozen=True, slots=True)
class ScraplingProviderConfig:
    provider_id: Literal["scrapling"]
    display_name: str
    role: Literal["retrieval"]
    enabled: bool
    page_timeout_seconds: int
    total_timeout_seconds: int
    max_pages: int
    max_page_bytes: int
    max_page_chars: int


@dataclass(frozen=True, slots=True)
class PlaywrightProviderConfig:
    provider_id: Literal["playwright"]
    display_name: str
    role: Literal["retrieval"]
    enabled: bool
    page_timeout_seconds: int
    max_page_bytes: int
    max_page_chars: int


ProviderConfig: TypeAlias = (
    OllamaProviderConfig
    | BingProviderConfig
    | DDGSProviderConfig
    | ScraplingProviderConfig
    | PlaywrightProviderConfig
)
SearchProviderConfig: TypeAlias = BingProviderConfig | DDGSProviderConfig
RetrievalProviderConfig: TypeAlias = ScraplingProviderConfig | PlaywrightProviderConfig


@dataclass(frozen=True, slots=True)
class RoleSelection:
    role: ProviderRole
    primary_id: str
    fallback_ids: tuple[str, ...] = ()

    @property
    def ordered_ids(self) -> tuple[str, ...]:
        return (self.primary_id, *self.fallback_ids)


@dataclass(frozen=True, slots=True)
class ProviderConfiguration:
    """User-selectable configuration only; runtime availability is separate."""

    providers: tuple[ProviderConfig, ...]
    selections: tuple[RoleSelection, ...]

    def provider(self, provider_id: str) -> ProviderConfig:
        for item in self.providers:
            if item.provider_id == provider_id:
                return item
        raise ProviderConfigurationError(f"Unknown provider ID: {provider_id}.")

    def selection(self, role: ProviderRole) -> RoleSelection:
        for item in self.selections:
            if item.role == role:
                return item
        raise ProviderConfigurationError(f"No provider selection is configured for role {role}.")

    def enabled_provider_ids(self, role: ProviderRole) -> tuple[str, ...]:
        selection = self.selection(role)
        return tuple(
            provider_id
            for provider_id in selection.ordered_ids
            if self.provider(provider_id).enabled
        )


@dataclass(frozen=True, slots=True)
class ProviderAvailability:
    provider_id: str
    state: AvailabilityState = "unknown"
    checked_at: datetime | None = None
    message: str | None = None


@dataclass(frozen=True, slots=True)
class ProviderRegistration:
    provider_id: str
    display_name: str
    role: ProviderRole
    config_type: type[ProviderConfig]


@dataclass(frozen=True, slots=True)
class ProviderRequestSnapshot:
    """Immutable provider and global search state captured for one request."""

    generation: int
    configuration: ProviderConfiguration
    availability: tuple[ProviderAvailability, ...]
    web_search_enabled: bool

    def availability_for(self, provider_id: str) -> ProviderAvailability:
        for status in self.availability:
            if status.provider_id == provider_id:
                return status
        raise ProviderConfigurationError(f"Unknown provider ID: {provider_id}.")

    def enabled_provider_ids(self, role: ProviderRole) -> tuple[str, ...]:
        return tuple(
            provider_id
            for provider_id in self.configuration.enabled_provider_ids(role)
            if self.availability_for(provider_id).state != "unavailable"
        )


@runtime_checkable
class AIModelProvider(Protocol):
    """Contract for a backend-owned model adapter."""

    def build_chat_request(
        self, messages: list[dict[str, str]], config: OllamaProviderConfig, *, stream: bool
    ) -> Any: ...


@runtime_checkable
class SearchProvider(Protocol):
    """Contract for search discovery; browser transports are implementation details."""

    async def search(self, query: str, max_results: int, config: SearchProviderConfig) -> list[Any]: ...


@runtime_checkable
class WebpageRetrievalProvider(Protocol):
    """Contract for safe webpage evidence retrieval, separate from discovery."""

    async def retrieve(self, url: str, config: RetrievalProviderConfig) -> tuple[str, str]: ...


class ProviderRegistry:
    """Allowlist of known implementations and a separate runtime status map."""

    def __init__(self) -> None:
        self._registrations: dict[str, ProviderRegistration] = {}
        self._availability: dict[str, ProviderAvailability] = {}
        self._lock = threading.RLock()

    def register(self, registration: ProviderRegistration) -> None:
        with self._lock:
            if registration.provider_id in self._registrations:
                raise ProviderConfigurationError(
                    f"Provider ID is already registered: {registration.provider_id}."
                )
            self._registrations[registration.provider_id] = registration
            self._availability[registration.provider_id] = ProviderAvailability(
                provider_id=registration.provider_id
            )

    def get(self, provider_id: str, role: ProviderRole | None = None) -> ProviderRegistration:
        with self._lock:
            registration = self._registrations.get(provider_id)
        if registration is None:
            raise ProviderConfigurationError(f"Unknown provider ID: {provider_id}.")
        if role is not None and registration.role != role:
            raise ProviderConfigurationError(
                f"Provider {provider_id} has role {registration.role}, not {role}."
            )
        return registration

    def registrations(self) -> tuple[ProviderRegistration, ...]:
        with self._lock:
            return tuple(self._registrations.values())

    def set_availability(self, status: ProviderAvailability) -> None:
        self.get(status.provider_id)
        with self._lock:
            self._availability[status.provider_id] = status

    def availability_snapshot(self) -> tuple[ProviderAvailability, ...]:
        with self._lock:
            return tuple(self._availability.values())

    def validate(self, configuration: ProviderConfiguration) -> None:
        configs_by_id: dict[str, ProviderConfig] = {}
        for provider_config in configuration.providers:
            if provider_config.provider_id in configs_by_id:
                raise ProviderConfigurationError(
                    f"Duplicate provider ID: {provider_config.provider_id}."
                )
            registration = self.get(provider_config.provider_id)
            if type(provider_config) is not registration.config_type:
                raise ProviderConfigurationError(
                    f"Provider {provider_config.provider_id} has an invalid configuration type."
                )
            if provider_config.role != registration.role:
                raise ProviderConfigurationError(
                    f"Provider {provider_config.provider_id} has an invalid role."
                )
            if provider_config.display_name != registration.display_name:
                raise ProviderConfigurationError(
                    f"Provider {provider_config.provider_id} has an invalid display name."
                )
            if not isinstance(provider_config.enabled, bool):
                raise ProviderConfigurationError(
                    f"Provider {provider_config.provider_id} enabled state must be boolean."
                )
            self._validate_provider_settings(provider_config)
            configs_by_id[provider_config.provider_id] = provider_config

        expected_ids = {item.provider_id for item in self.registrations()}
        if set(configs_by_id) != expected_ids:
            missing = sorted(expected_ids - set(configs_by_id))
            raise ProviderConfigurationError(
                f"Configuration must include every registered provider; missing: {', '.join(missing)}."
            )

        selections_by_role: dict[str, RoleSelection] = {}
        for selection in configuration.selections:
            if selection.role in selections_by_role:
                raise ProviderConfigurationError(f"Duplicate selection for role {selection.role}.")
            if not selection.primary_id or len(set(selection.ordered_ids)) != len(selection.ordered_ids):
                raise ProviderConfigurationError(f"Invalid provider ordering for role {selection.role}.")
            for provider_id in selection.ordered_ids:
                registration = self.get(provider_id, selection.role)
                if registration.role != selection.role or provider_id not in configs_by_id:
                    raise ProviderConfigurationError(
                        f"Provider {provider_id} cannot be selected for role {selection.role}."
                    )
            selections_by_role[selection.role] = selection

        if set(selections_by_role) != {"model", "search", "retrieval"}:
            raise ProviderConfigurationError("Exactly one selection is required for each provider role.")

    @staticmethod
    def _validate_provider_settings(provider_config: ProviderConfig) -> None:
        if isinstance(provider_config, OllamaProviderConfig):
            try:
                parsed = urlsplit(provider_config.base_url)
                hostname = (parsed.hostname or "").lower()
                loopback = hostname == "localhost" or ipaddress.ip_address(hostname).is_loopback
                valid_url = (
                    parsed.scheme == "http"
                    and parsed.port is not None
                    and loopback
                    and not parsed.username
                    and not parsed.password
                    and parsed.path in {"", "/"}
                    and not parsed.query
                    and not parsed.fragment
                )
            except ValueError:
                valid_url = False
            if not valid_url or not provider_config.model.strip() or not provider_config.keep_alive.strip():
                raise ProviderConfigurationError("Ollama requires a loopback URL, model, and keep-alive value.")
            if provider_config.timeout_seconds <= 0:
                raise ProviderConfigurationError("Ollama timeout must be greater than zero.")
        elif isinstance(provider_config, (BingProviderConfig, DDGSProviderConfig)):
            if (
                not re.fullmatch(r"[a-z]{2}-[a-z]{2}", provider_config.region)
                or provider_config.safesearch not in {"on", "moderate", "off"}
                or not 1 <= provider_config.timeout_seconds <= 120
                or not 1 <= provider_config.max_results <= 20
            ):
                raise ProviderConfigurationError("Search provider settings are outside their supported bounds.")
            if isinstance(provider_config, BingProviderConfig) and (
                not isinstance(provider_config.scrapling_enabled, bool)
                or not isinstance(provider_config.browser_fallback_enabled, bool)
            ):
                raise ProviderConfigurationError("Bing transport-fallback states must be boolean.")
        elif isinstance(provider_config, (ScraplingProviderConfig, PlaywrightProviderConfig)):
            if (
                not 1 <= provider_config.page_timeout_seconds <= 30
                or not 64 * 1024 <= provider_config.max_page_bytes <= 10 * 1024 * 1024
                or not 1_000 <= provider_config.max_page_chars <= 20_000
            ):
                raise ProviderConfigurationError("Retrieval provider settings are outside their supported bounds.")
            if isinstance(provider_config, ScraplingProviderConfig) and (
                not 1 <= provider_config.max_pages <= 5
                or not provider_config.page_timeout_seconds <= provider_config.total_timeout_seconds <= 120
            ):
                raise ProviderConfigurationError("Scrapling retrieval limits are outside their supported bounds.")


def default_provider_configuration() -> ProviderConfiguration:
    """Build the initial provider choices from the existing environment settings."""
    return ProviderConfiguration(
        providers=(
            OllamaProviderConfig(
                provider_id="ollama",
                display_name="Ollama",
                role="model",
                enabled=True,
                base_url=config.OLLAMA_BASE_URL,
                model=config.OLLAMA_MODEL,
                timeout_seconds=config.OLLAMA_TIMEOUT_SECONDS,
                keep_alive=config.OLLAMA_KEEP_ALIVE,
            ),
            BingProviderConfig(
                provider_id="bing",
                display_name="Bing",
                role="search",
                enabled=True,
                region=config.WEB_SEARCH_REGION,
                safesearch=config.WEB_SEARCH_SAFESEARCH,
                timeout_seconds=config.WEB_SEARCH_TIMEOUT_SECONDS,
                max_results=config.WEB_SEARCH_MAX_RESULTS,
                scrapling_enabled=True,
                browser_fallback_enabled=True,
            ),
            DDGSProviderConfig(
                provider_id="ddgs",
                display_name="DDGS",
                role="search",
                enabled=True,
                region=config.WEB_SEARCH_REGION,
                safesearch=config.WEB_SEARCH_SAFESEARCH,
                timeout_seconds=config.WEB_SEARCH_TIMEOUT_SECONDS,
                max_results=config.WEB_SEARCH_MAX_RESULTS,
            ),
            ScraplingProviderConfig(
                provider_id="scrapling",
                display_name="Scrapling",
                role="retrieval",
                enabled=True,
                page_timeout_seconds=config.WEB_SEARCH_PAGE_TIMEOUT_SECONDS,
                total_timeout_seconds=config.WEB_SEARCH_TOTAL_CONTENT_TIMEOUT_SECONDS,
                max_pages=config.WEB_SEARCH_MAX_PAGES,
                max_page_bytes=config.WEB_SEARCH_MAX_PAGE_BYTES,
                max_page_chars=config.WEB_SEARCH_MAX_PAGE_CHARS,
            ),
            PlaywrightProviderConfig(
                provider_id="playwright",
                display_name="Playwright",
                role="retrieval",
                enabled=True,
                page_timeout_seconds=config.WEB_SEARCH_PAGE_TIMEOUT_SECONDS,
                max_page_bytes=config.WEB_SEARCH_MAX_PAGE_BYTES,
                max_page_chars=config.WEB_SEARCH_MAX_PAGE_CHARS,
            ),
        ),
        selections=(
            RoleSelection("model", "ollama"),
            RoleSelection("search", "bing", ("ddgs",)),
            RoleSelection("retrieval", "scrapling", ("playwright",)),
        ),
    )


class ProviderConfigurationStore:
    """Atomically replace configuration and capture immutable request snapshots."""

    def __init__(
        self,
        registry: ProviderRegistry,
        configuration: ProviderConfiguration,
        *,
        web_search_enabled: bool,
    ) -> None:
        self._registry = registry
        self._lock = threading.RLock()
        self._registry.validate(configuration)
        self._configuration = configuration
        self._web_search_enabled = web_search_enabled
        self._generation = 1

    def replace(
        self,
        configuration: ProviderConfiguration,
        *,
        web_search_enabled: bool | None = None,
    ) -> None:
        self._registry.validate(configuration)
        with self._lock:
            self._configuration = configuration
            if web_search_enabled is not None:
                self._web_search_enabled = web_search_enabled
            self._generation += 1

    def replace_persisted(
        self,
        configuration: ProviderConfiguration,
        persist: Callable[[], None],
    ) -> None:
        """Persist then publish settings while request snapshots are excluded."""
        self._registry.validate(configuration)
        with self._lock:
            persist()
            self._configuration = configuration
            self._generation += 1

    def capture(self) -> ProviderRequestSnapshot:
        with self._lock:
            configuration = self._configuration
            web_search_enabled = self._web_search_enabled
            generation = self._generation
            availability = self._registry.availability_snapshot()
        return ProviderRequestSnapshot(
            generation=generation,
            configuration=configuration,
            availability=availability,
            web_search_enabled=web_search_enabled,
        )


provider_registry = ProviderRegistry()
for _registration in (
    ProviderRegistration("ollama", "Ollama", "model", OllamaProviderConfig),
    ProviderRegistration("bing", "Bing", "search", BingProviderConfig),
    ProviderRegistration("ddgs", "DDGS", "search", DDGSProviderConfig),
    ProviderRegistration("scrapling", "Scrapling", "retrieval", ScraplingProviderConfig),
    ProviderRegistration("playwright", "Playwright", "retrieval", PlaywrightProviderConfig),
):
    provider_registry.register(_registration)

provider_configuration_store = ProviderConfigurationStore(
    provider_registry,
    default_provider_configuration(),
    web_search_enabled=config.WEB_SEARCH_ENABLED,
)
