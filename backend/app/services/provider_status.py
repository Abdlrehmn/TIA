"""On-demand, bounded availability checks for registered providers."""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from urllib.request import Request, urlopen

from app.services.provider_registry import (
    DDGSProviderConfig,
    OllamaProviderConfig,
    PlaywrightProviderConfig,
    ProviderAvailability,
    ProviderRequestSnapshot,
    ScraplingProviderConfig,
    provider_configuration_store,
    provider_registry,
)
from app.services.web_content import web_content_retriever
from app.services.web_search import _ddgs_search

logger = logging.getLogger(__name__)

_STATUS_QUERY = "current technology news"
_STATUS_PAGE = "https://www.iana.org/"
_STATUS_TIMEOUT_SECONDS = 15
_Probe = Callable[[], Awaitable[object]]


def _check_ollama(base_url: str) -> None:
    """Probe only the configured loopback Ollama endpoint."""
    request = Request(f"{base_url}/api/tags", headers={"Accept": "application/json"})
    with urlopen(request, timeout=3) as response:
        payload = json.loads(response.read(1_000_001))
    if not isinstance(payload, dict) or not isinstance(payload.get("models"), list):
        raise ValueError("Invalid local model response")


async def _check_one(
    provider_id: str,
    probe: _Probe,
    timeout_seconds: float = _STATUS_TIMEOUT_SECONDS,
) -> None:
    try:
        await asyncio.wait_for(probe(), timeout=timeout_seconds)
        state = "available"
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        state = "unavailable"
        logger.info("Provider availability check failed for %s (%s).", provider_id, type(exc).__name__)
    provider_registry.set_availability(
        ProviderAvailability(
            provider_id=provider_id,
            state=state,
            checked_at=datetime.now(UTC),
        )
    )


async def check_provider_availability(
    snapshot: ProviderRequestSnapshot | None = None,
) -> dict[str, str]:
    """Probe each registered local/remote adapter through its bounded safe path.

    Search checks use a fixed, non-user query. Page retrieval probes use a fixed
    public URL and the same DNS pinning / public-only browser routing as normal
    retrieval. Runtime results remain in memory and are never stored as settings.
    """
    request_snapshot = snapshot or provider_configuration_store.capture()
    configuration = request_snapshot.configuration
    ollama = configuration.provider("ollama")
    assert isinstance(ollama, OllamaProviderConfig)
    ddgs = configuration.provider("ddgs")
    scrapling = configuration.provider("scrapling")
    playwright = configuration.provider("playwright")
    assert isinstance(ddgs, DDGSProviderConfig)
    assert isinstance(scrapling, ScraplingProviderConfig)
    assert isinstance(playwright, PlaywrightProviderConfig)

    await asyncio.gather(
        _check_one("ollama", lambda: asyncio.to_thread(_check_ollama, ollama.base_url)),
        _check_one("ddgs", lambda: asyncio.to_thread(_ddgs_search, _STATUS_QUERY, 1, ddgs)),
        _check_one("scrapling", lambda: web_content_retriever._fetch_with_scrapling(_STATUS_PAGE, scrapling)),
        _check_one("playwright", lambda: web_content_retriever._fetch_with_browser(_STATUS_PAGE, playwright)),
    )
    return {
        item.provider_id: item.state
        for item in provider_registry.availability_snapshot()
    }
