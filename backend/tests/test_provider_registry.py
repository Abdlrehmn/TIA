"""The provider registry contains DDGS discovery and independent retrieval roles."""

import unittest
from dataclasses import replace
from unittest.mock import patch

from app.services.provider_registry import (
    ProviderAvailability,
    ProviderConfigurationError,
    ProviderConfigurationStore,
    default_provider_configuration,
    provider_registry,
)
from app.services.web_search import search_web


class ProviderRegistryTests(unittest.TestCase):
    def test_registry_has_no_bing_and_keeps_retrieval_providers(self):
        ids = {item.provider_id for item in provider_registry.registrations()}
        self.assertEqual(ids, {"ollama", "ddgs", "scrapling", "playwright"})
        config = default_provider_configuration()
        self.assertEqual(config.selection("search").ordered_ids, ("ddgs",))
        self.assertEqual(config.selection("retrieval").ordered_ids, ("scrapling", "playwright"))
        with self.assertRaises(ProviderConfigurationError):
            config.provider("bing")

    def test_transient_unavailable_status_does_not_suppress_ddgs_attempt(self):
        config = default_provider_configuration()
        store = ProviderConfigurationStore(provider_registry, config, web_search_enabled=True)
        provider_registry.set_availability(ProviderAvailability("ddgs", state="unavailable"))
        try:
            with patch("app.services.web_search._search_with_ddgs", return_value=[]) as mocked:
                import asyncio
                asyncio.run(search_web("test query", 2, snapshot=store.capture()))
            mocked.assert_awaited_once()
        finally:
            provider_registry.set_availability(ProviderAvailability("ddgs"))


if __name__ == "__main__":
    unittest.main()
