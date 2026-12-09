// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { ChatApiError, streamChat } from "./services/chatApi";

vi.mock("./services/chatApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./services/chatApi")>()),
  streamChat: vi.fn(),
}));
const stream = vi.mocked(streamChat);

beforeEach(() => {
  stream.mockReset();
  stream.mockImplementation(async (_text, _id, onEvent) => {
    onEvent({ type: "conversation.started", conversationId: "server-123" });
    onEvent({
      type: "message.delta",
      text: '**Hello** from the assistant.\n\n```python\nprint("hello")\n```',
    });
    onEvent({ type: "message.done" });
  });
});
afterEach(cleanup);

async function send(text: string) {
  await userEvent.type(
    screen.getByRole("textbox", { name: "Your message" }),
    text,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Send message" }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Stop response" })).toBeNull(),
  );
}

describe("Chat presentation flow", () => {
  it("starts empty, rejects whitespace, and renders a real conversation with Markdown", async () => {
    render(<App />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain(
      "Good ideas",
    );
    expect(stream).not.toHaveBeenCalled();
    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "   " } });
    fireEvent.keyDown(textbox, { key: "Enter", code: "Enter" });
    expect(stream).not.toHaveBeenCalled();
    fireEvent.change(textbox, { target: { value: "" } });
    await send("Hello there");
    expect(screen.getByRole("article", { name: "Your message" }).textContent).toContain(
      "Hello there",
    );
    expect(
      screen.getByLabelText("Assistant message").querySelector("strong")
        ?.textContent,
    ).toBe("Hello");
    expect(
      screen.getByLabelText("Assistant message").querySelector("pre")
        ?.textContent,
    ).toContain('print("hello")');
  });

  it("reuses the backend conversation ID and starts new chats with no previous ID", async () => {
    render(<App />);
    await send("First question");
    await send("Follow up");
    expect(stream.mock.calls[1][1]).toBe("server-123");
    await userEvent.click(
      screen.getAllByRole("button", {
        name: "New conversation",
      })[0],
    );
    expect(screen.queryByLabelText("Assistant message")).toBeNull();
    await send("Another subject");
    expect(stream.mock.calls[2][1]).toBeUndefined();
    await userEvent.click(
      screen.getByRole("button", { name: "First question" }),
    );
    expect(screen.getAllByRole("article", { name: "Your message" })).toHaveLength(2);
  });

  it("shows partial streaming text, prevents concurrent sends, and stops a response", async () => {
    stream.mockImplementation(
      (_text, _id, onEvent, signal) =>
        new Promise((_resolve, reject) => {
          onEvent({
            type: "conversation.started",
            conversationId: "server-123",
          });
          onEvent({ type: "message.delta", text: "A partial response" });
          signal.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    render(<App />);
    await userEvent.type(screen.getByRole("textbox"), "Stream this");
    await userEvent.keyboard("{Enter}{Enter}");
    await waitFor(() =>
      expect(screen.getByLabelText("Assistant message").textContent).toContain(
        "A partial response",
      ),
    );
    expect(stream).toHaveBeenCalledTimes(1);
    expect(
      screen
        .getAllByRole("button", { name: "New conversation" })
        .every((button) => (button as HTMLButtonElement).disabled),
    ).toBe(true);
    await userEvent.click(
      screen.getByRole("button", { name: "Stop response" }),
    );
    await waitFor(() =>
      expect(screen.getByText("Response stopped")).toBeTruthy(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps partial failures visible and replaces the failed attempt on explicit retry", async () => {
    stream.mockImplementationOnce(async (_text, _id, onEvent) => {
      onEvent({ type: "conversation.started", conversationId: "server-123" });
      onEvent({ type: "message.delta", text: "Partial answer" });
      throw new Error("Provider unavailable");
    });
    render(<App />);
    await send("Try a question");
    expect(screen.getByRole("alert").textContent).toContain(
      "Provider unavailable",
    );
    expect(screen.getByText("Incomplete response")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getAllByRole("article", { name: "Your message" })).toHaveLength(1);
    expect(stream.mock.calls[1][1]).toBe("server-123");
  });

  it("offers a new conversation when the server no longer recognizes the ID", async () => {
    render(<App />);
    await send("Start here");
    stream.mockRejectedValueOnce(
      new ChatApiError("Conversation not found.", 404),
    );
    await send("Next message");
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).disabled).toBe(
      true,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "New chat" }),
    );
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).disabled).toBe(
      false,
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders the backend restaurant card without a fake details button", async () => {
    stream.mockImplementationOnce(async (_text, _id, onEvent) => {
      onEvent({ type: "conversation.started", conversationId: "server-123" });
      onEvent({
        type: "message.delta",
        text: "Here is a sample Italian restaurant: Demo Trattoria.",
      });
      onEvent({
        type: "ui.component",
        component: "restaurant_card",
        props: {
          name: "Demo Trattoria",
          cuisine: "Italian",
          description: "Sample restaurant card for the UI demo.",
        },
      });
      onEvent({ type: "message.done" });
    });
    render(<App />);
    await userEvent.click(
      screen.getByRole("button", { name: /Find a little inspiration/ }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Demo Trattoria" }),
      ).toBeTruthy(),
    );
    expect(stream.mock.calls[0][0]).toBe("Show me an Italian restaurant");
    expect(
      screen.getByLabelText("Restaurant recommendation").textContent,
    ).toContain("SAMPLE CARD");
    expect(screen.queryByRole("button", { name: "View Details" })).toBeNull();
  });

  it("renders Persian text and treats model HTML as text instead of executable markup", async () => {
    stream.mockImplementationOnce(async (_text, _id, onEvent) => {
      onEvent({ type: "conversation.started", conversationId: "server-123" });
      onEvent({
        type: "message.delta",
        text: 'سلام! <img src=x onerror="alert(1)">',
      });
      onEvent({ type: "message.done" });
    });
    render(<App />);
    await act(async () => {
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "سلام" },
      });
    });
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Assistant message").textContent).toContain(
        "سلام!",
      ),
    );
    expect(
      screen.getByLabelText("Assistant message").querySelector("img"),
    ).toBeNull();
    expect(
      screen.getByLabelText("Assistant message").querySelector('[dir="auto"]'),
    ).toBeTruthy();
  });
});
