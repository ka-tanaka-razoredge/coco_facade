"use client";

import Image from "next/image";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";

const MEMO_STORAGE_KEY = "coco.memoWidgets";

function createId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// crypto.randomUUID is missing on plain http pages other than localhost.
function createRequestId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function createAssistantMessage(content, extra = {}) {
  return {
    id: createId(),
    role: "assistant",
    content,
    ...extra,
  };
}

function createAssistantMessageFromResult(result) {
  return createAssistantMessage(result.answer ?? "", {
    tool: result.tool ?? null,
    toolResult: result.tool_result ?? null,
    imageUrl: result.imageUrl ?? null,
    // ツール一覧のカードの段: 直属の agent / 自分のツール / 孫以下の agent (空の段は入れない)
    toolCardGroups: [result.agent_cards, result.tool_cards, result.descendant_cards].filter(
      (cards) => Array.isArray(cards) && cards.length > 0,
    ),
    confirmation: result.confirmation ? { ...result.confirmation, status: "pending" } : null,
    imageJobId:
      result.tool === "generate_image" && result.tool_result?.job_id ? result.tool_result.job_id : null,
  });
}

const IMAGE_JOB_POLL_MS = 2000;
const IMAGE_JOB_TIMEOUT_MS = 15 * 60 * 1000;

function createUserMessage(content, attachments = []) {
  return {
    id: createId(),
    role: "user",
    content,
    ...(attachments.length ? { attachments } : {}),
  };
}

const PASTEABLE_MEDIA = /^(image|video|audio)\//;

function mediaKind(type) {
  return String(type ?? "").split("/")[0];
}

function MediaPreview({ url, type, name, className = "" }) {
  const kind = mediaKind(type);
  if (kind === "image") {
    return <img className={`inline-media inline-image ${className}`} src={url} alt={name ?? "attachment"} />;
  }
  if (kind === "video") {
    return <video className={`inline-media inline-video ${className}`} src={url} controls />;
  }
  if (kind === "audio") {
    return <audio className={`inline-media inline-audio ${className}`} src={url} controls />;
  }
  return null;
}

async function uploadAttachment(attachment) {
  const response = await fetch("/api/uploads", {
    method: "POST",
    headers: { "Content-Type": attachment.type },
    body: attachment.file,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error ?? `Upload failed (${response.status})`);
  }
  return { ...result, name: attachment.name };
}

