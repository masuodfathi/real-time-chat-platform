import json
from psycopg.errors import NotNullViolation

from app.db import connect_db
from app.services.conversation_repository import create_conversation
from app.services.message_repository import load_conversation_history, save_turn

def parse_sse_events(response):
    body = response.get_data(as_text=True)
    
    events = []

    for block in body.split("\n\n"):
        if not block.strip():
            continue

        for line in block.splitlines():
            if line.startswith("data: "):
                json_data = line.removeprefix("data: ")

                events.append(
                    json.loads(json_data)
                )

    return events

def test_unknown_conversation_returns_404(client):
    # Send a message with a conversation ID that does not exist.
    response = client.post(
        "/api/chat",
        json={"conversationId": "not-real", "message": "Hello"},
    )

    assert response.status_code == 404
    assert response.get_json() == {"error": "Conversation not found."}


def test_stream_without_ui_component(client, monkeypatch):
    def fake_stream_model_response(*, messages, api_key, model):
        # Return one predictable chunk for a regular chat message.
        yield "Hello from the test"

    monkeypatch.setattr(
        "app.services.chat_service.stream_model_response",
        fake_stream_model_response,
    )

    response = client.post(
        "/api/chat",
        json={"message": "Hello, how are you?"},
        buffered=True,
    )

    assert response.status_code == 200
    assert response.mimetype == "text/event-stream"

    events = parse_sse_events(response)
    event_types = [event["type"] for event in events]

    assert event_types == [
        "conversation.started",
        "message.delta",
        "message.done",
    ]
    assert events[1]["text"] == "Hello from the test"


def test_chat_stream_reports_provider_failure(client, monkeypatch):
    def fake_stream_model_response(*, messages, api_key, model):
        # Send one chunk before simulating a provider failure.
        yield "Partial answer"
        raise RuntimeError("Simulated Groq stream failure")

    # Replace the function used by the chat service for this test.
    monkeypatch.setattr(
        "app.services.chat_service.stream_model_response",
        fake_stream_model_response,
    )

    # Send a request through Flask and read the stream to completion.
    response = client.post(
        "/api/chat",
        json={"message": "Hello"},
        buffered=True,
    )

    assert response.status_code == 200
    assert response.mimetype == "text/event-stream"
    events = parse_sse_events(response)

    # Verify the exact event order and the partial text.
    event_types = [event["type"] for event in events]
    assert event_types == ["conversation.started", "message.delta", "error"]
    assert events[1]["text"] == "Partial answer"


def test_chat_stream_rolls_back_when_saving_answer_fails(client, monkeypatch):
    conversation_id = create_conversation()
    storage_errors = []

    def fake_stream_model_response(*, messages, api_key, model):
        # Produce one complete answer without calling Groq.
        yield "Answer generated successfully"

    def save_with_invalid_answer(conversation_id, user_message, assistant_message):
        # Run the real inserts, but give the second insert a SQL NULL.
        try:
            save_turn(conversation_id, user_message, None)
        except NotNullViolation as error:
            storage_errors.append(error.diag.column_name)
            raise

    monkeypatch.setattr(
        "app.services.chat_service.stream_model_response",
        fake_stream_model_response,
    )
    monkeypatch.setattr(
        "app.services.chat_service.save_turn",
        save_with_invalid_answer,
    )

    try:
        response = client.post(
            "/api/chat",
            json={"conversationId": conversation_id, "message": "Hello"},
            buffered=True,
        )

        assert response.status_code == 200

        events = parse_sse_events(response)

        assert [event["type"] for event in events] == [
            "conversation.started",
            "message.delta",
            "error",
        ]
        assert events[1]["text"] == "Answer generated successfully"
        assert storage_errors == ["content"]
        assert load_conversation_history(conversation_id) == []
    finally:
        # Remove only the conversation created by this test.
        with connect_db() as conn:
            conn.execute(
                "DELETE FROM messages WHERE conversation_id = %s",
                (conversation_id,),
            )
            conn.execute(
                "DELETE FROM conversations WHERE id = %s",
                (conversation_id,),
            )



