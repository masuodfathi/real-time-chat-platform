import { useEffect, useRef } from "react";
import MessageBubble from "./MessageBubble";
import type { ChatMessage } from "../types/chat";

export default function MessageList({ messages }: { messages: ChatMessage[] }) {
  const container = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  useEffect(() => {
    // Follow new text unless the reader has deliberately scrolled up.
    if (following.current && container.current)
      container.current.scrollTop = container.current.scrollHeight;
  }, [messages]);

  return (
    <div
      className="message-scroll"
      ref={container}
      onScroll={() => {
        const node = container.current;
        if (node)
          following.current =
            node.scrollHeight - node.scrollTop - node.clientHeight < 100;
      }}
    >
      <div className="message-list">
        <div className="conversation-start">THE START OF SOMETHING GOOD</div>
        {messages.map((message) => (
          <MessageBubble key={message.id} message={message} />
        ))}
      </div>
    </div>
  );
}