function buildQueryWithAttachments(text, uploaded) {
  if (!uploaded.length) {
    return text;
  }
  const lines = uploaded.map((file) => `- ${file.absolutePath} (${file.type}, ${file.name})`);
  return [text || "添付ファイルを確認してください。", "", "添付ファイル:", ...lines].join("\n");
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

      for (const attachment of message.attachments ?? []) {
        lines.push("", `![${attachment.name}](${attachment.url})`);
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

const CONFIRMATION_STATUS_LABELS = {
  running: "実行中...",
  approved: "実行しました",
  cancelled: "キャンセルしました",
};

function ConfirmationPanel({ confirmation, disabled, onDecide }) {
  const status = confirmation.status ?? "pending";

  return (
    <div className="confirmation">
      <p className="confirmation-title">変更の確認</p>
      <p className="message-text">{confirmation.summary}</p>
      <details className="tool-result" open>
        <summary>実行するスクリプト</summary>
        <pre>{confirmation.script}</pre>
      </details>
      {status === "pending" ? (
        <div className="confirmation-actions">
          <button type="button" onClick={() => onDecide(true)} disabled={disabled}>
            実行
          </button>
          <button
            className="secondary-button"
            type="button"
            onClick={() => onDecide(false)}
            disabled={disabled}
          >
            キャンセル
          </button>
        </div>
      ) : (
        <p className="confirmation-status">{CONFIRMATION_STATUS_LABELS[status] ?? status}</p>
      )}
    </div>
  );
}

// /tools の一覧で、ツールごとに 1 枚出すカード。画像が無いツールは頭文字で代用する
function ToolCard({ card }) {
  const name = String(card?.name ?? "");

  return (
    <div className="tool-card">
      <div className="tool-card-image">
        {card?.imageUrl ? (
          <img src={card.imageUrl} alt="" loading="lazy" />
        ) : (
          <span className="tool-card-initial" aria-hidden="true">
            {name.charAt(0).toUpperCase()}
          </span>
        )}
      </div>
      <div className="tool-card-body">
        <p className="tool-card-name">{name}</p>
        {card?.description ? <p className="tool-card-description">{card.description}</p> : null}
      </div>
    </div>
  );
}

function MessageBubble({ message, confirmDisabled, onConfirm }) {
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

          {/* 段の間に separator を引く */}
          {(message.toolCardGroups ?? []).map((cards, index) => (
            <Fragment key={cards[0].name}>
              {index > 0 ? <hr className="tool-cards-separator" /> : null}
              <div className="tool-cards">
                {cards.map((card) => (
                  <ToolCard key={card.name} card={card} />
                ))}
              </div>
            </Fragment>
          ))}

          {(message.attachments ?? []).map((attachment) => (
            <MediaPreview key={attachment.path} {...attachment} />
          ))}

          {message.confirmation ? (
            <ConfirmationPanel
              confirmation={message.confirmation}
              disabled={confirmDisabled}
              onDecide={(approved) => onConfirm(message.id, approved)}
            />
          ) : null}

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
  // The /ask request in flight, so the stop button can abort it.
  const pendingRequestRef = useRef(null);
  const [isSaving, setIsSaving] = useState(false);
  const [showRawMarkdown, setShowRawMarkdown] = useState(false);
  const [openMenu, setOpenMenu] = useState(null);
  const menuBarRef = useRef(null);
  const [widgets, setWidgets] = useState([]);
  const [now, setNow] = useState(() => Date.now());
  const [isRightPaneOpen, setIsRightPaneOpen] = useState(false);
  const memoDialogRef = useRef(null);
  const [memoDraft, setMemoDraft] = useState("");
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

  const [attachments, setAttachments] = useState([]);

  const canSubmit = useMemo(
    () => (input.trim().length > 0 || attachments.length > 0) && !isLoading,
    [input, attachments, isLoading],
  );

  const addAttachments = (files) => {
    const media = files.filter((file) => PASTEABLE_MEDIA.test(file.type));
    if (!media.length) {
      return false;
    }
    setAttachments((current) => [
      ...current,
      ...media.map((file) => ({
        id: createId(),
        file,
        name: file.name || `pasted.${file.type.split("/")[1] ?? "bin"}`,
        type: file.type,
        previewUrl: URL.createObjectURL(file),
      })),
    ]);
    return true;
  };

  const removeAttachment = (id) => {
    setAttachments((current) => {
      const target = current.find((attachment) => attachment.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return current.filter((attachment) => attachment.id !== id);
    });
  };

  const clearAttachments = () => {
    setAttachments((current) => {
      current.forEach((attachment) => URL.revokeObjectURL(attachment.previewUrl));
      return [];
    });
  };

  const handlePaste = (event) => {
    const files = Array.from(event.clipboardData?.files ?? []);
    // Let plain-text pastes through untouched; only take over when media is on the clipboard.
    if (addAttachments(files) && !event.clipboardData.getData("text/plain")) {
      event.preventDefault();
    }
  };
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
    clearAttachments();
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

  useEffect(() => {
    if (!openMenu) {
      return undefined;
    }
    const handlePointerDown = (event) => {
      if (!menuBarRef.current?.contains(event.target)) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setOpenMenu(null);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenu]);

  const hasRunningTimer = widgets.some(
    (widget) => widget.type === "timer" && widget.endsAt > now,
  );

  useEffect(() => {
    if (!hasRunningTimer) {
      return undefined;
    }
    let frameId;
    const tick = () => {
      setNow(Date.now());
      frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [hasRunningTimer]);

  const removeWidget = (id) => {
    setWidgets((current) => current.filter((widget) => widget.id !== id));
  };

  const startGadgetTimer = (minutes) => {
    const startedAt = Date.now();
    setNow(startedAt);
    setWidgets((current) => [
      ...current,
      { id: createId(), type: "timer", minutes, endsAt: startedAt + minutes * 60 * 1000 },
    ]);
  };

  const showRiskyPeriod = () => {
    setWidgets((current) =>
      current.some((widget) => widget.type === "risky")
        ? current
        : [...current, { id: createId(), type: "risky" }],
    );
  };

  const memosLoadedRef = useRef(false);

  // 保存 effect を読み込み effect より先に宣言し、初回に空配列で上書きしないようにする
  useEffect(() => {
    if (!memosLoadedRef.current) {
      return;
    }
    const memos = widgets
      .filter((widget) => widget.type === "memo")
      .map(({ id, html }) => ({ id, html }));
    try {
      localStorage.setItem(MEMO_STORAGE_KEY, JSON.stringify(memos));
    } catch {
      // 保存できない環境では永続化をあきらめる
    }
  }, [widgets]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(MEMO_STORAGE_KEY) || "[]");
      if (Array.isArray(saved) && saved.length > 0) {
        const memos = saved
          .filter((memo) => memo?.id && typeof memo.html === "string")
          .map((memo) => ({ id: memo.id, type: "memo", html: memo.html }));
        setWidgets((current) => {
          const existingIds = new Set(current.map((widget) => widget.id));
          return [...memos.filter((memo) => !existingIds.has(memo.id)), ...current];
        });
      }
    } catch {
      // 壊れた保存データは無視する
    }
    memosLoadedRef.current = true;
  }, []);

  const openMemoDialog = () => {
    setMemoDraft("");
    memoDialogRef.current?.showModal();
  };

  const closeMemoDialog = () => {
    memoDialogRef.current?.close();
  };

  const createMemo = () => {
    if (!memoDraft.trim()) {
      return;
    }
    setWidgets((current) => [...current, { id: createId(), type: "memo", html: memoDraft }]);
    closeMemoDialog();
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

    const text = input.trim();
    if ((!text && !attachments.length) || isLoading) {
      return;
    }

    setIsLoading(true);

    let uploaded = [];
    try {
      uploaded = await Promise.all(attachments.map(uploadAttachment));
    } catch (error) {
      // Keep the text and attachments so the user can retry.
      setMessages((current) => [...current, createAssistantMessage(`エラー: ${error.message}`)]);
      setIsLoading(false);
      return;
    }

    const query = buildQueryWithAttachments(text, uploaded);
    const userMessage = createUserMessage(
      text,
      uploaded.map(({ path, url, type, name }) => ({ path, url, type, name })),
    );
    const pendingMessage = createAssistantMessage("Thinking...");
    const requestId = createRequestId();
    const controller = new AbortController();
    pendingRequestRef.current = { requestId, controller };

    setMessages((current) => [...current, userMessage, pendingMessage]);
    setInput("");
    clearAttachments();

    requestAnimationFrame(() => resizeTextarea());

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query, request_id: requestId }),
        signal: controller.signal,
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error ?? `Request failed (${response.status})`);
      }

      const assistantMessage = createAssistantMessageFromResult(result);
      setMessages((current) => [
        ...current.filter((message) => message.id !== pendingMessage.id),
        assistantMessage,
      ]);
      if (assistantMessage.imageJobId) {
        pollImageJob(assistantMessage.id, assistantMessage.imageJobId);
      }
    } catch (error) {
      const text = controller.signal.aborted ? "停止しました。" : `エラー: ${error.message}`;
      setMessages((current) => [
        ...current.filter((message) => message.id !== pendingMessage.id),
        createAssistantMessage(text),
      ]);
    } finally {
      pendingRequestRef.current = null;
      setIsLoading(false);
      textareaRef.current?.focus();
    }
  };

  // Stop button: stop waiting here and tell Coco to skip its remaining LLM calls and tools.
  const handleStop = () => {
    const pending = pendingRequestRef.current;
    if (!pending) {
      return;
    }
    pending.controller.abort();
    fetch("/api/cancel", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ request_id: pending.requestId }),
    }).catch(() => {});
  };

  const updateMessage = (messageId, fields) => {
    setMessages((current) =>
      current.map((message) => (message.id === messageId ? { ...message, ...fields } : message)),
    );
  };

  // Runs in the background so the chat input stays usable while the image is generated.
  const pollImageJob = async (messageId, jobId) => {
    const deadline = Date.now() + IMAGE_JOB_TIMEOUT_MS;

    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, IMAGE_JOB_POLL_MS));

      try {
        const response = await fetch(`/api/image-job?id=${encodeURIComponent(jobId)}`, {
          cache: "no-store",
        });
        const job = await response.json();

        if (!response.ok) {
          throw new Error(job.error ?? `Request failed (${response.status})`);
        }

        if (job.state === "done") {
          updateMessage(messageId, {
            content: `画像を生成しました。\nprompt: ${job.prompt}`,
            toolResult: job,
            imageUrl: job.imageUrl ?? null,
            imageJobId: null,
          });
          return;
        }

        if (job.state === "error") {
          updateMessage(messageId, {
            content: `画像生成に失敗しました: ${job.error}`,
            toolResult: job,
            imageJobId: null,
          });
          return;
        }
      } catch (error) {
        updateMessage(messageId, {
          content: `画像生成の状態を取得できませんでした: ${error.message}`,
          imageJobId: null,
        });
        return;
      }
    }

    updateMessage(messageId, { content: "画像生成がタイムアウトしました。", imageJobId: null });
  };

  const setConfirmationStatus = (messageId, status) => {
    setMessages((current) =>
      current.map((message) =>
        message.id === messageId && message.confirmation
          ? { ...message, confirmation: { ...message.confirmation, status } }
          : message,
      ),
    );
  };

  const handleConfirm = async (messageId, approved) => {
    const target = messages.find((message) => message.id === messageId);
    if (!target?.confirmation || isLoading) {
      return;
    }

    const pendingMessage = createAssistantMessage(
      approved ? target.confirmation.running_message ?? "実行中..." : "キャンセル中...",
    );
    setConfirmationStatus(messageId, "running");
    setMessages((current) => [...current, pendingMessage]);
    setIsLoading(true);

    try {
      const response = await fetch("/api/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: target.confirmation.id, approved }),
      });
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error ?? `Request failed (${response.status})`);
      }

      setConfirmationStatus(messageId, approved ? "approved" : "cancelled");
      setMessages((current) => [
        ...current.filter((message) => message.id !== pendingMessage.id),
        createAssistantMessageFromResult(result),
      ]);
    } catch (error) {
      // The request may not have reached the agent; let the user decide again.
      setConfirmationStatus(messageId, "pending");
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
      <nav className="menu-bar" ref={menuBarRef} aria-label="メニューバー">
        <div className="menu">
          <button
            className={`menu-button ${openMenu === "file" ? "active" : ""}`}
            type="button"
            aria-haspopup="menu"
            aria-expanded={openMenu === "file"}
            onClick={() => setOpenMenu((current) => (current === "file" ? null : "file"))}
          >
            File
          </button>
          {openMenu === "file" ? (
            <div className="menu-dropdown" role="menu">
              <button
                className="menu-item"
                type="button"
                role="menuitem"
                disabled={isLoading || isSaving}
                onClick={() => {
                  setOpenMenu(null);
                  handleNewChat();
                }}
              >
                新しいチャット
              </button>
            </div>
          ) : null}
        </div>
        <div className="menu">
          <button
            className={`menu-button ${openMenu === "gadget" ? "active" : ""}`}
            type="button"
            aria-haspopup="menu"
            aria-expanded={openMenu === "gadget"}
            onClick={() => setOpenMenu((current) => (current === "gadget" ? null : "gadget"))}
          >
            Gadget
          </button>
          {openMenu === "gadget" ? (
            <div className="menu-dropdown" role="menu">
              <button
                className="menu-item"
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  startGadgetTimer(3);
                }}
              >
                3 minutes
              </button>
              <button
                className="menu-item"
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  // TODO: 5 minutes の動作を実装
                }}
              >
                5 minutes
              </button>
              <button
                className="menu-item"
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  showRiskyPeriod();
                }}
              >
                under risky period
              </button>
              <button
                className="menu-item"
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  openMemoDialog();
                }}
              >
                add memo
              </button>
            </div>
          ) : null}
        </div>
      </nav>

      <dialog ref={memoDialogRef} className="memo-dialog" aria-label="add memo">
        <form
          method="dialog"
          onSubmit={(event) => {
            event.preventDefault();
            createMemo();
          }}
        >
          <textarea
            value={memoDraft}
            onChange={(event) => setMemoDraft(event.target.value)}
            placeholder="<p>HTML を入力</p>"
            rows={10}
          />
          <div className="widget-actions">
            <button type="submit" disabled={!memoDraft.trim()}>
              create
            </button>
            <button type="button" className="secondary" onClick={closeMemoDialog}>
              cancel
            </button>
          </div>
        </form>
      </dialog>

      <div className="widget-container" role="region" aria-label="container for widgets">
        {widgets.map((widget) => {
          if (widget.type === "timer") {
            const remainingMs = Math.max(0, widget.endsAt - now);
            const isFinished = remainingMs === 0;
            const mm = String(Math.floor(remainingMs / 60000)).padStart(2, "0");
            const ss = String(Math.floor(remainingMs / 1000) % 60).padStart(2, "0");
            const ms = String(remainingMs % 1000).padStart(3, "0");
            return (
              <div key={widget.id} className={`widget ${isFinished ? "finished" : ""}`}>
                <span className="widget-label">
                  {isFinished ? "Time's up!" : `${widget.minutes} minutes`}
                </span>
                <span className="widget-countdown">{`${mm}:${ss}.${ms}`}</span>
                <div className="widget-actions">
                  <button
                    type="button"
                    disabled={!isFinished}
                    onClick={() => removeWidget(widget.id)}
                  >
                    I got it
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={isFinished}
                    onClick={() => removeWidget(widget.id)}
                  >
                    cancel
                  </button>
                </div>
              </div>
            );
          }
          if (widget.type === "memo") {
            return (
              <div key={widget.id} className="widget memo">
                <iframe
                  className="memo-frame"
                  title="memo"
                  sandbox="allow-same-origin"
                  srcDoc={`<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:8px;color:#000;background:#fff;font-family:Inter,"Noto Sans JP",system-ui,sans-serif;}</style>${widget.html}`}
                  onLoad={(event) => {
                    const frame = event.currentTarget;
                    const height = frame.contentDocument?.documentElement.scrollHeight;
                    if (height) {
                      frame.style.height = `${height}px`;
                    }
                  }}
                />
                <div className="widget-actions">
                  <button type="button" onClick={() => removeWidget(widget.id)}>
                    expired
                  </button>
                </div>
              </div>
            );
          }
          return (
            <div key={widget.id} className="widget risky">
              <span className="widget-message">You are in under risky period!</span>
              <div className="widget-actions">
                <button type="button" onClick={() => removeWidget(widget.id)}>
                  solved
                </button>
              </div>
            </div>
          );
        })}
      </div>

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
              messages.map((message) => (
                <MessageBubble
                  key={message.id}
                  message={message}
                  confirmDisabled={isLoading}
                  onConfirm={handleConfirm}
                />
              ))
            )}
          </div>

        </div>

        <form ref={formRef} className="composer" onSubmit={handleSubmit}>
            {attachments.length ? (
              <div className="attachment-tray">
                {attachments.map((attachment) => (
                  <div key={attachment.id} className="attachment-item" title={attachment.name}>
                    <MediaPreview
                      url={attachment.previewUrl}
                      type={attachment.type}
                      name={attachment.name}
                      className="attachment-media"
                    />
                    <button
                      type="button"
                      className="attachment-remove"
                      aria-label={`${attachment.name} を削除`}
                      onClick={() => removeAttachment(attachment.id)}
                      disabled={isLoading}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            <textarea
              ref={textareaRef}
              value={input}
              rows={1}
              placeholder="AI Agent に依頼内容を入力..."
              onPaste={handlePaste}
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
            {isLoading && pendingRequestRef.current ? (
              <button type="button" onClick={handleStop}>
                停止
              </button>
            ) : (
              <button type="submit" disabled={!canSubmit}>
                {isLoading ? "送信中..." : "送信"}
              </button>
            )}
        </form>
      </section>

      <aside className={`right-pane ${isRightPaneOpen ? "open" : ""}`}>
        <button
          className="right-pane-toggle"
          type="button"
          aria-expanded={isRightPaneOpen}
          aria-label={isRightPaneOpen ? "右ペインを折り畳む" : "右ペインを開く"}
          onClick={() => setIsRightPaneOpen((current) => !current)}
        >
          {isRightPaneOpen ? "»" : "«"}
        </button>
        {isRightPaneOpen ? <div className="right-pane-body" /> : null}
      </aside>
    </main>
  );
}