def test_empty_assistant_response_is_not_saved(monkeypatch):
    from app.services import chat_service

    save_calls = []

    def empty_model_response(*, messages, api_key, model):
        # Return a generator that produces no text chunks.
        yield from ()

    def record_save(*args):
        # Record any unexpected attempt to save the turn.
        save_calls.append(args)

    monkeypatch.setattr(chat_service, "stream_model_response", empty_model_response)
    monkeypatch.setattr(chat_service, "save_turn", record_save)

    stream = chat_service.stream_chat_response(
        message="Hello",
        conversation_id="test-conversation",
        history=[],
        api_key="test-key",
        model="test-model",
    )

    events = [
        json.loads(event.removeprefix("data: "))
        for event in stream
    ]

    assert [event["type"] for event in events] == [
        "conversation.started",
        "error",
    ]
    assert events[-1]["message"] == "Unable to complete the response. Please try again."
    assert save_calls == []


def test_chat_stream_saves_completed_turn(client, monkeypatch):

    # Arrange: Create a real conversation in PostgreSQL.
    conversation_id = create_conversation()

    def fake_stream_model_response(*, messages, api_key, model):
        # Simulate a successful streaming response from Groq.
        yield "Python"
        yield " is a"
        yield " programming language."

    monkeypatch.setattr(
        "app.services.chat_service.stream_model_response",
        fake_stream_model_response,
    )

    try:
        # Act: Send a real request to the Flask API.
        response = client.post(
            "/api/chat",
            json={
                "conversationId": conversation_id,
                "message": "What is Python?",
            },
            buffered=True,
        )

        # Assert: Verify the HTTP response.
        assert response.status_code == 200
        assert response.mimetype == "text/event-stream"

        events = parse_sse_events(response)

        # Verify the exact order of SSE events.
        assert [event["type"] for event in events] == [
            "conversation.started",
            "message.delta",
            "message.delta",
            "message.delta",
            "message.done",
        ]

        # Verify the streamed response text.
        streamed_text = "".join(
            event["text"]
            for event in events
            if event["type"] == "message.delta"
        )

        assert streamed_text == "Python is a programming language."

        # Verify that both messages were saved in PostgreSQL.
        history = load_conversation_history(conversation_id)

        assert history == [
            {
                "role": "user",
                "content": "What is Python?",
            },
            {
                "role": "assistant",
                "content": "Python is a programming language.",
            },
        ]

    finally:
        # Clean up only the data created by this test.
        with connect_db() as conn:
            conn.execute(
                "DELETE FROM messages WHERE conversation_id = %s",
                (conversation_id,),
            )

            conn.execute(
                "DELETE FROM conversations WHERE id = %s",
                (conversation_id,),
            )


def test_chat_stream_uses_previous_conversation_history(client, monkeypatch):

    # Arrange: Create a real conversation in PostgreSQL.
    conversation_id = create_conversation()

    model_calls = []

    def fake_stream_model_response(*, messages, api_key, model):
        # Record the messages received by the model.
        model_calls.append(messages)

        # Return a predefined response for each request.
        if len(model_calls) == 1:
            yield "I will remember that."
        else:
            yield "Your favorite language is C#."

    monkeypatch.setattr(
        "app.services.chat_service.stream_model_response",
        fake_stream_model_response,
    )

    try:
        # Act: Send the first message.
        first_response = client.post(
            "/api/chat",
            json={
                "conversationId": conversation_id,
                "message": "My favorite language is C#.",
            },
            buffered=True,
        )

        assert first_response.status_code == 200

        first_events = parse_sse_events(first_response)

        assert first_events[-1]["type"] == "message.done"

        # Act: Send a follow-up message in the same conversation.
        second_response = client.post(
            "/api/chat",
            json={
                "conversationId": conversation_id,
                "message": "What is my favorite language?",
            },
            buffered=True,
        )

        assert second_response.status_code == 200

        second_events = parse_sse_events(second_response)

        assert second_events[-1]["type"] == "message.done"

        # Assert: Verify that the model was called twice.
        assert len(model_calls) == 2

        # Verify the context of the first request.
        assert model_calls[0] == [
            {
                "role": "user",
                "content": "My favorite language is C#.",
            },
        ]

        # Verify that the second request includes the previous turn.
        assert model_calls[1] == [
            {
                "role": "user",
                "content": "My favorite language is C#.",
            },
            {
                "role": "assistant",
                "content": "I will remember that.",
            },
            {
                "role": "user",
                "content": "What is my favorite language?",
            },
        ]

    finally:
        # Clean up only the data created by this test.
        with connect_db() as conn:
            conn.execute(
                "DELETE FROM messages WHERE conversation_id = %s",
                (conversation_id,),
            )

            conn.execute(
                "DELETE FROM conversations WHERE id = %s",
                (conversation_id,),
            )


