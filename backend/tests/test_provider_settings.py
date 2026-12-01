"""Provider settings validation, persistence, and snapshot publication tests."""

import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from pydantic import ValidationError

from app import main
from app.core import database
from app.core.database import initialize_database
from app.services.provider_registry import (
    ProviderConfigurationStore,
    provider_configuration_store,
    provider_registry,
    default_provider_configuration,
)
from app.services.provider_settings import (
    ProviderSettingsPersistenceError,
    ProviderSettingsUpdate,
    build_provider_configuration,
    load_saved_provider_settings,
    response_from_configuration,
    update_from_configuration as make_update,
    update_provider_settings,
)


class ProviderSettingsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.configuration = default_provider_configuration()
        self.store = ProviderConfigurationStore(
            provider_registry, self.configuration, web_search_enabled=True
        )
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "tia.sqlite3"
        initialize_database(self.path)

    def tearDown(self) -> None:
        self.temp.cleanup()

    def test_get_response_displays_provider_identity_endpoint_and_order(self):
        response = response_from_configuration(self.configuration)
        self.assertEqual(response.ollama.model, self.configuration.provider("ollama").model)
        self.assertEqual(response.ollama.endpoint, self.configuration.provider("ollama").base_url)
        self.assertEqual(response.search.primary_id, "bing")
        self.assertEqual(response.search.fallback_ids, ["ddgs"])
        self.assertEqual(response.retrieval.primary_id, "scrapling")
        self.assertEqual(response.retrieval.fallback_ids, ["playwright"])
        self.assertTrue(response.bing.scrapling_enabled)
        self.assertTrue(response.bing.browser_fallback_enabled)

    def test_invalid_provider_orders_and_disabled_primaries_are_rejected(self):
        valid = make_update(self.configuration)
        cases = (
            {**valid.model_dump(), "search_order": ["bing", "bing"]},
            {**valid.model_dump(), "retrieval_order": ["scrapling", "scrapling"]},
            {**valid.model_dump(), "bing_enabled": False},
            {
                **valid.model_dump(),
                "bing_scrapling_enabled": False,
                "bing_browser_fallback_enabled": False,
            },
            {**valid.model_dump(), "scrapling_enabled": False},
            {**valid.model_dump(), "bing_enabled": False, "ddgs_enabled": False},
            {**valid.model_dump(), "scrapling_enabled": False, "playwright_enabled": False},
            {**valid.model_dump(), "ollama_model": "arbitrary-model"},
            {**valid.model_dump(), "ollama_endpoint": "http://example.com"},
        )
        for payload in cases:
            with self.subTest(payload=payload), self.assertRaises(ValidationError):
                ProviderSettingsUpdate.model_validate(payload)

    def test_update_persists_allowlisted_fields_and_existing_snapshots_stay_fixed(self):
        before = self.store.capture()
        update = make_update(self.configuration).model_copy(
            update={
                "bing_enabled": False,
                "search_order": ["ddgs", "bing"],
                "playwright_enabled": False,
                "retrieval_order": ["scrapling", "playwright"],
                "bing_browser_fallback_enabled": False,
            }
        )
        changed = update_provider_settings(update, store=self.store, path=self.path)

        self.assertEqual(before.configuration.selection("search").ordered_ids, ("bing", "ddgs"))
        self.assertEqual(self.store.capture().configuration.selection("search").ordered_ids, ("ddgs", "bing"))
        self.assertEqual(self.store.capture().configuration.selection("retrieval").ordered_ids, ("scrapling", "playwright"))
        self.assertFalse(changed.provider("bing").enabled)
        self.assertFalse(changed.provider("playwright").enabled)
        self.assertFalse(changed.provider("bing").browser_fallback_enabled)
        self.assertTrue(changed.provider("bing").scrapling_enabled)
        self.assertEqual(changed.provider("ollama").model, self.configuration.provider("ollama").model)
        self.assertEqual(changed.provider("ollama").base_url, self.configuration.provider("ollama").base_url)

        with closing(sqlite3.connect(self.path)) as connection, connection:
            saved = connection.execute(
                "SELECT value FROM application_settings WHERE key = 'provider_configuration'"
            ).fetchone()[0]
        self.assertNotIn("ollama_model", saved)
        self.assertNotIn("base_url", saved)
        self.assertEqual(json.loads(saved)["bing_browser_fallback_enabled"], False)

        restarted_store = ProviderConfigurationStore(
            provider_registry, default_provider_configuration(), web_search_enabled=True
        )
        loaded = load_saved_provider_settings(store=restarted_store, path=self.path)
        self.assertIsNotNone(loaded)
        self.assertEqual(restarted_store.capture().configuration.selection("search").ordered_ids, ("ddgs", "bing"))
        self.assertFalse(restarted_store.capture().configuration.provider("playwright").enabled)
        self.assertTrue(restarted_store.capture().configuration.provider("bing").scrapling_enabled)
        self.assertFalse(restarted_store.capture().configuration.provider("bing").browser_fallback_enabled)

    def test_failed_persistence_does_not_publish_new_configuration(self):
        update = make_update(self.configuration).model_copy(
            update={"search_order": ["ddgs", "bing"]}
        )
        missing_schema = Path(self.temp.name) / "uninitialized.sqlite3"
        with self.assertRaises(ProviderSettingsPersistenceError):
            update_provider_settings(update, store=self.store, path=missing_schema)
        self.assertEqual(self.store.capture().configuration.selection("search").ordered_ids, ("bing", "ddgs"))

    def test_missing_saved_row_keeps_environment_defaults(self):
        loaded = load_saved_provider_settings(store=self.store, path=self.path)
        self.assertIsNone(loaded)
        self.assertEqual(self.store.capture().configuration, self.configuration)

    def test_settings_routes_are_registered_and_return_current_state(self):
        routes = {
            (route.path, method)
            for route in main.app.routes
            for method in getattr(route, "methods", set())
        }
        self.assertIn(("/api/v1/providers/settings", "GET"), routes)
        self.assertIn(("/api/v1/providers/settings", "PUT"), routes)
        response = main.get_provider_settings()
        self.assertEqual(response.search.primary_id, "bing")
        self.assertEqual(response.retrieval.primary_id, "scrapling")

    def test_authenticated_put_route_persists_then_serves_latest_settings(self):
        from tests.test_api_auth import invoke_app

        initial = provider_configuration_store.capture().configuration
        update = make_update(initial).model_copy(
            update={"search_order": ["ddgs", "bing"], "bing_enabled": True}
        )
        body = update.model_dump_json().encode("utf-8")
        token = "P" * 43
        with tempfile.TemporaryDirectory() as temporary:
            database_path = Path(temporary) / "settings.sqlite3"
            try:
                with patch.object(database, "DATABASE_PATH", database_path):
                    initialize_database()
                    with patch.dict("os.environ", {"TIA_API_TOKEN": token}, clear=False):
                        status, _, response_body = invoke_app(
                            "/api/v1/providers/settings",
                            method="PUT",
                            token=token,
                            headers=[(b"content-type", b"application/json")],
                            body=body,
                        )
                        self.assertEqual(status, 200, response_body)
                        status, _, response_body = invoke_app(
                            "/api/v1/providers/settings", token=token
                        )
                        self.assertEqual(status, 200, response_body)
                restarted_store = ProviderConfigurationStore(
                    provider_registry, default_provider_configuration(), web_search_enabled=True
                )
                restored = load_saved_provider_settings(
                    store=restarted_store, path=database_path
                )
                self.assertIsNotNone(restored)
                self.assertEqual(
                    restarted_store.capture().configuration.selection("search").ordered_ids,
                    ("ddgs", "bing"),
                )
            finally:
                provider_configuration_store.replace(initial)


if __name__ == "__main__":
    unittest.main()
