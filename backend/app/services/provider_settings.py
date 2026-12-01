"""Validated editable provider settings and SQLite persistence."""

from __future__ import annotations

import json
import logging
import threading
import time
from dataclasses import replace
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.database import connect_database
from app.services.provider_registry import (
    BingProviderConfig,
    ProviderConfiguration,
    ProviderConfigurationError,
    ProviderConfigurationStore,
    ProviderRegistry,
    RoleSelection,
    default_provider_configuration,
    provider_configuration_store,
    provider_registry,
)

logger = logging.getLogger(__name__)

SETTINGS_KEY = "provider_configuration"
_UPDATE_LOCK = threading.RLock()


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class ProviderSettingsUpdate(_StrictModel):
    """Only provider switches, Bing transport switches and role ordering are editable."""

    ollama_enabled: bool
    bing_enabled: bool
    bing_scrapling_enabled: bool
    bing_browser_fallback_enabled: bool
    ddgs_enabled: bool
    scrapling_enabled: bool
    playwright_enabled: bool
    search_order: list[Literal["bing", "ddgs"]] = Field(min_length=2, max_length=2)
    retrieval_order: list[Literal["scrapling", "playwright"]] = Field(min_length=2, max_length=2)

    @model_validator(mode="after")
    def validate_provider_selection(self) -> ProviderSettingsUpdate:
        if set(self.search_order) != {"bing", "ddgs"}:
            raise ValueError("Search order must contain Bing and DDGS exactly once.")
        if set(self.retrieval_order) != {"scrapling", "playwright"}:
            raise ValueError("Retrieval order must contain Scrapling and Playwright exactly once.")
        search_enabled = {"bing": self.bing_enabled, "ddgs": self.ddgs_enabled}
        retrieval_enabled = {
            "scrapling": self.scrapling_enabled,
            "playwright": self.playwright_enabled,
        }
        if not any(search_enabled.values()):
            raise ValueError("At least one search provider must be enabled.")
        if self.bing_enabled and not (
            self.bing_scrapling_enabled or self.bing_browser_fallback_enabled
        ):
            raise ValueError("Enabled Bing requires at least one search method.")
        if not any(retrieval_enabled.values()):
            raise ValueError("At least one retrieval provider must be enabled.")
        if not search_enabled[self.search_order[0]]:
            raise ValueError("The primary search provider must be enabled.")
        if not retrieval_enabled[self.retrieval_order[0]]:
            raise ValueError("The primary retrieval provider must be enabled.")
        return self


class OllamaSettingsResponse(BaseModel):
    provider_id: Literal["ollama"] = "ollama"
    display_name: Literal["Ollama"] = "Ollama"
    role: Literal["model"] = "model"
    enabled: bool
    model: str
    endpoint: str


class ProviderSwitchResponse(BaseModel):
    provider_id: Literal["bing", "ddgs", "scrapling", "playwright"]
    display_name: str
    role: Literal["search", "retrieval"]
    enabled: bool


class BingSettingsResponse(BaseModel):
    provider_id: Literal["bing"] = "bing"
    display_name: Literal["Bing"] = "Bing"
    role: Literal["search"] = "search"
    enabled: bool
    scrapling_enabled: bool
    browser_fallback_enabled: bool


class ProviderSelectionResponse(BaseModel):
    primary_id: str
    fallback_ids: list[str]


class ProviderSettingsResponse(BaseModel):
    ollama: OllamaSettingsResponse
    bing: BingSettingsResponse
    ddgs: ProviderSwitchResponse
    scrapling: ProviderSwitchResponse
    playwright: ProviderSwitchResponse
    search: ProviderSelectionResponse
    retrieval: ProviderSelectionResponse


class ProviderSettingsPersistenceError(RuntimeError):
    """Persisted provider settings could not be read or written safely."""


def update_from_configuration(configuration: ProviderConfiguration) -> ProviderSettingsUpdate:
    bing = configuration.provider("bing")
    if not isinstance(bing, BingProviderConfig):
        raise ProviderConfigurationError("Bing provider configuration is invalid.")
    return ProviderSettingsUpdate(
        ollama_enabled=configuration.provider("ollama").enabled,
        bing_enabled=bing.enabled,
        bing_scrapling_enabled=bing.scrapling_enabled,
        bing_browser_fallback_enabled=bing.browser_fallback_enabled,
        ddgs_enabled=configuration.provider("ddgs").enabled,
        scrapling_enabled=configuration.provider("scrapling").enabled,
        playwright_enabled=configuration.provider("playwright").enabled,
        search_order=list(configuration.selection("search").ordered_ids),
        retrieval_order=list(configuration.selection("retrieval").ordered_ids),
    )


