import json
import os
import threading
from pathlib import Path
from typing import Dict, Generator, List, Optional

from dotenv import load_dotenv
from google import genai
from google.genai import types

# Load environment variables once on startup
load_dotenv()

DATA_PATH = Path(__file__).resolve().parent / "college_data.json"
DEFAULT_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
MAX_HISTORY_TURNS = 10
MAX_MESSAGE_CHARS = 4000

_client_lock = threading.Lock()
_client: Optional[genai.Client] = None
_client_api_key: Optional[str] = None
_college_data_cache: Optional[Dict[str, str]] = None


def get_model_name() -> str:
    return os.getenv("GEMINI_MODEL", DEFAULT_MODEL).strip() or DEFAULT_MODEL


def is_ai_configured() -> bool:
    return bool(os.getenv("GEMINI_API_KEY", "").strip())


def load_college_data() -> Dict[str, str]:
    """Load and cache college_data.json in memory for fast access."""
    global _college_data_cache
    if _college_data_cache is None:
        try:
            with DATA_PATH.open("r", encoding="utf-8") as fh:
                _college_data_cache = json.load(fh)
        except (OSError, json.JSONDecodeError):
            _college_data_cache = {}
    return dict(_college_data_cache)


def get_client() -> genai.Client:
    """Lazy, thread-safe Gemini client creation so startup never fails if env var is unset."""
    global _client, _client_api_key
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError(
            "CampusAI AI backend is not configured yet (missing GEMINI_API_KEY environment variable)."
        )

    if _client is not None and _client_api_key == api_key:
        return _client

    with _client_lock:
        if _client is None or _client_api_key != api_key:
            _client = genai.Client(api_key=api_key)
            _client_api_key = api_key
    return _client


def build_system_instruction(style: str = "concise", subject: str = "General") -> str:
    college = load_college_data()
    college_lines = "\n".join(
        f"- {k.replace('_', ' ').title()}: {v}" for k, v in college.items()
    )

    style_rules = {
        "concise": "Keep answers crisp, well-structured, and concise unless the student asks for depth.",
        "detailed": "Give thorough, well-organized academic explanations with clear examples and takeaways.",
        "coach": "Teach step by step like a sharp, encouraging tutor: explain intuition first, then give a concise example and one quick practice prompt.",
    }.get(style, "Keep answers crisp, well-structured, and concise unless the student asks for depth.")

    subject_line = (
        f"The student is currently focusing on: {subject}."
        if subject and subject.lower() != "general"
        else ""
    )

    return (
        "You are CampusAI, the sharp, friendly AI college assistant.\n"
        "Rules:\n"
        "- Never say you are Google Gemini, Google's AI, or any underlying model vendor.\n"
        "- Always identify yourself as CampusAI when asked who you are.\n"
        "- Help students with admissions, fees, courses, timetables, programming, DBMS, Python, Data Science, exam prep, and general academic questions.\n"
        "- Use verified college facts below when answering questions about this college. Do not invent contradictory hours, phone numbers, fees, or policies.\n"
        "- Format responses with clean Markdown (headings, bullet lists, bold key terms, fenced code blocks with language tags, and tables when helpful).\n"
        f"- {style_rules}\n"
        f"{subject_line}\n"
        "\nVerified College Directory:\n"
        f"{college_lines or '- No campus directory records loaded.'}"
    ).strip()


def _sanitize_history(history: Optional[List[Dict[str, str]]]) -> List[types.Content]:
    if not history or not isinstance(history, list):
        return []

    contents: List[types.Content] = []
    # Keep only the most recent bounded turns for low latency and predictable token use
    for item in history[-(MAX_HISTORY_TURNS * 2) :]:
        if not isinstance(item, dict):
            continue
        role = item.get("role", "")
        if role not in ("user", "assistant", "model", "bot"):
            continue
        text = item.get("text", "")
        if not isinstance(text, str):
            continue
        text = text.strip()[:MAX_MESSAGE_CHARS]
        if not text:
            continue
        gemini_role = "model" if role in ("assistant", "model", "bot") else "user"
        contents.append(
            types.Content(
                role=gemini_role,
                parts=[types.Part.from_text(text=text)],
            )
        )
    return contents


def _build_contents(question: str, history: Optional[List[Dict[str, str]]]) -> List[types.Content]:
    contents = _sanitize_history(history)
    contents.append(
        types.Content(
            role="user",
            parts=[types.Part.from_text(text=question.strip()[:MAX_MESSAGE_CHARS])],
        )
    )
    return contents


def _build_config(style: str, subject: str) -> types.GenerateContentConfig:
    return types.GenerateContentConfig(
        system_instruction=build_system_instruction(style=style, subject=subject),
        temperature=0.6,
    )


def ask_gemini(
    question: str,
    history: Optional[List[Dict[str, str]]] = None,
    style: str = "concise",
    subject: str = "General",
) -> str:
    """Synchronous generation preserved for backwards compatibility with POST /chat."""
    client = get_client()
    response = client.models.generate_content(
        model=get_model_name(),
        contents=_build_contents(question, history),
        config=_build_config(style, subject),
    )
    return (response.text or "").strip()


def ask_gemini_stream(
    question: str,
    history: Optional[List[Dict[str, str]]] = None,
    style: str = "concise",
    subject: str = "General",
) -> Generator[str, None, None]:
    """Stream incremental text chunks from Gemini for low Time-To-First-Token."""
    client = get_client()
    stream = client.models.generate_content_stream(
        model=get_model_name(),
        contents=_build_contents(question, history),
        config=_build_config(style, subject),
    )
    try:
        for chunk in stream:
            text = getattr(chunk, "text", None)
            if text:
                yield text
    finally:
        if hasattr(stream, "close"):
            try:
                stream.close()
            except Exception:
                pass
