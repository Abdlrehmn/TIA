"""Bounded provider availability checks remain runtime-only state."""

import asyncio
import json
import unittest
from unittest.mock import AsyncMock, patch

from app import main
from app.services import provider_status
from app.services.provider_registry import ProviderAvailability, provider_registry


class ProviderStatusTests(unittest.TestCase):
    def tearDown(self):
        for registration in provider_registry.registrations():
            provider_registry.set_availability(ProviderAvailability(registration.provider_id))

    def test_status_checks_update_each_registered_provider_independently(self):
        with (
            patch.object(provider_status, "_check_ollama"),
            patch.object(provider_status, "_ddgs_search", return_value=[]),
            patch.object(provider_status.web_content_retriever, "_fetch_with_scrapling", new=AsyncMock(return_value=("IANA", "text"))),
            patch.object(provider_status.web_content_retriever, "_fetch_with_browser", new=AsyncMock(return_value=("IANA", "text"))),
        ):
            statuses = asyncio.run(provider_status.check_provider_availability())

        self.assertEqual(
            statuses,
            {"ollama": "available", "ddgs": "available", "scrapling": "available", "playwright": "available"},
        )
        self.assertTrue(all(item.checked_at is not None for item in provider_registry.availability_snapshot()))

    def test_failed_provider_is_offline_without_failing_other_checks(self):
        with (
            patch.object(provider_status, "_check_ollama"),
            patch.object(provider_status, "_ddgs_search", side_effect=OSError("temporary network failure")),
            patch.object(provider_status.web_content_retriever, "_fetch_with_scrapling", new=AsyncMock(return_value=("IANA", "text"))),
            patch.object(provider_status.web_content_retriever, "_fetch_with_browser", new=AsyncMock(return_value=("IANA", "text"))),
        ):
            statuses = asyncio.run(provider_status.check_provider_availability())

        self.assertEqual(statuses["ddgs"], "unavailable")
        self.assertEqual(statuses["scrapling"], "available")

    def test_authenticated_status_api_returns_provider_states(self):
        from tests.test_api_auth import invoke_app

        with (
            patch.dict("os.environ", {"TIA_API_TOKEN": "A" * 43}, clear=False),
            patch("app.main.check_provider_availability", new=AsyncMock(return_value={})),
        ):
            status, _, body = invoke_app(
                "/api/v1/settings/providers/check",
                method="POST",
                token="A" * 43,
                headers=[(b"content-type", b"application/json")],
                body=b"{}",
            )
        self.assertEqual(status, 200, body)
        payload = json.loads(body)
        self.assertNotIn("bing", payload["runtime_status"])


if __name__ == "__main__":
    unittest.main()
