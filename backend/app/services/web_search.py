"""DDGS search discovery and validated result handling."""

import asyncio
import logging
import re
import unicodedata
from dataclasses import dataclass, field
from html import unescape
from urllib.parse import urlsplit, urlunsplit

from ddgs import DDGS

from app.core.config import WEB_SEARCH_MAX_RESULTS, WEB_SEARCH_TIMEOUT_SECONDS
from app.services.search_relevance import filter_relevant_results
from app.services.network_safety import valid_http_url as _valid_http_url
from app.services.provider_registry import (
    DDGSProviderConfig,
    ProviderConfigurationError,
    ProviderRequestSnapshot,
    provider_configuration_store,
)

logger = logging.getLogger(__name__)

_MAX_TITLE_CHARS = 300
_MAX_SNIPPET_CHARS = 1_000



class WebSearchError(Exception):
    """Base class for sanitized web-search failures."""


class WebSearchTimeoutError(WebSearchError):
    """Raised when DDGS exceeds its bounded request time."""


class WebSearchProviderError(WebSearchError):
    """Raised when DDGS fails or returns malformed data."""


@dataclass(frozen=True, slots=True)
class WebSearchResult:
    """Validated search result; snippets remain untrusted external text."""

    title: str
    url: str
    snippet: str
    published: str | None
    content: str | None = None
    # Diagnostic only ("scrapling" or "playwright" when page text was retrieved);
    # excluded from equality so it never changes result identity.
    retrieval: str | None = field(default=None, compare=False)


def _clean_text(value: str, limit: int) -> str:
    clean = unescape(value)
    clean = "".join(
        char for char in clean
        if char in "\t\n\r" or not unicodedata.category(char).startswith("C")
    )
    clean = re.sub(r"\s+", " ", clean).strip()
    clean = re.sub(r"\s+([,.;:!?])", r"\1", clean)
    return clean[:limit]


def _canonical_url(url: str) -> str:
    parsed = urlsplit(url)
    host = (parsed.hostname or "").lower().rstrip(".")
    if ":" in host:
        host = f"[{host}]"
    port = parsed.port
    default_port = (parsed.scheme == "https" and port == 443) or (parsed.scheme == "http" and port == 80)
    netloc = host if port is None or default_port else f"{host}:{port}"
    return urlunsplit((parsed.scheme.lower(), netloc, parsed.path.rstrip("/"), parsed.query, ""))


async def search_web(
    query: str,
    max_results: int,
    *,
    relevant_only: bool = True,
    snapshot: ProviderRequestSnapshot | None = None,
) -> list[WebSearchResult]:
    """Search DDGS only; runtime status never suppresses an attempted request."""
    request_snapshot = snapshot or provider_configuration_store.capture()
    if not request_snapshot.web_search_enabled:
        raise WebSearchProviderError("Web search is disabled.")
    settings = request_snapshot.configuration.provider("ddgs")
    if not isinstance(settings, DDGSProviderConfig) or not settings.enabled:
        raise WebSearchProviderError("DDGS search is disabled.")
    # Do not consult runtime availability here: a transient probe failure must
    # never permanently prevent the actual user request from being attempted.
    results = await _search_with_ddgs(query, max_results, settings)
    return results if not relevant_only else filter_relevant_results(query, results)


def _ddgs_search(
    query: str,
    max_results: int,
    settings: DDGSProviderConfig | None = None,
) -> list[WebSearchResult]:
    """Fetch bounded DDGS results and validate text and public HTTP URLs."""
    if settings is None:
        candidate = provider_configuration_store.capture().configuration.provider("ddgs")
        if not isinstance(candidate, DDGSProviderConfig):
            raise ProviderConfigurationError("DDGS provider configuration is invalid.")
        settings = candidate
    limit = min(max(1, max_results), settings.max_results, WEB_SEARCH_MAX_RESULTS)
    with DDGS(timeout=min(settings.timeout_seconds, WEB_SEARCH_TIMEOUT_SECONDS)) as provider:
        raw_results = provider.text(
            query,
            region=settings.region,
            safesearch=settings.safesearch,
            max_results=limit,
        )

    results: list[WebSearchResult] = []
    seen: set[str] = set()
    for item in raw_results or []:
        if not isinstance(item, dict):
            logger.warning("DDGS returned a malformed result item.")
            continue
        title = _clean_text(str(item.get("title") or ""), _MAX_TITLE_CHARS)
        snippet = _clean_text(str(item.get("body") or ""), _MAX_SNIPPET_CHARS)
        url = _valid_http_url(item.get("href") or item.get("url"))
        if not title or not snippet or url is None:
            continue
        canonical = _canonical_url(url)
        if canonical in seen:
            continue
        seen.add(canonical)
        results.append(WebSearchResult(
            title=title,
            url=url,
            snippet=snippet,
            published=_clean_text(str(item["date"]), 100) if item.get("date") else None,
        ))
        if len(results) >= limit:
            break
    return results


async def _search_with_ddgs(
    query: str,
    max_results: int,
    settings: DDGSProviderConfig | None = None,
) -> list[WebSearchResult]:
    """Run one bounded DDGS attempt and report failures distinctly from emptiness."""
    if settings is None:
        candidate = provider_configuration_store.capture().configuration.provider("ddgs")
        if not isinstance(candidate, DDGSProviderConfig):
            raise ProviderConfigurationError("DDGS provider configuration is invalid.")
        settings = candidate
    try:
        return await asyncio.wait_for(
            asyncio.to_thread(_ddgs_search, query, max_results, settings),
            timeout=min(settings.timeout_seconds, WEB_SEARCH_TIMEOUT_SECONDS) + 2,
        )
    except asyncio.TimeoutError:
        logger.warning("DDGS search timed out.")
        raise WebSearchTimeoutError("DDGS search timed out.") from None
    except Exception as exc:
        logger.warning("DDGS search failed (%s).", type(exc).__name__)
        raise WebSearchProviderError("DDGS search is unavailable.") from None
