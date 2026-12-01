"""Provider registry contracts, defaults, and request-snapshot tests."""

import asyncio
import json
import unittest
from dataclasses import FrozenInstanceError, replace
from unittest.mock import AsyncMock, patch

from app import main
from app.services import web_search
from app.services.provider_registry import (
    BingProviderConfig,
    ProviderAvailability,
    ProviderConfigurationError,
    ProviderConfigurationStore,
    RoleSelection,
    provider_configuration_store,
    provider_registry,
)


class ProviderRegistryContractTests(unittest.TestCase):
    def setUp(self) -> None:
        self.snapshot = provider_configuration_store.capture()
        self.configuration = self.snapshot.configuration

    def test_registry_registers_and_looks_up_only_implemented_providers(self):
        registrations = {item.provider_id: item for item in provider_registry.registrations()}
        self.assertEqual(
            set(registrations),
            {"ollama", "bing", "ddgs", "scrapling", "playwright"},
        )
        self.assertEqual(provider_registry.get("ollama", "model").display_name, "Ollama")
        self.assertEqual(provider_registry.get("bing", "search").display_name, "Bing")
        self.assertEqual(provider_registry.get("ddgs", "search").display_name, "DDGS")
        self.assertEqual(provider_registry.get("scrapling", "retrieval").display_name, "Scrapling")
        self.assertEqual(provider_registry.get("playwright", "retrieval").display_name, "Playwright")
        with self.assertRaises(ProviderConfigurationError):
            provider_registry.get("patchright")

    def test_unknown_provider_and_invalid_role_provider_pair_are_rejected(self):
        with self.assertRaises(ProviderConfigurationError):
            provider_registry.get("unknown-provider")
        invalid = replace(
            self.configuration,
            selections=(
                self.configuration.selection("model"),
                RoleSelection("search", "ollama"),
                self.configuration.selection("retrieval"),
            ),
        )
        with self.assertRaises(ProviderConfigurationError):
            provider_registry.validate(invalid)

    def test_default_configuration_preserves_current_provider_order_and_qwen_model(self):
        self.assertEqual(self.configuration.selection("model").ordered_ids, ("ollama",))
        self.assertEqual(self.configuration.provider("ollama").model, "qwen3:4b")
        self.assertTrue(self.configuration.provider("ollama").enabled)
        self.assertEqual(self.configuration.selection("search").ordered_ids, ("bing", "ddgs"))
        self.assertTrue(self.configuration.provider("bing").enabled)
        self.assertTrue(self.configuration.provider("ddgs").enabled)
        bing = self.configuration.provider("bing")
        self.assertIsInstance(bing, BingProviderConfig)
        self.assertTrue(bing.scrapling_enabled)
        self.assertTrue(bing.browser_fallback_enabled)
        self.assertEqual(self.configuration.selection("retrieval").ordered_ids, ("scrapling", "playwright"))

    def test_disabled_primary_is_skipped_and_all_disabled_produces_no_selection(self):
        providers = tuple(
            replace(provider, enabled=False) if provider.provider_id == "bing" else provider
            for provider in self.configuration.providers
        )
        config_with_disabled_primary = replace(self.configuration, providers=providers)
        store = ProviderConfigurationStore(provider_registry, config_with_disabled_primary, web_search_enabled=True)
        self.assertEqual(store.capture().enabled_provider_ids("search"), ("ddgs",))

        providers = tuple(
            replace(provider, enabled=False)
            if provider.provider_id in {"bing", "ddgs"}
            else provider
            for provider in self.configuration.providers
        )
        all_disabled = replace(self.configuration, providers=providers)
        store = ProviderConfigurationStore(provider_registry, all_disabled, web_search_enabled=True)
        snapshot = store.capture()
        self.assertEqual(snapshot.enabled_provider_ids("search"), ())

        async def search():
            with self.assertRaises(web_search.WebSearchProviderError):
                await web_search.search_web("query", 5, snapshot=snapshot)

        asyncio.run(search())

    def test_fallback_order_is_preserved_and_configured_explicitly(self):
        self.assertEqual(
            self.configuration.selection("search").ordered_ids,
            ("bing", "ddgs"),
        )
        self.assertEqual(
            self.configuration.selection("retrieval").ordered_ids,
            ("scrapling", "playwright"),
        )
        reordered = replace(
            self.configuration,
            selections=(
                self.configuration.selection("model"),
                RoleSelection("search", "ddgs", ("bing",)),
                self.configuration.selection("retrieval"),
            ),
        )
        store = ProviderConfigurationStore(provider_registry, reordered, web_search_enabled=True)
        self.assertEqual(store.capture().enabled_provider_ids("search"), ("ddgs", "bing"))

    def test_request_snapshot_remains_immutable_after_configuration_replacement(self):
        changed_providers = tuple(
            replace(provider, enabled=False) if provider.provider_id == "bing" else provider
            for provider in self.configuration.providers
        )
        updated = replace(self.configuration, providers=changed_providers)
        store = ProviderConfigurationStore(provider_registry, self.configuration, web_search_enabled=True)
        before = store.capture()
        store.replace(updated)
        after = store.capture()

        self.assertEqual(before.configuration.provider("bing").enabled, True)
        self.assertEqual(after.configuration.provider("bing").enabled, False)
        self.assertLess(before.generation, after.generation)
        with self.assertRaises(FrozenInstanceError):
            before.generation = 100

    def test_search_and_retrieval_playwright_switches_are_independent(self):
        def change_config(*, bing_browser: bool, retrieval_browser: bool):
            changed = tuple(
                replace(provider, browser_fallback_enabled=bing_browser)
                if provider.provider_id == "bing"
                else replace(provider, enabled=retrieval_browser)
                if provider.provider_id == "playwright"
                else provider
                for provider in self.configuration.providers
            )
            return replace(self.configuration, providers=changed)

        search_browser_only = change_config(bing_browser=True, retrieval_browser=False)
        store = ProviderConfigurationStore(provider_registry, search_browser_only, web_search_enabled=True)
        snapshot = store.capture()
        self.assertTrue(snapshot.configuration.provider("bing").browser_fallback_enabled)
        self.assertNotIn("playwright", snapshot.enabled_provider_ids("retrieval"))

        retrieval_browser_only = change_config(bing_browser=False, retrieval_browser=True)
        store.replace(retrieval_browser_only)
        snapshot = store.capture()
        self.assertFalse(snapshot.configuration.provider("bing").browser_fallback_enabled)
        self.assertIn("playwright", snapshot.enabled_provider_ids("retrieval"))

    def test_runtime_availability_is_separate_from_saved_provider_configuration(self):
        availability = ProviderAvailability("bing", state="unavailable")
        provider_registry.set_availability(availability)
        try:
            snapshot = provider_configuration_store.capture()
            self.assertEqual(snapshot.availability_for("bing").state, "unavailable")
            self.assertTrue(snapshot.configuration.provider("bing").enabled)
        finally:
            provider_registry.set_availability(ProviderAvailability("bing"))

    def test_unavailable_primary_is_skipped_for_the_enabled_fallback(self):
        ddgs_results = [web_search.WebSearchResult("Title", "https://example.com", "Snippet", None)]

        async def run():
            provider_registry.set_availability(ProviderAvailability("bing", state="unavailable"))
            try:
                with (
                    patch.object(web_search.search_provider, "search", new=AsyncMock()) as bing,
                    patch.object(web_search, "_search_with_ddgs", new=AsyncMock(return_value=ddgs_results)) as ddgs,
                ):
                    results = await web_search.search_web(
                        "query", 5, snapshot=provider_configuration_store.capture()
                    )
                bing.assert_not_awaited()
                ddgs.assert_awaited_once()
                return results
            finally:
                provider_registry.set_availability(ProviderAvailability("bing"))

        self.assertEqual(asyncio.run(run()), ddgs_results)

    def test_disabled_bing_selection_uses_enabled_ddgs_without_calling_bing(self):
        providers = tuple(
            replace(provider, enabled=False) if provider.provider_id == "bing" else provider
            for provider in self.configuration.providers
        )
        store = ProviderConfigurationStore(
            provider_registry,
            replace(self.configuration, providers=providers),
            web_search_enabled=True,
        )
        ddgs_results = [web_search.WebSearchResult("Title", "https://example.com", "Snippet", None)]

        async def run():
            with (
                patch.object(web_search.search_provider, "search", new=AsyncMock()) as bing,
                patch.object(web_search, "_search_with_ddgs", new=AsyncMock(return_value=ddgs_results)) as ddgs,
            ):
                results = await web_search.search_web("query", 5, snapshot=store.capture())
            bing.assert_not_awaited()
            ddgs.assert_awaited_once()
            return results

        self.assertEqual(asyncio.run(run()), ddgs_results)

    def test_ollama_request_uses_the_model_from_its_captured_snapshot(self):
        request = main.ollama_chat_request(
            main.TestMessageRequest(message="hello"),
            stream=False,
            snapshot=self.snapshot,
        )
        payload = json.loads(request.data)
        self.assertEqual(payload["model"], "qwen3:4b")
        self.assertTrue(request.full_url.endswith("/api/chat"))


if __name__ == "__main__":
    unittest.main()
