"""Legacy rule-based fallback helper kept for backwards compatibility.

The active application uses `chatbot.gemini` with structured data from
`chatbot/college_data.json`. This module no longer hardcodes stale schedules.
"""

from chatbot.gemini import load_college_kb


def get_response(message: str) -> str:
    text = (message or "").lower().strip()
    if not text:
        return "Please enter a question so I can help."
    if any(w in text for w in ("hello", "hi", "hey")):
        return "Hello! Welcome to CampusAI. Ask me anything about your studies or campus."
    if "bye" in text:
        return "Goodbye! Have a great study session."

    kb = load_college_kb()
    directory = {item.get("id"): item for item in kb.get("directory", []) if isinstance(item, dict)}

    keyword_map = {
        "library": "library_hours",
        "admission": "admissions",
        "fee": "fees",
        "timetable": "timetables",
        "contact": "contact",
    }
    for kw, entry_id in keyword_map.items():
        if kw in text and entry_id in directory:
            entry = directory[entry_id]
            prefix = "" if entry.get("verified") else "[Unverified/Demo] "
            office = entry.get("official_office") or "the college office"
            return f"{prefix}{entry.get('value', '')} Please confirm with {office}."

    return "I don't have verified information for that yet. Try asking in the CampusAI chat or check your official college office."
