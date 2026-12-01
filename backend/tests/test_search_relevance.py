"""Unit tests for deterministic search-result relevance scoring (no network)."""

import unittest

from app.services.search_relevance import (
    assess_result,
    extract_query_terms,
    filter_relevant_results,
)
from app.services.web_search import WebSearchResult


def result(title: str, url: str, snippet: str) -> WebSearchResult:
    return WebSearchResult(title, url, snippet, None)


PYTHON_QUERY = "What is the latest stable Python version as of today?"

PYTHON_OFFICIAL = result(
    "Download Python | Python.org",
    "https://www.python.org/downloads/",
    "The official home of the Python Programming Language. Latest version 3.14 is available.",
)
PYTHON_RELEASE = result(
    "Python 3.14 release announcement",
    "https://blog.python.org/2026/python-314-released",
    "The Python team has released a new stable version of Python.",
)
PYTHON_DOCS = result(
    "What's new in Python 3.14 - Python documentation",
    "https://docs.python.org/3/whatsnew/3.14.html",
    "This article explains the new features in Python 3.14 compared to 3.13.",
)
PYTHON_BLOG_WEAK = result(
    "Why I switched from Python to Rust",
    "https://example.com/blog/python-to-rust",
    "Personal notes about moving a side project between languages.",
)
TIKTOK_REDDIT = result(
    "Is TikTok getting banned? : r/technology",
    "https://www.reddit.com/r/technology/comments/abc/tiktok_ban/",
    "Discussion about the latest TikTok version and its stable release on app stores.",
)
TIKTOK_ZHIHU = result(
    "TikTok \u4e3a\u4ec0\u4e48\u8fd9\u4e48\u706b - \u77e5\u4e4e",
    "https://www.zhihu.com/question/123456",
    "\u5173\u4e8e TikTok \u7684\u6700\u65b0\u7248\u672c\u8ba8\u8bba",
)


class QueryTermTests(unittest.TestCase):
    def test_recency_and_question_words_are_not_required_terms(self):
        texts = [term.text for term in extract_query_terms(PYTHON_QUERY)]
        self.assertIn("python", texts)
        for ignored in ("latest", "today", "what", "the", "as", "of"):
            self.assertNotIn(ignored, texts)

    def test_generic_words_have_lower_weight_than_subject_words(self):
        weights = {term.text: term.weight for term in extract_query_terms(PYTHON_QUERY)}
        self.assertGreater(weights["python"], weights["version"])
        self.assertGreater(weights["python"], weights["stable"])

    def test_this_and_does_are_stopwords_despite_plural_stemming(self):
        texts = [term.text for term in extract_query_terms("Does this phone support eSIM")]
        self.assertNotIn("thi", texts)
        self.assertNotIn("doe", texts)


class RelevanceFilterTests(unittest.TestCase):
    def test_relevant_python_results_are_kept_and_tiktok_is_rejected(self):
        candidates = [
            TIKTOK_REDDIT,
            PYTHON_BLOG_WEAK,
            TIKTOK_ZHIHU,
            PYTHON_OFFICIAL,
            PYTHON_RELEASE,
            PYTHON_DOCS,
        ]
        kept = filter_relevant_results(PYTHON_QUERY, candidates)
        urls = [item.url for item in kept]
        self.assertNotIn(TIKTOK_REDDIT.url, urls)
        self.assertNotIn(TIKTOK_ZHIHU.url, urls)
        for expected in (PYTHON_OFFICIAL, PYTHON_RELEASE, PYTHON_DOCS):
            self.assertIn(expected.url, urls)

    def test_official_python_result_ranks_ahead_of_weak_match(self):
        kept = filter_relevant_results(PYTHON_QUERY, [PYTHON_BLOG_WEAK, PYTHON_OFFICIAL])
        self.assertEqual(kept[0].url, PYTHON_OFFICIAL.url)

    def test_sharing_only_generic_words_is_not_enough(self):
        assessment = assess_result(
            PYTHON_QUERY,
            "New version of the TikTok app",
            "The stable version brings new filters.",
            "https://example.com/tiktok",
        )
        self.assertFalse(assessment.accepted)

    def test_domain_reputation_alone_does_not_rescue_an_unrelated_result(self):
        unrelated = result(
            "Government announces new tax filing dates",
            "https://www.irs.gov/newsroom/dates",
            "Deadlines for the coming season were published today.",
        )
        self.assertEqual(filter_relevant_results(PYTHON_QUERY, [unrelated]), [])

    def test_harmless_wording_differences_do_not_cause_rejection(self):
        ai_result = result(
            "Artificial intelligence developments this week",
            "https://example.org/ai-roundup",
            "A summary of research and product announcements.",
        )
        self.assertEqual(len(filter_relevant_results("latest AI news", [ai_result])), 1)

        match_result = result(
            "Liverpool beat Chelsea 2-1 in last night's game",
            "https://example.net/football/liverpool-chelsea",
            "Goals in the second half decided the fixture.",
        )
        kept = filter_relevant_results("Who won yesterday's match? Liverpool", [match_result])
        self.assertEqual(len(kept), 1)

    def test_version_numbers_match_longer_dotted_versions(self):
        assessment = assess_result(
            "python 3.14 release notes",
            "What's new in Python 3.14.1",
            "Maintenance release for the 3.14 series.",
            "https://docs.python.org/3/whatsnew/3.14.html",
        )
        self.assertTrue(assessment.accepted)

    def test_exact_version_match_ranks_ahead_of_a_different_version(self):
        exact = result("Python 3.14 documentation", "https://docs.python.org/3.14/", "Docs for 3.14.")
        older = result("Python 3.1 archive", "https://example.com/py31", "Old release.")
        kept = filter_relevant_results("python 3.14", [older, exact])
        self.assertEqual(kept[0].url, exact.url)

    def test_non_latin_queries_use_substring_matching(self):
        query = "\u82f9\u679c \u6700\u65b0 \u624b\u673a"
        related = result(
            "\u82f9\u679c\u53d1\u5e03\u65b0\u6b3e\u624b\u673a",
            "https://example.cn/apple",
            "\u53d1\u5e03\u4f1a\u4fe1\u606f",
        )
        self.assertEqual(len(filter_relevant_results(query, [related])), 1)
        self.assertEqual(filter_relevant_results(query, [TIKTOK_REDDIT]), [])

    def test_duplicate_urls_are_removed(self):
        duplicate = result(
            PYTHON_OFFICIAL.title,
            "https://WWW.python.org/downloads#section",
            PYTHON_OFFICIAL.snippet,
        )
        kept = filter_relevant_results(PYTHON_QUERY, [PYTHON_OFFICIAL, duplicate])
        self.assertEqual(len(kept), 1)

    def test_query_with_no_judgeable_terms_keeps_results(self):
        self.assertEqual(len(filter_relevant_results("what is the latest", [PYTHON_OFFICIAL])), 1)


if __name__ == "__main__":
    unittest.main()
