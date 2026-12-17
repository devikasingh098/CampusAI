// Returns the current time
function getTime() {

    const now = new Date();

    return now.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit'
    });

}

// Clears the chat
function newChat() {

    const chatBox = document.getElementById("chatBox");

    chatBox.innerHTML = `
        <div class="bot-message">
            👋 Hello! I'm CampusAI.<br><br>
            Ask me anything about your studies or college.<br><br>
            <small>${getTime()}</small>
        </div>
    `;

}

// Sends the message
async function sendMessage() {

    const input = document.getElementById("userInput");
    const chatBox = document.getElementById("chatBox");

    const message = input.value.trim();

    if (message === "") return;

    // User Message
    chatBox.innerHTML += `
        <div class="user-message">
            ${message}
            <br>
            <small>${getTime()}</small>
        </div>
    `;

    input.value = "";

    // Typing indicator
    chatBox.innerHTML += `
        <div class="bot-message" id="typing">
            🤖 CampusAI is typing...
        </div>
    `;

    chatBox.scrollTop = chatBox.scrollHeight;

    try {

        const response = await fetch("/chat", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                message: message
            })
        });

        const data = await response.json();

        document.getElementById("typing").remove();

        chatBox.innerHTML += `
            <div class="bot-message">
                ${data.reply}
                <br>
                <small>${getTime()}</small>
            </div>
        `;

        chatBox.scrollTop = chatBox.scrollHeight;

    } catch (error) {

        document.getElementById("typing").remove();

        chatBox.innerHTML += `
            <div class="bot-message">
                ❌ Something went wrong.
                <br>
                <small>${getTime()}</small>
            </div>
        `;

    }

}

// Press Enter to Send
document.getElementById("userInput").addEventListener("keypress", function(event) {

    if (event.key === "Enter") {
        sendMessage();
    }

});
// Show welcome message when the page loads
window.onload = function () {
    newChat();
};
window.onload = function () {
    newChat();
    document.getElementById("userInput").focus();
};