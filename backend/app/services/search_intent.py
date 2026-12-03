"""Deterministic first-pass detection for questions needing current sources."""

import re

_CURRENT_MARKER = re.compile(
    r"\b(?:latest|newest|recent(?:ly)?|current(?:ly)?|today|tonight|yesterday|"
    r"right now|as of|breaking|up[- ]to[- ]date|this (?:morning|afternoon|evening|week|month|year)|"
    r"last (?:week|month|year)|aaj|abhi|filhaal|is waqt|haal hi mein|taaza|"
    r"kal (?:ka|ki|ke)|pichhle (?:hafte|mahine|saal))\b",
    re.IGNORECASE,
)
_LIVE_SUBJECT = re.compile(
    r"\b(?:news|headlines|weather|forecast|stock prices?|share prices?|exchange rates?|"
    r"pricing|prices?|who won|scores? of|match results?|updates? about|updates? on|"
    r"announcements? about|announcements? from|what(?:'s| is) new|khabar(?:en)?|mausam|"
    r"qeemat(?:en)?|kimat|kis ne jeeta|nateeja)\b",
    re.IGNORECASE,
)
_VERSION_QUESTION = re.compile(r"\b(?:version|release)\b", re.IGNORECASE)
_VERSION_CONTROL = re.compile(r"\bversion control\b", re.IGNORECASE)

_CLAUSE_BOUNDARY = re.compile(r"(?<=[?!])\s+|[\r\n;]+|(?<=\.)\s+(?=[A-Z])")
_BROWSING_PREFIX = re.compile(
    r"^(?:please\s+)?(?:use\s+)?(?:live\s+)?(?:web\s+search|search\s+(?:the\s+)?web|"
    r"browse\s+(?:the\s+)?web|search\s+online|look\s+online)\s+"
    r"(?:(?:to\s+)?(?:find|search\s+for|look\s+up)\s+)?(?:for\s+)?",
    re.IGNORECASE,
)
_SOURCE_INSTRUCTION = re.compile(
    r"^(?:please\s+)?(?:provide|include|give|add|cite|attach|link|make|return)\b.*"
    r"\b(?:clickable\s+)?(?:sources?|citations?|links?|references?)\b.*$|"
    r"^(?:please\s+)?(?:with|using)\s+(?:clickable\s+)?(?:sources?|citations?|links?|references?)\b.*$|"
    r"^sources?\s+ke\s+saath\b.*$",
    re.IGNORECASE,
)
_BROWSING_INSTRUCTION = re.compile(
    r"^(?:please\s+)?(?:use|try)\s+(?:(?:a\s+)?(?:live\s+)?web\s+search|"
    r"(?:live\s+)?search(?:\s+engine)?|the\s+internet|online\s+search)\b.*$|"
    r"^(?:please\s+)?(?:search|browse)\s+(?:the\s+)?(?:web|internet|online)[.!?]?$|"
    r"^(?:please\s+)?web\s+par\s+search\s+karein\b.*$",
    re.IGNORECASE,
)
_INSTRUCTION_SUFFIX = re.compile(
    r"(?:,?\s+)(?:and\s+)?(?:please\s+)?(?:use|try|search|browse|look\s+up|check|"
    r"provide|include|give|add|cite|attach|link)\b"
    r"(?=[^.!?]{0,180}\b(?:live|web|online|internet|search|sources?|citations?|links?|references?)\b)"
    r"[^.!?]*[.!?]?$",
    re.IGNORECASE,
)
_COLLOQUIAL_ABBREVIATIONS = (
    (re.compile(r"\babt\b", re.IGNORECASE), "about"),
)


def _normalize_colloquial_query(value: str) -> str:
    """Expand common chat abbreviations before providers and relevance checks."""
    for pattern, replacement in _COLLOQUIAL_ABBREVIATIONS:
        value = pattern.sub(replacement, value)
    return value


def extract_search_query(message: str) -> str:
    """Remove standalone browsing/citation instructions while preserving the topic.

    Work clause by clause rather than deleting keywords globally: terms such as
    "web", "search", and "source" can be part of the actual information need.
    """
    clauses = _CLAUSE_BOUNDARY.split(" ".join(message.split()))
    topic: list[str] = []
    for clause in clauses:
        candidate = clause.strip(" \t,;:")
        if not candidate:
            continue
        if _SOURCE_INSTRUCTION.fullmatch(candidate) or _BROWSING_INSTRUCTION.fullmatch(candidate):
            continue
        candidate = _BROWSING_PREFIX.sub("", candidate).strip(" \t,;:")
        candidate = _INSTRUCTION_SUFFIX.sub("", candidate).strip(" \t,;:")
        candidate = _normalize_colloquial_query(candidate)
        if candidate and not _SOURCE_INSTRUCTION.fullmatch(candidate):
            topic.append(candidate)
    return " ".join(topic) or " ".join(message.split())


def needs_web_search(message: str) -> bool:
    """Return true only when wording indicates current or changing information."""
    message = extract_search_query(message)
    if _CURRENT_MARKER.search(message) or _LIVE_SUBJECT.search(message):
        return True
    return bool(_VERSION_QUESTION.search(message) and not _VERSION_CONTROL.search(message))
