def get_response(message):

    message = message.lower()

    responses = {
        "hello": "Hello! 👋 Welcome to CampusAI.",
        "hi": "Hi! How can I help you?",
        "library": "The library is open from 9 AM to 5 PM.",
        "admission": "Admissions usually begin in June.",
        "fees": "Please contact the accounts office for fee details.",
        "hod": "The HOD details can be updated by the admin.",
        "bye": "Goodbye! Have a great day 😊"
    }

    for key in responses:
        if key in message:
            return responses[key]

    return "Sorry, I don't know the answer to that yet."