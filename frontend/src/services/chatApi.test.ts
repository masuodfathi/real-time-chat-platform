import type {
  ChatStreamEvent,
  Conversation,
} from "../types/chat";

// Vite proxies /api to Flask during development.
const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || "/api"
).replace(/\/$/, "");

export class ChatApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ChatApiError";
    this.status = status;
  }
}

export async function loadConversations(
  signal: AbortSignal,
): Promise<Conversation[]> {
  const response = await fetch(
    `${API_BASE_URL}/conversations`,
    { signal },
  );

  if (!response.ok) {
    throw new ChatApiError(
      "Unable to load chat history. Please try again.",
      response.status,
    );
  }

  const data = await response.json();

  if (!Array.isArray(data.conversations)) {
    throw new Error(
      "Invalid chat history received from the server.",
    );
  }

  return data.conversations;
}

function parseEvent(
  block: string,
): ChatStreamEvent | null {
  // A chunk may contain partial events or multiple events.
  const data = block
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");

  if (!data) return null;

  const event = JSON.parse(data) as ChatStreamEvent;

  if (typeof event.type !== "string") {
    throw new Error(
      "Invalid response from the server.",
    );
  }

  if (
    event.type === "message.delta"
    && typeof event.text !== "string"
  ) {
    throw new Error(
      "Invalid message from the server.",
    );
  }

  if (
    event.type === "conversation.started"
    && typeof event.conversationId !== "string"
  ) {
    throw new Error(
      "Invalid conversation from the server.",
    );
  }

  return event;
}

export async function streamChat(
  message: string,
  conversationId: string | undefined,
  onEvent: (event: ChatStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/chat`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        message,
        ...(conversationId
          ? { conversationId }
          : {}),
      }),
      signal,
    },
  );

  if (!response.ok) {
    const data = await response
      .json()
      .catch(() => null);

    throw new ChatApiError(
      data?.error
        || `Unable to send message (${response.status}).`,
      response.status,
    );
  }

  if (
    !response.headers
      .get("content-type")
      ?.includes("text/event-stream")
    || !response.body
  ) {
    throw new Error(
      "The server did not return a chat stream. "
      + "Check that Flask is running.",
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();

      buffer += decoder.decode(value, {
        stream: !done,
      });

      // Normalize CRLF after buffering incomplete chunks.
      buffer = buffer.replace(/\r\n/g, "\n");

      let boundary: number;

      while (
        (boundary = buffer.indexOf("\n\n")) !== -1
      ) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        const event = parseEvent(block);

        if (!event) continue;

        if (event.type === "error") {
          throw new Error(
            event.message
              || "Unable to complete the response.",
          );
        }

        onEvent(event);

        if (event.type === "message.done") {
          return;
        }
      }

      if (done) {
        throw new Error(
          "The connection ended before the response "
          + "finished. Please try again.",
        );
      }
    }
  } finally {
    // Release the reader on completion, failure, or cancellation.
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}