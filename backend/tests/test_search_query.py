"""Query extraction and relevance regressions for instruction-laden searches."""

import asyncio
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from app import main
from app.services.search_intent import extract_search_query, needs_web_search
from app.services.search_relevance import assess_result, extract_query_terms, filter_relevant_results
from app.services.web_search import WebSearchResult


PYTHON_QUESTION = "What is the latest stable Python version as of today?"
INSTRUCTION_LADEN_PYTHON = (
    "What is the latest stable Python version as of today? "
    "Use live web search and provide clickable sources."
)


class SearchQueryExtractionTests(unittest.TestCase):
    def test_exact_instruction_laden_python_question_extracts_only_topic(self):
        self.assertEqual(extract_search_query(INSTRUCTION_LADEN_PYTHON), PYTHON_QUESTION)
        self.assertTrue(needs_web_search(INSTRUCTION_LADEN_PYTHON))

    def test_bare_python_version_question_is_preserved(self):
        self.assertEqual(extract_search_query(PYTHON_QUESTION), PYTHON_QUESTION)

    def test_clickable_source_request_is_removed_without_losing_topic(self):
        message = "What is the latest stable Python version? Please provide clickable sources."
        self.assertEqual(
            extract_search_query(message),
            "What is the latest stable Python version?",
        )

    def test_different_current_information_query_keeps_its_subject(self):
        message = "What are the latest AI developments? Use web search and cite sources."
        self.assertEqual(extract_search_query(message), "What are the latest AI developments?")

    def test_common_chat_abbreviation_does_not_become_a_relevance_topic(self):
        message = "hey tell me abt today news"
        topic = extract_search_query(message)
        self.assertEqual(topic, "hey tell me about today news")
        self.assertTrue(needs_web_search(message))
        headline = WebSearchResult(
            "Pakistan news today",
            "https://www.bbc.com/news",
            "Latest headlines and breaking news from Pakistan.",
            None,
        )
        self.assertEqual(extract_query_terms(topic), extract_query_terms("today news"))
        self.assertEqual(filter_relevant_results(topic, [headline]), [headline])

    def test_roman_urdu_topic_survives_english_source_instruction(self):
        message = "Aaj Lahore ka mausam kaisa hai? Please provide clickable sources."
        self.assertEqual(extract_search_query(message), "Aaj Lahore ka mausam kaisa hai?")

    def test_browsing_prefix_keeps_the_actual_search_topic(self):
        message = "Search the web for the latest Python release and provide sources."
        self.assertEqual(extract_search_query(message), "the latest Python release")

    def test_chat_passes_extracted_query_to_search(self):
        request = MagicMock()
        request.is_disconnected = AsyncMock(return_value=False)

        async def run():
            with (
                patch.object(main.provider_configuration_store, "_web_search_enabled", True),
                patch("app.main.search_web", new=AsyncMock(return_value=[])) as search,
            ):
                response = await main.stream_message(
                    main.TestMessageRequest(message=INSTRUCTION_LADEN_PYTHON),
                    request,
                )
                async for _ in response.body_iterator:
                    pass
            search.assert_awaited_once()
            self.assertEqual(search.await_args.args[0], PYTHON_QUESTION)

        asyncio.run(run())

    def test_chat_sends_normalized_abbreviation_to_search(self):
        request = MagicMock()
        request.is_disconnected = AsyncMock(return_value=False)

        async def run():
            with (
                patch.object(main.provider_configuration_store, "_web_search_enabled", True),
                patch("app.main.search_web", new=AsyncMock(return_value=[])) as search,
            ):
                response = await main.stream_message(
                    main.TestMessageRequest(message="tell me abt today news"),
                    request,
                )
                async for _ in response.body_iterator:
                    pass
            search.assert_awaited_once()
            self.assertEqual(search.await_args.args[0], "tell me about today news")

        asyncio.run(run())


class ExtractedQueryRelevanceTests(unittest.TestCase):
    def test_citation_instructions_do_not_make_valid_python_results_irrelevant(self):
        topic = extract_search_query(INSTRUCTION_LADEN_PYTHON)
        terms = {term.text for term in extract_query_terms(topic)}
        self.assertIn("python", terms)
        self.assertNotIn("clickable", terms)
        self.assertNotIn("source", terms)
        self.assertNotIn("search", terms)

        python_result = WebSearchResult(
            "Download Python",
            "https://www.python.org/downloads/",
            "The latest stable Python release is available here.",
            None,
        )
        irrelevant_result = WebSearchResult(
            "TikTok trends and new app features",
            "https://example.com/tiktok",
            "Latest stable updates for short video creators.",
            None,
        )
        candidates = [irrelevant_result, python_result]
        relevant = filter_relevant_results(topic, candidates)

        self.assertEqual(len(candidates), 2)
        self.assertEqual(relevant, [python_result])
        self.assertTrue(assess_result(topic, python_result.title, python_result.snippet, python_result.url).accepted)
        self.assertFalse(assess_result(topic, irrelevant_result.title, irrelevant_result.snippet, irrelevant_result.url).accepted)


if __name__ == "__main__":
    unittest.main()
