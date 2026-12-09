// These event shapes match backend/app/services/chat_service.py.
export type RestaurantCard = {
  component: "restaurant_card";
  props: { name: string; cuisine: string; description: string };
};

export type ChatStreamEvent =
  | { type: "conversation.started"; conversationId: string }
  | { type: "message.delta"; text: string }
  | ({ type: "ui.component" } & RestaurantCard)
  | { type: "message.done" }
  | { type: "error"; message: string };

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  components: RestaurantCard[];
  status?: "streaming" | "complete" | "error" | "stopped";
}

export interface Conversation {
  id: string;
  serverId?: string;
  title: string;
  messages: ChatMessage[];
}
