from uuid import UUID

from flask import Blueprint, Response, current_app, jsonify, request

from app.services.chat_service import stream_chat_response
from app.services.conversation_repository import list_saved_conversations
from app.services.conversation_store import (
    ConversationBusy,
    begin_turn,
    end_turn,
)

chat_bp = Blueprint("chat", __name__)


@chat_bp.get("/conversations")
def conversations():
    # Return persisted history when the frontend starts.
    try:
        return jsonify({
            "conversations": list_saved_conversations()
        })
    except Exception:
        current_app.logger.exception(
            "Unable to load conversation history"
        )
        return jsonify({
            "error": "Unable to load chat history. Please try again."
        }), 503


@chat_bp.post("/chat")
def chat():
    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "error": "A JSON object is required."
        }), 400

    message = data.get("message")

    # Validate the type before calling string methods.
    if not isinstance(message, str):
        return jsonify({
            "error": "Message must be a string."
        }), 400

    message = message.strip()

    if not message:
        return jsonify({
            "error": "Message cannot be empty."
        }), 400

    conversation_id = data.get("conversationId")

    if conversation_id is not None:
        if (
            not isinstance(conversation_id, str)
            or not conversation_id.strip()
        ):
            return jsonify({
                "error": "Invalid conversation ID."
            }), 400

        try:
            conversation_id = str(
                UUID(conversation_id.strip())
            )
        except ValueError:
            return jsonify({
                "error": "Conversation not found."
            }), 404

    api_key = current_app.config["GROQ_API_KEY"]
    model = current_app.config["GROQ_MODEL"]

    try:
        conversation_id, history = begin_turn(conversation_id)
    except KeyError:
        return jsonify({
            "error": "Conversation not found."
        }), 404
    except ConversationBusy:
        return jsonify({
            "error": "This conversation is already generating."
        }), 409

    response = Response(
        stream_chat_response(
            message=message,
            conversation_id=conversation_id,
            history=history,
            api_key=api_key,
            model=model,
        ),
        mimetype="text/event-stream",
    )

    # Release the conversation when the response closes.
    response.call_on_close(
        lambda: end_turn(conversation_id)
    )

    return response