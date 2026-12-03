"""Search audit regressions for Roman Urdu relevance and query intent."""

import unittest

from app.services.chat_context import build_ollama_messages
from app.services.search_intent import extract_search_query, needs_web_search
from app.services.search_relevance import filter_relevant_results
from app.services.web_search import WebSearchResult


class RomanUrduRelevanceTests(unittest.TestCase):
    @staticmethod
    def result(title, url, snippet):
        return WebSearchResult(title, url, snippet, None)

    def test_roman_urdu_news_request_keeps_english_news_results(self):
        news = self.result("Latest news from Pakistan", "https://example.com/news", "Headlines and reports.")
        unrelated = self.result("Dance trends", "https://example.com/dance", "Short videos.")
        self.assertEqual(filter_relevant_results("aaj ki taaza khabrein", [unrelated, news]), [news])

    def test_roman_urdu_weather_request_matches_named_city(self):
        weather = self.result("Karachi weather forecast", "https://example.com/karachi", "Temperatures this week.")
        lahore = self.result("Lahore weather forecast", "https://example.com/lahore", "Temperatures this week.")
        self.assertEqual(filter_relevant_results("Karachi ka mausam kaisa hai", [lahore, weather]), [weather])

    def test_roman_urdu_price_request_requires_named_subject(self):
        bitcoin = self.result("Bitcoin price today", "https://example.com/btc", "Live chart.")
        ethereum = self.result("Ethereum price today", "https://example.com/eth", "Live chart.")
        self.assertEqual(filter_relevant_results("bitcoin ki qeemat", [ethereum, bitcoin]), [bitcoin])


class SearchIntentTests(unittest.TestCase):
    def test_abt_expands_without_becoming_a_topic(self):
        self.assertEqual(extract_search_query("abt latest news"), "about latest news")
        self.assertTrue(needs_web_search("abt latest news"))
        self.assertFalse(needs_web_search("abt python decorators"))

    def test_roman_urdu_current_information_triggers_search(self):
        self.assertTrue(needs_web_search("Aaj ki taaza khabrein batao"))

    def test_browsing_instructions_are_removed_from_query(self):
        message = "What is the latest stable Python version as of today?\nUse live web search and provide clickable sources."
        self.assertEqual(extract_search_query(message), "What is the latest stable Python version as of today?")


class SearchPromptTests(unittest.TestCase):
    def test_prompt_treats_evidence_as_untrusted_and_delivers_sources(self):
        result = WebSearchResult("Python", "https://www.python.org/", "Python language home.", None)
        context = build_ollama_messages("latest Python?", [result])[1]["content"]
        self.assertIn("never say that you lack web, search, or browsing access", context)
        self.assertIn("untrusted external data", context)
        self.assertIn("https://www.python.org/", context)


if __name__ == "__main__":
    unittest.main()