def test_chat_rejects_concurrent_requests_for_same_conversation(
    client, monkeypatch
):
    # Create a real conversation in PostgreSQL.
    conversation_id = create_conversation()

    first_response = None

    def fake_stream_model_response(*, messages, api_key, model):
        # Simulate a successful model response.
        yield "Test response."

    monkeypatch.setattr(
        "app.services.chat_service.stream_model_response",
        fake_stream_model_response,
    )

    try:
        # Start the first request without consuming the entire stream.
        first_response = client.post(
            "/api/chat",
            json={
                "conversationId": conversation_id,
                "message": "First message",
            },
            buffered=False,
        )

        assert first_response.status_code == 200

        # Send another request while the conversation is reserved.
        second_response = client.post(
            "/api/chat",
            json={
                "conversationId": conversation_id,
                "message": "Second message",
            },
            buffered=True,
        )

        # Verify that the concurrent request is rejected.
        assert second_response.status_code == 409

        assert second_response.get_json() == {
            "error": "This conversation is already generating."
        }

        # Complete the first request.
        first_events = parse_sse_events(first_response)

        assert first_events[-1]["type"] == "message.done"

        # Close the response and release the conversation.
        first_response.close()

        # Verify that a new request is accepted after release.
        third_response = client.post(
            "/api/chat",
            json={
                "conversationId": conversation_id,
                "message": "Third message",
            },
            buffered=True,
        )

        assert third_response.status_code == 200

        third_events = parse_sse_events(third_response)

        assert third_events[-1]["type"] == "message.done"

        # Verify that the rejected request was not persisted.
        history = load_conversation_history(conversation_id)

        assert history == [
            {"role": "user", "content": "First message"},
            {"role": "assistant", "content": "Test response."},
            {"role": "user", "content": "Third message"},
            {"role": "assistant", "content": "Test response."},
        ]

    finally:
        # Ensure that the streaming response is closed even if a test fails.
        if first_response is not None:
            first_response.close()

        # Remove only the data created by this test.
        with connect_db() as conn:
            conn.execute(
                "DELETE FROM messages WHERE conversation_id = %s",
                (conversation_id,),
            )

            conn.execute(
                "DELETE FROM conversations WHERE id = %s",
                (conversation_id,),
            )



def test_chat_allows_concurrent_requests_for_different_conversations(
    client, monkeypatch
):
    # Create two independent conversations.
    conversation_a = create_conversation()
    conversation_b = create_conversation()

    first_response = None
    second_response = None

    def fake_stream_model_response(*, messages, api_key, model):
        # Generate a response based on the current user message.
        user_message = messages[-1]["content"]

        yield f"Answer to: {user_message}"

    monkeypatch.setattr(
        "app.services.chat_service.stream_model_response",
        fake_stream_model_response,
    )

    try:
        # Start streaming for conversation A.
        first_response = client.post(
            "/api/chat",
            json={
                "conversationId": conversation_a,
                "message": "Message A",
            },
            buffered=False,
        )

        assert first_response.status_code == 200

        # Start conversation B while conversation A is still active.
        second_response = client.post(
            "/api/chat",
            json={
                "conversationId": conversation_b,
                "message": "Message B",
            },
            buffered=False,
        )

        assert second_response.status_code == 200

        # Complete the first streaming response.
        first_events = parse_sse_events(first_response)

        assert first_events[-1]["type"] == "message.done"

        first_response.close()

        # Complete the second streaming response.
        second_events = parse_sse_events(second_response)

        assert second_events[-1]["type"] == "message.done"

        second_response.close()

        # Verify that each conversation has its own messages.
        history_a = load_conversation_history(conversation_a)
        history_b = load_conversation_history(conversation_b)

        assert history_a == [
            {"role": "user", "content": "Message A"},
            {"role": "assistant", "content": "Answer to: Message A"},
        ]

        assert history_b == [
            {"role": "user", "content": "Message B"},
            {"role": "assistant", "content": "Answer to: Message B"},
        ]

    finally:
        # Close any remaining streaming responses.
        if first_response is not None:
            first_response.close()

        if second_response is not None:
            second_response.close()

        # Remove only the conversations created by this test.
        with connect_db() as conn:
            for conversation_id in (conversation_a, conversation_b):
                conn.execute(
                    "DELETE FROM messages WHERE conversation_id = %s",
                    (conversation_id,),
                )

                conn.execute(
                    "DELETE FROM conversations WHERE id = %s",
                    (conversation_id,),
                )