import { useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ChatMessage } from "../types/chat";
import DynamicRenderer from "./DynamicRenderer";
import Icon from "./Icon";

export default function MessageBubble({ message }: { message: ChatMessage }) {
  const [copyState, setCopyState] = useState("Copy response");
  const isAssistant = message.role === "assistant";

  async function copyResponse() {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopyState("Copied");
    } catch {
      setCopyState("Could not copy");
    }
    window.setTimeout(() => setCopyState("Copy response"), 2000);
  }

  return (
    <article
      className={`message ${message.role}`}
      aria-label={isAssistant ? "Assistant message" : "Your message"}
    >
      {isAssistant && (
        <div className="message-avatar">
          <Icon name="spark" size={18} />
        </div>
      )}
      <div className="message-body">
        <div className="message-label">
          {isAssistant ? "Assistant" : "You"}
          {message.status === "streaming" && (
            <span className="generating-label">Responding</span>
          )}
        </div>
        <div
          className={`message-content ${isAssistant ? "markdown" : ""}`}
          dir="auto"
        >
          {message.content ? (
            isAssistant ? (
              <Markdown remarkPlugins={[remarkGfm]}>{message.content}</Markdown>
            ) : (
              message.content
            )
          ) : (
            <span
              className="thinking"
              aria-label={
                message.status === "streaming"
                  ? "Thinking"
                  : "No response received"
              }
            >
              {message.status === "streaming" ? (
                <>
                  <i />
                  <i />
                  <i />
                </>
              ) : (
                "No response received."
              )}
            </span>
          )}
        </div>
        {message.components.map((component, index) => (
          <DynamicRenderer key={index} component={component} />
        ))}
        {message.status === "stopped" && (
          <p className="message-note">Response stopped</p>
        )}
        {message.status === "error" && message.content && (
          <p className="message-note">Incomplete response</p>
        )}
        {isAssistant && message.content && message.status !== "streaming" && (
          <button
            className="copy-button"
            type="button"
            onClick={copyResponse}
            aria-label={copyState}
          >
            <Icon name={copyState === "Copied" ? "check" : "copy"} size={14} />
            <span>{copyState}</span>
          </button>
        )}
      </div>
    </article>
  );
}
