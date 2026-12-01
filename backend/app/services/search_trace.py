"""Privacy-conscious, structured diagnostics for one live-search chat request.

Only counts, booleans and short fixed labels are logged. Never pass bearer
tokens, user message text, conversation history, URLs with credentials or page
contents to ``trace``; non-scalar values are dropped as a safety net.
"""

import json
import logging
import uuid
from typing import Any

logger = logging.getLogger("tia.search_trace")

_MAX_STRING_CHARS = 60


def new_trace_id() -> str:
    """Short random id used only to correlate the log lines of one request."""
    return uuid.uuid4().hex[:12]


def trace(trace_id: str, step: str, **fields: Any) -> None:
    """Emit one sanitized JSON log line for a search-pipeline step."""
    clean: dict[str, Any] = {"id": trace_id, "step": step}
    for key, value in fields.items():
        if value is None or isinstance(value, (bool, int, float)):
            clean[key] = value
        elif isinstance(value, str):
            clean[key] = value[:_MAX_STRING_CHARS]
    logger.info("search_trace %s", json.dumps(clean, ensure_ascii=True, separators=(",", ":")))
