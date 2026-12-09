import { useEffect, useRef, useState } from "react";
import type {
  FormEvent,
  KeyboardEvent,
} from "react";

import MessageList from "./components/MessageList";
import Icon from "./components/Icon";

import {
  ChatApiError,
  loadConversations,
  streamChat,
} from "./services/chatApi";

import type {
  ChatMessage,
  Conversation,
} from "./types/chat";

import "./App.css";

function newConversation(): Conversation {
  return {
    id: crypto.randomUUID(),
    title: "New conversation",
    messages: [],
  };
}

const suggestions = [
  {
    icon: "code" as const,
    title: "Make something click",
    description: "Break down a tricky concept",
    prompt:
      "Explain server-sent events in simple terms, "
      + "with a short Python example.",
  },
  {
    icon: "leaf" as const,
    title: "Find a little inspiration",
    description: "Something delicious, perhaps?",
    prompt: "Show me an Italian restaurant",
  },
  {
    icon: "spark" as const,
    title: "Think it through",
    description: "Turn a thought into a plan",
    prompt:
      "Help me prepare a short, confident introduction "
      + "for a software developer interview.",
  },
];

export default function App() {
  const [conversations, setConversations] = useState<
    Conversation[]
  >(() => [newConversation()]);

  const [activeId, setActiveId] = useState<
    string | null
  >(null);

  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);

  const [
    isLoadingHistory,
    setIsLoadingHistory,
  ] = useState(true);

  const [historyError, setHistoryError] = useState(false);
  const [historyAttempt, setHistoryAttempt] = useState(0);

  const [error, setError] = useState<{
    message: string;
    reset: boolean;
  } | null>(null);

  const controller = useRef<
    AbortController | null
  >(null);

  const textarea = useRef<
    HTMLTextAreaElement
  >(null);

  const active =
    conversations.find(
      (chat) => chat.id === activeId,
    ) || conversations[0];

  // Stop an active stream when the app unmounts.
  useEffect(
    () => () => controller.current?.abort(),
    [],
  );

  // Restore saved conversations when the app starts.
  useEffect(() => {
    const request = new AbortController();

    void loadConversations(request.signal)
      .then((saved) => {
        if (request.signal.aborted) return;

        setConversations((current) => {
          // Preserve local messages when retrying history.
          const local = current.filter(
            (chat) => chat.messages.length,
          );

          const restored = saved.filter(
            (chat) =>
              !local.some(
                (item) =>
                  item.serverId === chat.serverId,
              ),
          );

          const merged = [...local, ...restored];

          return merged.length
            ? merged
            : [newConversation()];
        });

        setActiveId(
          (current) =>
            current ?? saved[0]?.id ?? null,
        );

        setHistoryError(false);
      })
      .catch(() => {
        if (!request.signal.aborted) {
          setHistoryError(true);
        }
      })
      .finally(() => {
        if (!request.signal.aborted) {
          setIsLoadingHistory(false);
        }
      });

    return () => request.abort();
  }, [historyAttempt]);

  // Resize the composer as the user types.
  useEffect(() => {
    if (!textarea.current) return;

    textarea.current.style.height = "auto";
    textarea.current.style.height = `${
      Math.min(
        textarea.current.scrollHeight,
        160,
      )
    }px`;
  }, [input]);

  function updateConversation(
    id: string,
    update: (chat: Conversation) => Conversation,
  ) {
    setConversations((current) =>
      current.map((chat) =>
        chat.id === id ? update(chat) : chat,
      ),
    );
  }

  function startNewChat() {
    if (
      controller.current
      || isLoadingHistory
    ) {
      return;
    }

    if (active.messages.length) {
      const chat = newConversation();

      setConversations(
        (current) => [chat, ...current],
      );

      setActiveId(chat.id);
    }

    setInput("");
    setError(null);
    textarea.current?.focus();
  }

  async function sendMessage(
    text: string,
    retry = false,
  ) {
    const message = text.trim();

    // Prevent empty messages and concurrent requests.
    if (
      !message
      || isLoadingHistory
      || controller.current
      || (error?.reset && !retry)
    ) {
      return;
    }

    const abortController = new AbortController();
    controller.current = abortController;

    setIsSending(true);
    setError(null);
    setInput("");

    const conversationId = active.id;
    const assistantId = crypto.randomUUID();

    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: message,
      components: [],
    };

    const assistantMessage: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      components: [],
      status: "streaming",
    };

    updateConversation(
      conversationId,
      (chat) => ({
        ...chat,
        title: chat.messages.length
          ? chat.title
          : message,
        messages: [
          ...(retry
            ? chat.messages.slice(0, -2)
            : chat.messages),
          userMessage,
          assistantMessage,
        ],
      }),
    );

    const updateAssistant = (
      update: (
        message: ChatMessage,
      ) => ChatMessage,
    ) => {
      updateConversation(
        conversationId,
        (chat) => ({
          ...chat,
          messages: chat.messages.map(
            (item) =>
              item.id === assistantId
                ? update(item)
                : item,
          ),
        }),
      );
    };

    try {
      await streamChat(
        message,
        active.serverId,
        (event) => {
          switch (event.type) {
            case "conversation.started":
              updateConversation(
                conversationId,
                (chat) => ({
                  ...chat,
                  serverId: event.conversationId,
                }),
              );
              break;

            case "message.delta":
              updateAssistant((item) => ({
                ...item,
                content:
                  item.content + event.text,
              }));
              break;

            case "ui.component":
              updateAssistant((item) => ({
                ...item,
                components: [
                  ...item.components,
                  event,
                ],
              }));
              break;
          }
        },
        abortController.signal,
      );

      updateAssistant((item) => ({
        ...item,
        status: "complete",
      }));
    } catch (caught) {
      if (abortController.signal.aborted) {
        updateAssistant((item) => ({
          ...item,
          status: "stopped",
        }));
      } else {
        updateAssistant((item) => ({
          ...item,
          status: "error",
        }));

        const reset =
          caught instanceof ChatApiError
          && caught.status === 404;

        setError({
          message: reset
            ? "This conversation is no longer available. "
              + "Start a new chat to continue."
            : caught instanceof TypeError
              ? "Could not reach the server. "
                + "Make sure Flask is running on port 5000, "
                + "then try again."
              : caught instanceof Error
                ? caught.message
                : "Something went wrong. Please try again.",
          reset,
        });
      }
    } finally {
      controller.current = null;
      setIsSending(false);
      textarea.current?.focus();
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void sendMessage(input);
  }

  function handleKeyDown(
    event: KeyboardEvent<HTMLTextAreaElement>,
  ) {
    // Preserve Persian IME input and Shift+Enter.
    if (
      event.key === "Enter"
      && !event.shiftKey
      && !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      void sendMessage(input);
    }
  }

  return (
    <div className="app-shell">
      <aside
        className="sidebar"
        aria-label="Conversations"
      >
        <a
          className="brand"
          href="https://github.com/masuodfathi/real-time-chat-platform"
          target="_blank"
          rel="noreferrer"
        >
          <span className="brand-mark">
            <Icon name="spark" size={23} />
          </span>

          <span>
            Realtime
            <span className="brand-dot">.</span>
          </span>
        </a>

        <button
          className="new-chat"
          type="button"
          onClick={startNewChat}
          disabled={isSending || isLoadingHistory}
        >
          <Icon name="plus" size={18} />
          New conversation
        </button>

        <div className="sidebar-heading">
          YOUR CONVERSATIONS{" "}
          <span>
            {conversations
              .filter(
                (chat) => chat.messages.length,
              )
              .length.toString()
              .padStart(2, "0")}
          </span>
        </div>

        <nav
          className="conversation-nav"
          aria-label="Recent chats"
        >
          {conversations
            .filter(
              (chat) => chat.messages.length,
            )
            .map((chat) => (
              <button
                key={chat.id}
                type="button"
                className={
                  "conversation-link "
                  + (chat.id === active.id
                    ? "active"
                    : "")
                }
                disabled={
                  isSending || isLoadingHistory
                }
                aria-current={
                  chat.id === active.id
                    ? "page"
                    : undefined
                }
                onClick={() => {
                  setActiveId(chat.id);
                  setError(null);
                  setInput("");
                }}
              >
                <Icon name="chat" size={17} />
                <span>{chat.title}</span>

                {chat.id === active.id && (
                  <span className="active-dot" />
                )}
              </button>
            ))}

          {!conversations.some(
            (chat) => chat.messages.length,
          ) && (
            <p className="empty-history">
              A fresh page.
              <br />
              See where the conversation goes.
            </p>
          )}
        </nav>

        <div className="sidebar-bottom">
          <div className="session-note">
            <span className="small-spark">
              ✳
            </span>

            <p>
              A little space for
              <br />
              <strong>
                your next big idea.
              </strong>
            </p>

            <span className="session-detail">
              Completed messages are saved and
              restored when you return.
            </span>
          </div>

          <a
            className="profile"
            href="https://github.com/masuodfathi/real-time-chat-platform"
            target="_blank"
            rel="noreferrer"
          >
            <span className="profile-avatar">
              MF
            </span>

            <span>
              <strong>Masoud Fathi</strong>
              <small>
                Real-Time Chat Platform
              </small>
            </span>

            <Icon name="external" size={14} />
          </a>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="page-title">
            <Icon name="chat" size={17} />

            <span>
              {active.messages.length
                ? active.title
                : "Your thinking space"}
            </span>
          </div>

          <div className="topbar-actions">
            <span
              className={
                "status "
                + (isSending ? "streaming" : "")
              }
              role="status"
            >
              <i />
              {isSending
                ? "Responding"
                : "Ready to chat"}
            </span>

            <button
              className="icon-button"
              type="button"
              onClick={startNewChat}
              disabled={
                isSending || isLoadingHistory
              }
              aria-label="New conversation"
              title="New conversation"
            >
              <Icon name="plus" size={19} />
            </button>
          </div>
        </header>

        {active.messages.length ? (
          <MessageList
            key={active.id}
            messages={active.messages}
          />
        ) : (
          <section className="welcome">
            <div className="welcome-inner">
              <div className="welcome-symbol">
                <Icon name="spark" size={34} />
              </div>

              <p className="eyebrow welcome-eyebrow">
                A LITTLE CURIOSITY GOES A LONG WAY
              </p>

              <h1>
                Good ideas start with
                <br />
                <span>a conversation.</span>
              </h1>

              <p className="welcome-description">
                Ask a question, untangle an idea,
                or explore something new.
                <br className="desktop-break" />
                {" "}
                I’m here to help you think it through.
              </p>

              <div className="suggestions">
                {suggestions.map((suggestion) => (
                  <button
                    key={suggestion.title}
                    className="suggestion"
                    type="button"
                    disabled={isLoadingHistory}
                    onClick={() =>
                      void sendMessage(
                        suggestion.prompt,
                      )
                    }
                  >
                    <span
                      className={
                        "suggestion-icon "
                        + suggestion.icon
                      }
                    >
                      <Icon
                        name={suggestion.icon}
                        size={21}
                      />
                    </span>

                    <strong>
                      {suggestion.title}
                    </strong>

                    <span>
                      {suggestion.description}
                    </span>

                    <span className="suggestion-arrow">
                      ↗
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </section>
        )}

        <div className="composer-area">
          {isLoadingHistory && (
            <p role="status">
              Loading chat history…
            </p>
          )}

          {historyError && (
            <div
              className="error-banner"
              role="alert"
            >
              <p>
                Could not load saved chats.
                You can retry or start a new
                conversation.
              </p>

              <button
                type="button"
                disabled={
                  isSending || isLoadingHistory
                }
                onClick={() => {
                  setIsLoadingHistory(true);
                  setHistoryError(false);
                  setHistoryAttempt(
                    (attempt) => attempt + 1,
                  );
                }}
              >
                Retry history
              </button>
            </div>
          )}

          {error && (
            <div
              className="error-banner"
              role="alert"
            >
              <div>
                <strong>
                  Let’s try that again.
                </strong>
                <p>{error.message}</p>
              </div>

              <button
                type="button"
                className="retry-button"
                onClick={() =>
                  error.reset
                    ? startNewChat()
                    : void sendMessage(
                        active.messages.at(-2)
                          ?.content || "",
                        true,
                      )
                }
              >
                {error.reset
                  ? "New chat"
                  : "Try again"}
              </button>
            </div>
          )}

          <form
            className="composer"
            onSubmit={submit}
          >
            <label
              className="sr-only"
              htmlFor="message"
            >
              Your message
            </label>

            <textarea
              ref={textarea}
              id="message"
              placeholder="What’s on your mind?"
              value={input}
              dir="auto"
              rows={1}
              onChange={(event) =>
                setInput(event.target.value)
              }
              onKeyDown={handleKeyDown}
              disabled={
                isLoadingHistory || error?.reset
              }
            />

            <div className="composer-bottom">
              <span className="composer-hint">
                <Icon name="spark" size={14} />

                {isSending
                  ? "A little thinking in progress…"
                  : "A question is a good place to start"}
              </span>

              {isSending ? (
                <button
                  className="send-button stop-button"
                  type="button"
                  onClick={() =>
                    controller.current?.abort()
                  }
                  aria-label="Stop response"
                  title="Stop response"
                >
                  <Icon name="stop" size={17} />
                </button>
              ) : (
                <button
                  className="send-button"
                  type="submit"
                  disabled={
                    isLoadingHistory
                    || !input.trim()
                    || error?.reset
                  }
                  aria-label="Send message"
                  title="Send message (Enter)"
                >
                  <Icon name="arrow" size={20} />
                </button>
              )}
            </div>
          </form>

          <div className="composer-footer">
            <span>
              AI can make mistakes. Stay curious,
              check the details.
            </span>

            <span className="keyboard-hint">
              <kbd>↵</kbd> to send
              {" "}
              <span>·</span>
              {" "}
              <kbd>shift ↵</kbd> for a new line
            </span>
          </div>
        </div>
      </main>
    </div>
  );
}