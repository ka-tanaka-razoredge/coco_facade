"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";

function createId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function createAssistantMessage(content, extra = {}) {
  return {
    id: createId(),
    role: "assistant",
    content,
    ...extra,
  };
}

function createUserMessage(content) {
  return {
    id: createId(),
    role: "user",
    content,
  };
}

function createThread() {
  return {
    id: null,
    startedAt: new Date().toISOString(),
  };
}

function formatDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "日時不明";
  }

  return new Intl.DateTimeFormat("ja-JP", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

function getThreadTitle(messages) {
  const firstUserMessage = messages.find((message) => message.role === "user");
  if (!firstUserMessage) {
    return "新しい会話";
  }

  return firstUserMessage.content.slice(0, 48);
}

function formatChatAsMarkdown(messages) {
  return messages
    .map((message) => {
      const speaker = message.role === "user" ? "You" : "Coco";
      const lines = [`## ${speaker}`, "", "/*", message.content ?? "", "*/"];

      if (message.tool && message.toolResult) {
        lines.push("", "```json", JSON.stringify(message.toolResult, null, 2), "```");
      }

      if (message.imageUrl) {
        lines.push("", `![Generated image](${message.imageUrl})`);
      }

      return lines.join("\n");
    })
    .join("\n\n");
}

function isSafeMediaUrl(value) {
  if (typeof value !== "string" || !value) {
    return false;
  }

  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function renderAssistantContent(content) {
  const blocks = String(content ?? "").split(/\n{2,}/);

  return blocks.map((block, index) => {
    const trimmed = block.trim();
    if (!trimmed) {
      return null;
    }

    const imageMatch = trimmed.match(/^<img\s+[^>]*src="([^"]+)"[^>]*\/?>$/i);
    if (imageMatch && isSafeMediaUrl(imageMatch[1])) {
      return (
        <img
          key={`img-${index}`}
          className="inline-media inline-image"
          src={imageMatch[1]}
          alt="media"
          loading="lazy"
        />
      );
    }

    const videoMatch = trimmed.match(/^<video\b[^>]*>[\s\S]*<\/video>$/i);
    if (videoMatch) {
      const srcMatch = trimmed.match(/<source\s+[^>]*src="([^"]+)"[^>]*\/?>/i);
      const typeMatch = trimmed.match(/<source\s+[^>]*type="([^"]+)"[^>]*\/?>/i);
      const sourceUrl = srcMatch?.[1] ?? "";

      if (isSafeMediaUrl(sourceUrl)) {
        return (
          <video key={`video-${index}`} className="inline-media inline-video" controls>
            <source src={sourceUrl} type={typeMatch?.[1] ?? "video/mp4"} />
            Your browser does not support the video tag.
          </video>
        );
      }
    }

    const audioMatch = trimmed.match(/^<audio\b[^>]*>[\s\S]*<\/audio>$/i);
    if (audioMatch) {
      const srcMatch = trimmed.match(/<source\s+[^>]*src="([^"]+)"[^>]*\/?>/i);
      const typeMatch = trimmed.match(/<source\s+[^>]*type="([^"]+)"[^>]*\/?>/i);
      const sourceUrl = srcMatch?.[1] ?? "";

      if (isSafeMediaUrl(sourceUrl)) {
        return (
          <audio key={`audio-${index}`} className="inline-media inline-audio" controls>
            <source src={sourceUrl} type={typeMatch?.[1] ?? "audio/mpeg"} />
            Your browser does not support the audio tag.
          </audio>
        );
      }
    }

    return (
      <p key={`text-${index}`} className="message-text">
        {block}
      </p>
    );
  });
}

function MessageBubble({ message }) {
  const isAssistant = message.role === "assistant";

  return (
    <article className={`message ${message.role}`}>
      <div className="avatar" aria-hidden="true">
        {isAssistant ? (
          <Image
            className="avatar-image"
            src="/images/coco.png"
            alt=""
            fill
            sizes="44px"
          />
        ) : null}
      </div>
      <div className="message-body">
        <p className="message-role">{message.role === "user" ? "You" : "Coco"}</p>
        <div className="message-bubble">
          {isAssistant ? (
            renderAssistantContent(message.content)
          ) : (
            <p className="message-text">{message.content}</p>
          )}

          {message.tool && message.toolResult ? (
            <details className="tool-result">
              <summary>Tool: {message.tool}</summary>
              <pre>{JSON.stringify(message.toolResult, null, 2)}</pre>
            </details>
          ) : null}

          {message.imageUrl ? (
            <img className="generated-image" src={message.imageUrl} alt="Generated image" />
          ) : null}
        </div>
      </div>
    </article>
  );
}

