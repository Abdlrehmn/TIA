"""Deterministic, topic-agnostic relevance scoring for web search results.

The scorer compares the user's query with a result's title, snippet and URL.
It is intentionally lightweight (no network, no LLM, no per-topic rules):

* Query words are split into *distinctive* terms (names, products, versions,
  numbers) and *generic* terms ("stable", "version", "price", ...). Stopwords and
  recency words ("latest", "today", ...) are ignored.
* A result must match enough of the distinctive terms to be kept, so a result
  that only shares generic words ("new version") with the query is rejected.
* Matching tolerates plurals, simple suffixes, dotted version prefixes
  (``3.14`` matches ``3.14.2``), common abbreviations (``js`` <-> ``javascript``)
  and non-Latin queries (substring matching).
* Ranking prefers better coverage, then small authority hints (the query's
  subject appearing as a hostname label, .gov/.edu, docs/developer hosts).

Authority never rescues an irrelevant result; it only orders relevant ones.
"""

import re
import unicodedata
from dataclasses import dataclass
from typing import Any, Sequence, TypeVar
from urllib.parse import urlsplit

T = TypeVar("T")

_TOKEN_RE = re.compile(r"[^\W_]+(?:[.\-][^\W_]+)*", re.UNICODE)
_POSSESSIVE_RE = re.compile(r"['\u2019]s\b", re.IGNORECASE)

_GENERIC_WEIGHT = 0.35
_DISTINCTIVE_WEIGHT = 1.0
_FIELD_STRENGTH = {"title": 1.0, "snippet": 0.8, "url": 0.7}

# Function words, question words, politeness/chat filler and recency words.
# Recency words express the *need for fresh data*, not the topic, so they are
# never required to appear in a result.
_STOPWORDS = frozenset(
    """
    a an and are as at be been being but by can could did do does doing for from had has have
    hey how i if in into is it its me my of on or our please should so than that the their them then
    there these they this those to us was we were what whats when where which who whom whose why
    will with would you your about any some tell show give find get know want need like
    latest newest recent recently current currently today tonight yesterday tomorrow now right
    date week month year ago last next soon just still live breaking up
    ki ka ke kya hai hain mein ko se ne ho aaj abhi filhaal waqt kal taaza haal
    aur par pe yeh woh kab kahan kaun kyun tak liye batao bataiye bataen mujhe mera meri
    kitna kitni kaisa kaisi wala wali
    """.split()
)

# Words that describe *what kind of fact* is wanted rather than *what subject*.
_GENERIC_TERMS = frozenset(
    """
    stable version release news price cost rate exchange best top good new update info information official
    number list guide review compare vs versus happen happened work use used using example
    meaning definition download available launch announce announcement report result score
    win won winner match game khabar khabrein mausam qeemat qeematein kimat nateeja
    """.split()
)

# Abbreviation -> expanded token tuple. Matching is symmetric for single-token
# expansions (js <-> javascript); multi-word expansions match from the abbreviation.
_ABBREVIATIONS: dict[str, tuple[str, ...]] = {
    "js": ("javascript",),
    "ts": ("typescript",),
    "py": ("python",),
    "ml": ("machine", "learning"),
    "ai": ("artificial", "intelligence"),
    "llm": ("large", "language", "model"),
    "os": ("operating", "system"),
    "win": ("windows",),
    "k8s": ("kubernetes",),
    "db": ("database",),
    "nyc": ("new", "york"),
    "us": ("united", "states"),
    "usa": ("united", "states"),
    "uk": ("united", "kingdom"),
    "eu": ("european", "union"),
    "gdp": ("gross", "domestic", "product"),
    # Search results often spell currency codes out as names. Keep the exact
    # code as the default variant while allowing the common name token too.
    "usd": ("dollar",),
    "pkr": ("rupee",),
    # Roman Urdu subject words (also recognised by search_intent) describe the
    # kind of fact wanted; English results express them with these words.
    "khabar": ("news",),
    "khabrein": ("news",),
    "mausam": ("weather",),
    "qeemat": ("price",),
    "qeematein": ("price",),
    "kimat": ("price",),
    "nateeja": ("result",),
}
_REVERSE_ABBREVIATIONS = {
    expansion[0]: abbreviation
    for abbreviation, expansion in _ABBREVIATIONS.items()
    if len(expansion) == 1
}

_MIN_DISTINCTIVE_FRACTION = 0.5
_MIN_COVERAGE_WITH_DISTINCTIVE = 0.4
_MIN_COVERAGE_GENERIC_ONLY = 0.5


@dataclass(frozen=True, slots=True)
class QueryTerm:
    text: str
    weight: float
    variants: tuple[tuple[str, ...], ...]

    @property
    def distinctive(self) -> bool:
        return self.weight >= _DISTINCTIVE_WEIGHT


@dataclass(frozen=True, slots=True)
class RelevanceAssessment:
    """Outcome of scoring one result against a query."""

    accepted: bool
    coverage: float
    score: float
    matched_terms: tuple[str, ...]


def _normalize(text: str) -> str:
    text = unicodedata.normalize("NFKC", text or "").lower()
    return _POSSESSIVE_RE.sub("", text)


def _tokens(text: str) -> list[str]:
    return [_singular(token) for token in _TOKEN_RE.findall(_normalize(text))]


def _singular(token: str) -> str:
    if not token.isascii() or any(char.isdigit() for char in token):
        return token
    if len(token) > 4 and token.endswith("ies"):
        return token[:-3] + "y"
    if len(token) > 3 and token.endswith("s") and not token.endswith("ss"):
        return token[:-1]
    return token


def _is_year(token: str) -> bool:
    return len(token) == 4 and token.isdigit() and token[:2] in {"19", "20"}


