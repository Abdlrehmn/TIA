"""Mocked DDGS discovery tests; no live network calls are made."""

import asyncio
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from app.services import web_search
from app.services.provider_registry import ProviderConfigurationStore, default_provider_configuration, provider_configuration_store


class DDGSSearchTests(unittest.IsolatedAsyncioTestCase):
    def snapshot(self):
        return ProviderConfigurationStore(
            provider_configuration_store._registry,
            default_provider_configuration(),
            web_search_enabled=True,
        ).capture()

    def fake_ddgs(self, rows):
        provider = MagicMock()
        provider.__enter__.return_value = provider
        provider.__exit__.return_value = False
        provider.text.return_value = rows
        return provider

    async def test_successful_results_are_validated_and_deduplicated(self):
        rows = [
            {"title": "Python docs", "href": "https://docs.python.org/3/", "body": "Python documentation."},
            {"title": "Duplicate", "href": "https://docs.python.org/3", "body": "Same URL."},
            {"title": "Private", "href": "http://127.0.0.1/admin", "body": "unsafe"},
            {"title": "Bad scheme", "href": "javascript:alert(1)", "body": "unsafe"},
            {"title": "Missing fields", "href": "https://example.com"},
        ]
        provider = self.fake_ddgs(rows)
        with patch.object(web_search, "DDGS", return_value=provider):
            results = await web_search._search_with_ddgs("Python documentation", 5)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0].url, "https://docs.python.org/3/")
        self.assertEqual(results[0].snippet, "Python documentation.")

    async def test_empty_results_are_not_provider_errors(self):
        with patch.object(web_search, "DDGS", return_value=self.fake_ddgs([])):
            self.assertEqual(await web_search._search_with_ddgs("nothing", 3), [])

    async def test_network_and_rate_limit_failures_are_reported(self):
        for error in (OSError("offline"), RuntimeError("429 rate limited")):
            provider = self.fake_ddgs([])
            provider.text.side_effect = error
            with self.subTest(error=type(error).__name__), patch.object(web_search, "DDGS", return_value=provider):
                with self.assertRaises(web_search.WebSearchProviderError):
                    await web_search._search_with_ddgs("query", 3)

    async def test_timeout_is_reported_distinctly(self):
        async def timeout(awaitable, **_kwargs):
            awaitable.close()
            raise asyncio.TimeoutError

        with patch.object(web_search.asyncio, "wait_for", new=timeout):
            with self.assertRaises(web_search.WebSearchTimeoutError):
                await web_search._search_with_ddgs("query", 3)

    async def test_success_is_relevance_filtered_and_query_only_uses_ddgs(self):
        rows = [
            {"title": "Python latest release", "href": "https://www.python.org/downloads/", "body": "Latest Python version."},
            {"title": "Dance video", "href": "https://example.com/dance", "body": "Trending dance clips."},
        ]
        provider = self.fake_ddgs(rows)
        with patch.object(web_search, "DDGS", return_value=provider):
            results = await web_search.search_web("latest Python version", 5, snapshot=self.snapshot())
        self.assertEqual([item.title for item in results], ["Python latest release"])
        provider.text.assert_called_once()

    async def test_search_failure_propagates_to_caller(self):
        with patch.object(web_search, "_search_with_ddgs", new=AsyncMock(side_effect=web_search.WebSearchProviderError("failed"))):
            with self.assertRaises(web_search.WebSearchProviderError):
                await web_search.search_web("query", 3, snapshot=self.snapshot())


if __name__ == "__main__":
    unittest.main()
