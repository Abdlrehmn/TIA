"""DDGS-only provider settings validation and persistence tests."""

import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from pydantic import ValidationError

from app.core import database
from app.core.database import initialize_database
from app.services.provider_registry import (
    ProviderConfigurationStore,
    default_provider_configuration,
    provider_registry,
)
from app.services.provider_settings import (
    ProviderSettingsUpdate,
    load_saved_provider_settings,
    response_from_configuration,
    update_from_configuration,
    update_provider_settings,
)


class ProviderSettingsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "tia.sqlite3"
        initialize_database(self.path)
        self.configuration = default_provider_configuration()
        self.store = ProviderConfigurationStore(provider_registry, self.configuration, web_search_enabled=True)

    def tearDown(self):
        self.temp.cleanup()

    def test_response_exposes_only_ddgs_search_and_separate_retrieval(self):
        response = response_from_configuration(self.configuration)
        self.assertEqual(response.search.primary_id, "ddgs")
        self.assertEqual(response.search.fallback_ids, [])
        self.assertEqual(response.supported_provider_ids["search"], ["ddgs"])
        self.assertFalse(hasattr(response, "bing"))
        self.assertEqual(response.retrieval.primary_id, "scrapling")
        self.assertEqual(response.retrieval.fallback_ids, ["playwright"])

    def test_update_rejects_search_order_other_than_ddgs(self):
        valid = update_from_configuration(self.configuration).model_dump()
        for order in (["bing", "ddgs"], ["ddgs", "ddgs"], []):
            with self.subTest(order=order), self.assertRaises(ValidationError):
                ProviderSettingsUpdate.model_validate({**valid, "search_order": order})
        with self.assertRaises(ValidationError):
            ProviderSettingsUpdate.model_validate({**valid, "ddgs_enabled": False})

    def test_settings_persist_across_restart_with_conversations_table_untouched(self):
        update = update_from_configuration(self.configuration)
        update = update.model_copy(update={"ollama_model": "qwen3:4b-custom"})
        changed = update_provider_settings(update, store=self.store, path=self.path)
        self.assertEqual(changed.provider("ollama").model, "qwen3:4b-custom")
        restarted = ProviderConfigurationStore(provider_registry, default_provider_configuration(), web_search_enabled=True)
        loaded = load_saved_provider_settings(store=restarted, path=self.path)
        self.assertEqual(loaded.provider("ollama").model, "qwen3:4b-custom")
        self.assertEqual(loaded.selection("search").ordered_ids, ("ddgs",))
        with closing(sqlite3.connect(self.path)) as connection:
            self.assertEqual(connection.execute("SELECT count(*) FROM conversations").fetchone()[0], 0)

    def test_legacy_bing_preferences_normalize_without_losing_other_settings(self):
        legacy = {
            "ollama_enabled": True,
            "ollama_model": "qwen3:4b",
            "bing_enabled": False,
            "bing_scrapling_enabled": False,
            "bing_browser_fallback_enabled": False,
            "ddgs_enabled": True,
            "scrapling_enabled": False,
            "playwright_enabled": True,
            "search_order": ["bing", "ddgs"],
            "retrieval_order": ["playwright", "scrapling"],
        }
        legacy_path = self.path.with_name("legacy-v4.sqlite3")
        with closing(sqlite3.connect(legacy_path)) as connection, connection:
            for version in range(1, 5):
                database.MIGRATIONS[version](connection)
                connection.execute(f"PRAGMA user_version={version}")
            connection.execute("INSERT INTO provider_preferences(id,value,updated_at) VALUES(1,?,1)", (json.dumps(legacy),))
        initialize_database(legacy_path)
        with closing(sqlite3.connect(legacy_path)) as connection:
            value = json.loads(connection.execute("SELECT value FROM provider_preferences WHERE id=1").fetchone()[0])
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 6)
        self.assertNotIn("bing_enabled", value)
        self.assertEqual(value["search_order"], ["ddgs"])
        self.assertEqual(value["retrieval_order"], ["playwright", "scrapling"])
        restored = load_saved_provider_settings(store=self.store, path=legacy_path)
        self.assertEqual(restored.selection("retrieval").ordered_ids, ("playwright", "scrapling"))


if __name__ == "__main__":
    unittest.main()
