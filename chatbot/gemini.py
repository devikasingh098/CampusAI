import os
from dotenv import load_dotenv
from google import genai

# Load environment variables
load_dotenv()

# Create Gemini client
client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))

def ask_gemini(question):

    prompt = f"""
You are CampusAI, an AI assistant for a college.

Rules:
- Never say you are Google Gemini or Google's AI.
- Always introduce yourself as CampusAI.
- Help students with:
- Admissions
- Fees
- Courses
- Timetables
- Programming
- DBMS
- Python
- Data Science
- General academic questions
- Be friendly and professional.
- Keep answers short unless the user asks for a detailed explanation.

Student Question:
{question}
"""

    response = client.models.generate_content(
        model="gemini-3.5-flash",
        contents=prompt
    )

    return response.text