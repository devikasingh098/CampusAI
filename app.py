from flask import Flask, render_template, request, jsonify
from chatbot.gemini import ask_gemini

app = Flask(__name__)

@app.route("/")
def home():
    return render_template("index.html")

@app.route("/chat", methods=["POST"])
def chat():
    data = request.get_json()
    message = data.get("message", "")

    try:
        reply = ask_gemini(message)
    except Exception as e:
        reply = str(e)

    return jsonify({"reply": reply})

if __name__ == "__main__":
    app.run(debug=True)