export default function HomePage() {
  const chatLogRef = useRef(null);
  const formRef = useRef(null);
  const textareaRef = useRef(null);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showRawMarkdown, setShowRawMarkdown] = useState(false);
  const [historyEntries, setHistoryEntries] = useState([]);
  const [historyError, setHistoryError] = useState("");
  const [currentThread, setCurrentThread] = useState(createThread);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [inputBeforeHistory, setInputBeforeHistory] = useState("");
  const [messages, setMessages] = useState(() => [
    createAssistantMessage(
      "こんにちは。8616 の AI Agent API に接続するチャットUIです。依頼内容を入力してください。",
    ),
  ]);

  const canSubmit = useMemo(() => input.trim().length > 0 && !isLoading, [input, isLoading]);
  const chatAsMarkdown = useMemo(() => formatChatAsMarkdown(messages), [messages]);
  const userPromptHistory = useMemo(
    () => messages.filter((message) => message.role === "user").map((message) => message.content),
    [messages],
  );

  useEffect(() => {
    chatLogRef.current?.scrollTo({
      top: chatLogRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages]);

  useEffect(() => {
    const loadHistory = async () => {
      try {
        const response = await fetch("/api/history", { cache: "no-store" });
        const entries = await response.json();

        if (!response.ok) {
          throw new Error(entries.error ?? "履歴を読み込めませんでした。");
        }

        setHistoryEntries(entries);
      } catch (error) {
        setHistoryError(error.message);
      }
    };

    loadHistory();
  }, []);

  const resizeTextarea = () => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }

    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 420)}px`;
  };

  const resetChat = () => {
    setMessages([
      createAssistantMessage(
        "こんにちは。8616 の AI Agent API に接続するチャットUIです。依頼内容を入力してください。",
      ),
    ]);
    setCurrentThread(createThread());
    setInput("");
    setHistoryIndex(-1);
    setInputBeforeHistory("");

    requestAnimationFrame(() => {
      resizeTextarea();
      textareaRef.current?.focus();
    });
  };

  const saveCurrentThread = async () => {
    if (!messages.some((message) => message.role === "user")) {
      return true;
    }

    setIsSaving(true);
    setHistoryError("");

    try {
      const updatedAt = new Date().toISOString();
      const response = await fetch("/api/history", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: currentThread.id,
          title: getThreadTitle(messages),
          startedAt: currentThread.startedAt,
          updatedAt,
          messages,
        }),
      });
      const entry = await response.json();

      if (!response.ok) {
        throw new Error(entry.error ?? "履歴を保存できませんでした。");
      }

      setCurrentThread((thread) => ({ ...thread, id: entry.id }));
      setHistoryEntries((current) =>
        [entry, ...current.filter((currentEntry) => currentEntry.id !== entry.id)].sort(
          (left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
        ),
      );
      return true;
    } catch (error) {
      setHistoryError(error.message);
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handleNewChat = async () => {
    if (isLoading || isSaving) {
      return;
    }

    if (await saveCurrentThread()) {
      resetChat();
    }
  };

  const openHistory = (entry) => {
    if (isLoading || isSaving) {
      return;
    }

    setMessages(entry.messages);
    setCurrentThread({
      id: entry.id,
      startedAt: entry.startedAt,
    });
    setInput("");
    setHistoryIndex(-1);
    setInputBeforeHistory("");
    setHistoryError("");
  };

  const isCaretOnFirstLine = (target) => {
    const caretStart = target.selectionStart;
    const caretEnd = target.selectionEnd;

    if (caretStart !== caretEnd) {
      return false;
    }

    return !target.value.slice(0, caretStart).includes("\n");
  };

  const showPromptFromHistory = (nextIndex) => {
    const nextPrompt = userPromptHistory[nextIndex];
    if (typeof nextPrompt !== "string") {
      return;
    }

    setHistoryIndex(nextIndex);
    setInput(nextPrompt);

    requestAnimationFrame(() => {
      resizeTextarea();
      textareaRef.current?.setSelectionRange(nextPrompt.length, nextPrompt.length);
    });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    const query = input.trim();
    if (!query || isLoading) {
      return;
    }

    const userMessage = createUserMessage(query);
    const pendingMessage = createAssistantMessage("Thinking...");

    setMessages((current) => [...current, userMessage, pendingMessage]);
    setInput("");
    setIsLoading(true);

    requestAnimationFrame(() => resizeTextarea());

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error ?? `Request failed (${response.status})`);
      }

      setMessages((current) => [
        ...current.filter((message) => message.id !== pendingMessage.id),
        createAssistantMessage(result.answer ?? "", {
          tool: result.tool ?? null,
          toolResult: result.tool_result ?? null,
          imageUrl: result.imageUrl ?? null,
        }),
      ]);
    } catch (error) {
      setMessages((current) => [
        ...current.filter((message) => message.id !== pendingMessage.id),
        createAssistantMessage(`エラー: ${error.message}`),
      ]);
    } finally {
      setIsLoading(false);
      textareaRef.current?.focus();
    }
  };

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div>
          <p className="sidebar-label">AI Agent</p>
          <h1>Chat UI for Coco</h1>
          <p className="sidebar-copy"></p>
        </div>

        <div className="sidebar-actions">
          <button
            className="secondary-button"
            type="button"
            onClick={handleNewChat}
            disabled={isLoading || isSaving}
          >
            {isSaving ? "保存中..." : "新しいチャット"}
          </button>

          <div className="thread-list" aria-label="保存済みのチャット履歴">
            <p className="thread-list-label">チャット履歴</p>
            {historyEntries.map((entry) => (
              <button
                key={entry.id}
                className={`thread-button ${entry.id === currentThread.id ? "active" : ""}`}
                type="button"
                onClick={() => openHistory(entry)}
                disabled={isLoading || isSaving}
              >
                <span className="thread-title">{entry.title || "新しい会話"}</span>
                <span className="thread-dates">
                  開始: {formatDateTime(entry.startedAt)}
                  <br />
                  更新: {formatDateTime(entry.updatedAt)}
                </span>
              </button>
            ))}
            {!historyEntries.length && !historyError ? (
              <p className="thread-empty">保存済みのチャットはありません。</p>
            ) : null}
            {historyError ? <p className="history-error">{historyError}</p> : null}
          </div>
        </div>
      </aside>

      <section className="chat-panel">
        <header className="chat-header">
          <div>
            <h2>8616 API Interface</h2>
            <p>Coco is at loaclhost:8616.</p>
          </div>
          <button
            className="markdown-toggle"
            type="button"
            aria-pressed={showRawMarkdown}
            onClick={() => setShowRawMarkdown((current) => !current)}
          >
            {showRawMarkdown ? "通常表示" : "Markdown表示"}
          </button>
        </header>

        <div className="chat-main">
          <div ref={chatLogRef} className="chat-log">
            {showRawMarkdown ? (
              <pre className="raw-markdown">{chatAsMarkdown}</pre>
            ) : (
              messages.map((message) => <MessageBubble key={message.id} message={message} />)
            )}
          </div>

        </div>

        <form ref={formRef} className="composer" onSubmit={handleSubmit}>
            <textarea
              ref={textareaRef}
              value={input}
              rows={1}
              placeholder="AI Agent に依頼内容を入力..."
              onChange={(event) => {
                setInput(event.target.value);
                setHistoryIndex(-1);
                setInputBeforeHistory("");
                resizeTextarea();
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowUp") {
                  const target = event.currentTarget;
                  if (isCaretOnFirstLine(target) && userPromptHistory.length > 0) {
                    event.preventDefault();

                    if (historyIndex === -1) {
                      setInputBeforeHistory(input);
                      showPromptFromHistory(userPromptHistory.length - 1);
                    } else if (historyIndex > 0) {
                      showPromptFromHistory(historyIndex - 1);
                    }
                  }
                  return;
                }

                if (event.key === "ArrowDown" && historyIndex >= 0) {
                  const target = event.currentTarget;
                  if (isCaretOnFirstLine(target)) {
                    event.preventDefault();

                    if (historyIndex < userPromptHistory.length - 1) {
                      showPromptFromHistory(historyIndex + 1);
                    } else {
                      setHistoryIndex(-1);
                      setInput(inputBeforeHistory);
                      setInputBeforeHistory("");

                      requestAnimationFrame(() => {
                        resizeTextarea();
                        textareaRef.current?.setSelectionRange(
                          inputBeforeHistory.length,
                          inputBeforeHistory.length,
                        );
                      });
                    }
                  }
                  return;
                }

                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  formRef.current?.requestSubmit();
                }
              }}
            />
            <button type="submit" disabled={!canSubmit}>
              {isLoading ? "送信中..." : "送信"}
            </button>
        </form>
      </section>
    </main>
  );
}
