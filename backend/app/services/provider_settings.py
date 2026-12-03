"""Validated editable provider settings and SQLite persistence."""

from __future__ import annotations

import json
import logging
import threading
import time
from dataclasses import replace
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.database import connect_database
from app.services.provider_registry import (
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

_UPDATE_LOCK = threading.RLock()


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class ProviderSettingsUpdate(_StrictModel):
    """Only supported provider switches and retrieval ordering are editable."""

    ollama_enabled: bool
    ollama_model: str = Field(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$")
    ddgs_enabled: bool
    scrapling_enabled: bool
    playwright_enabled: bool
    search_order: list[Literal["ddgs"]] = Field(min_length=1, max_length=1)
    retrieval_order: list[Literal["scrapling", "playwright"]] = Field(min_length=2, max_length=2)

    @field_validator("ollama_model")
    @classmethod
    def validate_model_name(cls, value: str) -> str:
        if "://" in value or value in {".", ".."}:
            raise ValueError("Ollama model must be a model name, not a URL or path.")
        return value

    @model_validator(mode="after")
    def validate_provider_selection(self) -> ProviderSettingsUpdate:
        if not self.ollama_enabled:
            raise ValueError("Ollama is the only registered model provider and must remain enabled.")
        if self.search_order != ["ddgs"] or not self.ddgs_enabled:
            raise ValueError("DDGS must be the only enabled search provider.")
        if set(self.retrieval_order) != {"scrapling", "playwright"}:
            raise ValueError("Retrieval order must contain Scrapling and Playwright exactly once.")
        search_enabled = {"ddgs": self.ddgs_enabled}
        retrieval_enabled = {
            "scrapling": self.scrapling_enabled,
            "playwright": self.playwright_enabled,
        }
        if not any(search_enabled.values()):
            raise ValueError("At least one search provider must be enabled.")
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
    provider_id: Literal["ddgs", "scrapling", "playwright"]
    display_name: str
    role: Literal["search", "retrieval"]
    enabled: bool


class ProviderSelectionResponse(BaseModel):
    primary_id: str
    fallback_ids: list[str]


class ProviderSettingsResponse(BaseModel):
    ollama: OllamaSettingsResponse
    ddgs: ProviderSwitchResponse
    scrapling: ProviderSwitchResponse
    playwright: ProviderSwitchResponse
    model: ProviderSelectionResponse
    search: ProviderSelectionResponse
    retrieval: ProviderSelectionResponse
    supported_provider_ids: dict[str, list[str]]
    runtime_status: dict[str, Literal["unknown", "available", "degraded", "unavailable"]]


class ProviderSettingsPersistenceError(RuntimeError):
    """Persisted provider settings could not be read or written safely."""


class OllamaModelName(BaseModel):
    name: str


class OllamaModelsResponse(BaseModel):
    models: list[OllamaModelName]


def update_from_configuration(configuration: ProviderConfiguration) -> ProviderSettingsUpdate:
    return ProviderSettingsUpdate(
        ollama_enabled=configuration.provider("ollama").enabled,
        ollama_model=configuration.provider("ollama").model,
        ddgs_enabled=configuration.provider("ddgs").enabled,
        scrapling_enabled=configuration.provider("scrapling").enabled,
        playwright_enabled=configuration.provider("playwright").enabled,
        search_order=["ddgs"],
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
        "ddgs": update.ddgs_enabled,
        "scrapling": update.scrapling_enabled,
        "playwright": update.playwright_enabled,
    }
    updated_providers = []
    for provider in current.providers:
        if provider.provider_id == "ddgs":
            provider = replace(provider, enabled=True)
        else:
            provider = replace(
                provider,
                enabled=editable[provider.provider_id],
                **({"model": update.ollama_model} if provider.provider_id == "ollama" else {}),
            )
        updated_providers.append(provider)

    selections = (
        current.selection("model"),
        RoleSelection("search", "ddgs"),
        RoleSelection("retrieval", update.retrieval_order[0], tuple(update.retrieval_order[1:])),
    )
    result = ProviderConfiguration(tuple(updated_providers), selections)
    registry.validate(result)
    return result


def response_from_configuration(configuration: ProviderConfiguration) -> ProviderSettingsResponse:
    ollama = configuration.provider("ollama")
    ddgs = configuration.provider("ddgs")
    scrapling = configuration.provider("scrapling")
    playwright = configuration.provider("playwright")
    search = configuration.selection("search")
    retrieval = configuration.selection("retrieval")
    model = configuration.selection("model")
    return ProviderSettingsResponse(
        ollama=OllamaSettingsResponse(
            enabled=ollama.enabled,
            model=ollama.model,
            endpoint=ollama.base_url,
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
        model=ProviderSelectionResponse(
            primary_id=model.primary_id, fallback_ids=list(model.fallback_ids)
        ),
        search=ProviderSelectionResponse(
            primary_id=search.primary_id, fallback_ids=[]
        ),
        retrieval=ProviderSelectionResponse(
            primary_id=retrieval.primary_id, fallback_ids=list(retrieval.fallback_ids)
        ),
        supported_provider_ids={
            "model": ["ollama"], "search": ["ddgs"],
            "retrieval": ["scrapling", "playwright"],
        },
        runtime_status={item.provider_id: item.state for item in provider_registry.availability_snapshot()},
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
                "SELECT value FROM provider_preferences WHERE id = 1"
            ).fetchone()
    except Exception as exc:
        logger.warning("Provider settings could not be read from SQLite (%s).", type(exc).__name__)
        raise ProviderSettingsPersistenceError("Provider settings storage is unavailable.") from None
    if row is None:
        configuration = default_provider_configuration()
        defaults = update_from_configuration(configuration)
        _persist_provider_settings(defaults, path)
        store.replace(configuration)
        return configuration

    try:
        saved_payload = json.loads(row["value"])
        if isinstance(saved_payload, dict):
            # Milestone 3.1 stored provider switches before model selection was editable.
            saved_payload.setdefault("ollama_model", default_provider_configuration().provider("ollama").model)
        parsed = ProviderSettingsUpdate.model_validate(saved_payload)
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
                """INSERT INTO provider_preferences(id, value, updated_at)
                   VALUES (1, ?, ?)
                   ON CONFLICT(id) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at""",
                (serialized, int(time.time() * 1000)),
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