def build_provider_configuration(
    current: ProviderConfiguration,
    update: ProviderSettingsUpdate,
    registry: ProviderRegistry = provider_registry,
) -> ProviderConfiguration:
    """Apply the API allowlist while retaining every non-editable live setting."""
    editable = {
        "ollama": update.ollama_enabled,
        "bing": update.bing_enabled,
        "ddgs": update.ddgs_enabled,
        "scrapling": update.scrapling_enabled,
        "playwright": update.playwright_enabled,
    }
    updated_providers = []
    for provider in current.providers:
        if provider.provider_id == "bing":
            if not isinstance(provider, BingProviderConfig):
                raise ProviderConfigurationError("Bing provider configuration is invalid.")
            provider = replace(
                provider,
                enabled=update.bing_enabled,
                scrapling_enabled=update.bing_scrapling_enabled,
                browser_fallback_enabled=update.bing_browser_fallback_enabled,
            )
        else:
            provider = replace(provider, enabled=editable[provider.provider_id])
        updated_providers.append(provider)

    selections = (
        current.selection("model"),
        RoleSelection("search", update.search_order[0], tuple(update.search_order[1:])),
        RoleSelection("retrieval", update.retrieval_order[0], tuple(update.retrieval_order[1:])),
    )
    result = ProviderConfiguration(tuple(updated_providers), selections)
    registry.validate(result)
    return result


def response_from_configuration(configuration: ProviderConfiguration) -> ProviderSettingsResponse:
    ollama = configuration.provider("ollama")
    bing = configuration.provider("bing")
    ddgs = configuration.provider("ddgs")
    scrapling = configuration.provider("scrapling")
    playwright = configuration.provider("playwright")
    search = configuration.selection("search")
    retrieval = configuration.selection("retrieval")
    return ProviderSettingsResponse(
        ollama=OllamaSettingsResponse(
            enabled=ollama.enabled,
            model=ollama.model,
            endpoint=ollama.base_url,
        ),
        bing=BingSettingsResponse(
            enabled=bing.enabled,
            scrapling_enabled=bing.scrapling_enabled,
            browser_fallback_enabled=bing.browser_fallback_enabled,
        ),
        ddgs=ProviderSwitchResponse(
            provider_id="ddgs", display_name="DDGS", role="search", enabled=ddgs.enabled
        ),
        scrapling=ProviderSwitchResponse(
            provider_id="scrapling", display_name="Scrapling", role="retrieval", enabled=scrapling.enabled
        ),
        playwright=ProviderSwitchResponse(
            provider_id="playwright", display_name="Playwright", role="retrieval", enabled=playwright.enabled
        ),
        search=ProviderSelectionResponse(
            primary_id=search.primary_id, fallback_ids=list(search.fallback_ids)
        ),
        retrieval=ProviderSelectionResponse(
            primary_id=retrieval.primary_id, fallback_ids=list(retrieval.fallback_ids)
        ),
    )


def load_saved_provider_settings(
    *,
    store: ProviderConfigurationStore = provider_configuration_store,
    registry: ProviderRegistry = provider_registry,
    path: Path | str | None = None,
) -> ProviderConfiguration | None:
    """Load, validate and publish saved settings, or return None when unset."""
    try:
        with connect_database(path) as connection:
            row = connection.execute(
                "SELECT value FROM application_settings WHERE key = ?", (SETTINGS_KEY,)
            ).fetchone()
    except Exception as exc:
        logger.warning("Provider settings could not be read from SQLite (%s).", type(exc).__name__)
        raise ProviderSettingsPersistenceError("Provider settings storage is unavailable.") from None
    if row is None:
        return None

    try:
        parsed = ProviderSettingsUpdate.model_validate_json(row["value"])
        configuration = build_provider_configuration(default_provider_configuration(), parsed, registry)
    except Exception as exc:
        logger.error("Persisted provider settings are invalid (%s).", type(exc).__name__)
        raise ProviderSettingsPersistenceError("Persisted provider settings are invalid.") from None
    store.replace(configuration)
    return configuration


def _persist_provider_settings(update: ProviderSettingsUpdate, path: Path | str | None) -> None:
    serialized = update.model_dump_json()
    try:
        with connect_database(path) as connection:
            connection.execute(
                """INSERT INTO application_settings(key, value, updated_at)
                   VALUES (?, ?, ?)
                   ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at""",
                (SETTINGS_KEY, serialized, int(time.time() * 1000)),
            )
    except Exception as exc:
        logger.warning("Provider settings could not be saved to SQLite (%s).", type(exc).__name__)
        raise ProviderSettingsPersistenceError("Provider settings could not be saved.") from None


def update_provider_settings(
    update: ProviderSettingsUpdate,
    *,
    store: ProviderConfigurationStore = provider_configuration_store,
    registry: ProviderRegistry = provider_registry,
    path: Path | str | None = None,
) -> ProviderConfiguration:
    """Validate, persist, and atomically publish one complete settings update."""
    with _UPDATE_LOCK:
        update = ProviderSettingsUpdate.model_validate(update.model_dump())
        current = store.capture().configuration
        configuration = build_provider_configuration(current, update, registry)
        store.replace_persisted(configuration, lambda: _persist_provider_settings(update, path))
        return configuration


