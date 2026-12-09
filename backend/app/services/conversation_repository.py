from uuid import uuid4

from app.db import connect_db


def list_saved_conversations():
    # Read saved conversations and their messages in one query.
    with connect_db() as conn:
        rows = conn.execute(
            """
            SELECT c.id, m.id, m.role, m.content
            FROM conversations c
            JOIN messages m ON m.conversation_id = c.id
            ORDER BY c.created_at DESC, c.id, m.id ASC
            """
        ).fetchall()

    conversations = {}

    for conversation_id, message_id, role, content in rows:
        key = str(conversation_id)

        if key not in conversations:
            conversations[key] = {
                "id": key,
                "serverId": key,
                "title": content,
                "messages": [],
            }

        conversations[key]["messages"].append({
            "id": str(message_id),
            "role": role,
            "content": content,
            "components": [],
            "status": "complete",
        })

    return list(conversations.values())


def conversation_exists(conversation_id):
    # Check whether the conversation exists in PostgreSQL.
    with connect_db() as conn:
        row = conn.execute(
            """
            SELECT 1
            FROM conversations
            WHERE id = %s
            """,
            (conversation_id,),
        ).fetchone()

    return row is not None


def create_conversation():
    conversation_id = uuid4()

    # Commit the new conversation when the block exits successfully.
    with connect_db() as conn:
        conn.execute(
            "INSERT INTO conversations (id) VALUES (%s)",
            (conversation_id,),
        )

    return str(conversation_id)