def extract_query_terms(query: str) -> list[QueryTerm]:
    """Return weighted, de-duplicated query terms with abbreviation variants."""
    terms: list[QueryTerm] = []
    seen: set[str] = set()
    for raw in _TOKEN_RE.findall(_normalize(query)):
        token = _singular(raw)
        if raw in _STOPWORDS or token in _STOPWORDS or token in seen:
            continue
        seen.add(token)
        generic = raw in _GENERIC_TERMS or token in _GENERIC_TERMS or _is_year(token)
        variants: list[tuple[str, ...]] = [(token,)]
        if token in _ABBREVIATIONS:
            variants.append(_ABBREVIATIONS[token])
        if token in _REVERSE_ABBREVIATIONS:
            variants.append((_REVERSE_ABBREVIATIONS[token],))
        terms.append(
            QueryTerm(token, _GENERIC_WEIGHT if generic else _DISTINCTIVE_WEIGHT, tuple(variants))
        )
    return terms


def _token_matches(needle: str, tokens: set[str], raw: str) -> bool:
    if not needle.isascii():
        return needle in raw
    if needle in tokens:
        return True
    if any(char.isdigit() for char in needle):
        # 3.14 matches 3.14.2 but 3 does not match 3.14.
        return "." in needle and any(token.startswith(needle + ".") for token in tokens)
    if len(needle) < 4:
        return False
    return any(
        (token.startswith(needle) and len(token) - len(needle) <= 3)
        or (len(token) >= 4 and needle.startswith(token) and len(needle) - len(token) <= 3)
        for token in tokens
        if token.isascii()
    )


def _term_matches(term: QueryTerm, tokens: set[str], raw: str) -> bool:
    # Field tokens are singularized, so expansion parts must be as well
    # ("news" is stored as "new"; "windows" as "window").
    return any(
        all(_token_matches(_singular(part), tokens, raw) for part in variant)
        for variant in term.variants
    )


def _url_text(url: str) -> str:
    try:
        parsed = urlsplit(url)
    except ValueError:
        return ""
    host = (parsed.hostname or "").replace(".", " ")
    path = re.sub(r"[/_\-+]", " ", parsed.path)
    return f"{host} {path}"


def _authority_bonus(terms: Sequence[QueryTerm], url: str) -> float:
    try:
        parsed = urlsplit(url)
    except ValueError:
        return 0.0
    host = (parsed.hostname or "").lower().rstrip(".")
    labels = host.split(".")
    bonus = 0.0
    # The query's subject appearing as a hostname label (python -> python.org).
    if any(term.distinctive and any(part in labels for variant in term.variants for part in variant) for term in terms):
        bonus += 0.15
    if labels and labels[-1] in {"gov", "edu"}:
        bonus += 0.05
    if labels and labels[0] in {"docs", "developer", "developers"}:
        bonus += 0.03
    return bonus


def assess_result(query: str, title: str, snippet: str, url: str) -> RelevanceAssessment:
    """Score one result. ``accepted`` is the keep/reject decision."""
    terms = extract_query_terms(query)
    if not terms:
        # Nothing to judge (query was only stopwords): do not reject anything.
        return RelevanceAssessment(True, 1.0, 0.0, ())

    fields = {
        "title": title or "",
        "snippet": snippet or "",
        "url": _url_text(url or ""),
    }
    token_sets = {name: set(_tokens(value)) for name, value in fields.items()}
    raws = {name: _normalize(value) for name, value in fields.items()}

    matched: list[str] = []
    earned = 0.0
    total = sum(term.weight for term in terms)
    distinctive = [term for term in terms if term.distinctive]
    distinctive_matched = 0
    for term in terms:
        best = 0.0
        for name, strength in _FIELD_STRENGTH.items():
            if strength > best and _term_matches(term, token_sets[name], raws[name]):
                best = strength
        if best > 0.0:
            matched.append(term.text)
            earned += term.weight * best
            if term.distinctive:
                distinctive_matched += 1

    coverage = earned / total if total else 0.0
    if distinctive:
        accepted = (
            distinctive_matched / len(distinctive) >= _MIN_DISTINCTIVE_FRACTION
            and distinctive_matched >= 1
            and coverage >= _MIN_COVERAGE_WITH_DISTINCTIVE
        )
    else:
        accepted = coverage >= _MIN_COVERAGE_GENERIC_ONLY
    score = coverage + (_authority_bonus(terms, url or "") if accepted else 0.0)
    return RelevanceAssessment(accepted, coverage, score, tuple(matched))


def _dedupe_key(url: str) -> str:
    try:
        parsed = urlsplit(url)
    except ValueError:
        return url
    host = (parsed.hostname or "").lower().rstrip(".")
    return f"{parsed.scheme.lower()}://{host}{parsed.path.rstrip('/')}?{parsed.query}"


def filter_relevant_results(query: str, results: Sequence[T]) -> list[T]:
    """Drop unrelated and duplicate results; order the rest best-first.

    Works on any objects exposing ``title``, ``url`` and ``snippet`` attributes
    so it can be applied to every parsing path without importing providers.
    """
    scored: list[tuple[float, int, Any]] = []
    seen: set[str] = set()
    for index, result in enumerate(results):
        url = str(getattr(result, "url", ""))
        key = _dedupe_key(url)
        if key in seen:
            continue
        assessment = assess_result(
            query,
            str(getattr(result, "title", "")),
            str(getattr(result, "snippet", "")),
            url,
        )
        if not assessment.accepted:
            continue
        seen.add(key)
        scored.append((-assessment.score, index, result))
    scored.sort(key=lambda item: (item[0], item[1]))
    return [item[2] for item in scored]
