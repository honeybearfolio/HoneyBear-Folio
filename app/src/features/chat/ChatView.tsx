import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
} from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-shell";
import { rust } from "../../api/tauri-client";
import { useTranslation } from "react-i18next";
import { STORAGE_KEYS } from "../../constants/app";
import ChatSetup from "./ChatSetup";
import CustomSelect from "../../components/ui/CustomSelect";
import ReactMarkdown, {
  type Components,
  type ExtraProps,
} from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Element } from "hast";
import {
  Plus,
  Send,
  Trash2,
  Pencil,
  Loader2,
  Bot,
  User,
  MessageSquare,
  Wrench,
  ChevronDown,
  ChevronRight,
  Square,
  Brain,
  Lightbulb,
  Copy,
  Check,
} from "lucide-react";
import "../../styles/Chat.css";
import { copyText, useContextMenu } from "../../components/ui/ContextMenu";
import { usePrivacyStore } from "../../stores/privacy";
import { useToast } from "../../stores/toast";
import { handleAsyncError } from "../../utils/errors";

const TOOL_DISPLAY_NAMES: Record<string, string> = {
  get_accounts: "accounts",
  get_transactions: "transactions",
  get_categories: "categories",
  get_payees: "payees",
  get_scheduled_transactions: "scheduled transactions",
  get_rules: "rules",
  get_exchange_rates: "exchange rates",
  get_assets: "assets",
  get_goals: "goals",
  get_asset_valuations: "asset valuations",
  get_total_assets_value: "total assets value",
  get_liabilities: "liabilities",
  get_liability_valuations: "liability valuations",
  get_total_liabilities_value: "total liabilities value",
  get_portfolio_holdings: "portfolio holdings",
  get_net_worth: "net worth",
};

/** Renders markdown links so they open in the system browser instead of navigating the app webview. */
function MarkdownLink({
  href,
  children,
  ...rest
}: React.ComponentPropsWithoutRef<"a"> & ExtraProps) {
  return (
    <a
      {...rest}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => {
        e.preventDefault();
        if (href) void open(href);
      }}
    >
      {children}
    </a>
  );
}

function findCodeElement(node?: Element): Element | undefined {
  if (!node) return undefined;
  return node.children.find(
    (child): child is Element =>
      child.type === "element" && child.tagName === "code",
  );
}

function codeElementText(code?: Element): string {
  if (!code) return "";
  return code.children
    .filter(
      (child): child is { type: "text"; value: string } =>
        child.type === "text",
    )
    .map((child) => child.value)
    .join("");
}

/** Renders fenced code blocks with a language label and a copy-to-clipboard button. */
function CodeBlockPre({
  node,
  children,
  ...rest
}: React.ComponentPropsWithoutRef<"pre"> & ExtraProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const codeElement = findCodeElement(node);
  const classNames = codeElement?.properties.className ?? [];
  const languageClass = classNames.find(
    (name) => typeof name === "string" && name.startsWith("language-"),
  );
  const language = languageClass?.slice("language-".length) || "text";
  const codeText = codeElementText(codeElement);

  return (
    <div className="chat-code-block">
      <div className="chat-code-header">
        <span className="chat-code-lang">{language}</span>
        <button
          type="button"
          className="chat-code-copy"
          onClick={() => {
            void copyText(codeText.replace(/\n$/, ""));
            setCopied(true);
            setTimeout(() => {
              setCopied(false);
            }, 1500);
          }}
        >
          {copied ? (
            <Check className="w-3 h-3" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
          {copied ? t("chat.copied") : t("chat.copy_code")}
        </button>
      </div>
      <pre {...rest}>{children}</pre>
    </div>
  );
}

const markdownComponents: Components = {
  a: MarkdownLink,
  pre: CodeBlockPre,
};

function MarkdownContent({ content }: { content: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
      {content}
    </ReactMarkdown>
  );
}

interface ReasoningBlockProps {
  thinking?: string;
  defaultExpanded?: boolean;
}

function ReasoningBlock({
  thinking,
  defaultExpanded = false,
}: ReasoningBlockProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const contentRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);

  useLayoutEffect(() => {
    if (expanded && shouldAutoScrollRef.current && contentRef.current) {
      contentRef.current.scrollTop = contentRef.current.scrollHeight;
    }
  }, [expanded, thinking]);

  if (!thinking) return null;
  return (
    <div className="chat-reasoning">
      <button
        className="chat-reasoning-toggle"
        onClick={() => {
          shouldAutoScrollRef.current = true;
          setExpanded((v) => !v);
        }}
      >
        <Lightbulb className="w-3.5 h-3.5" />
        <span>{t("chat.reasoning")}</span>
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5" />
        )}
      </button>
      {expanded && (
        <div
          ref={contentRef}
          className="chat-reasoning-content"
          onScroll={(e) => {
            const element = e.currentTarget;
            shouldAutoScrollRef.current =
              element.scrollHeight - element.scrollTop - element.clientHeight <=
              2;
          }}
        >
          {thinking}
        </div>
      )}
    </div>
  );
}

interface ToolCallBadgeProps {
  toolName: string;
}

function ToolCallBadge({ toolName }: ToolCallBadgeProps) {
  const { t } = useTranslation();
  const displayName = TOOL_DISPLAY_NAMES[toolName] || toolName;
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-brand-50 dark:bg-brand-900/20 text-brand-700 dark:text-brand-300 rounded-full text-xs font-medium">
      <Wrench className="w-3 h-3" />
      {t("chat.tool_call").replace("{tool}", displayName)}
    </span>
  );
}

interface ChatMessage {
  id?: number;
  role: string;
  content?: string;
  tool_call_id?: string;
  thinking?: string;
  conversation_id?: string;
  created_at?: string;
  tool_calls?: string;
}

interface ChatMetrics {
  elapsedMs: number;
  completionTokens: number;
  tokensPerSecond: number | null;
}

function formatChatMetrics(
  metrics: ChatMetrics,
  t: (key: string) => string,
): string {
  const seconds = (metrics.elapsedMs / 1000).toFixed(1);
  const parts = [
    t("chat.metrics_time").replace("{seconds}", seconds),
    t("chat.metrics_tokens").replace(
      "{count}",
      String(metrics.completionTokens),
    ),
  ];
  if (metrics.tokensPerSecond !== null) {
    parts.push(
      t("chat.metrics_tokens_per_second").replace(
        "{rate}",
        metrics.tokensPerSecond.toFixed(1),
      ),
    );
  }
  return parts.join(" · ");
}

interface MessageBubbleProps {
  message: ChatMessage;
  toolCalls?: string[];
  metrics?: ChatMetrics;
}

function MessageBubble({ message, toolCalls, metrics }: MessageBubbleProps) {
  const { t } = useTranslation();
  const { openMenu, menu } = useContextMenu();
  const isPrivacyMode = usePrivacyStore((state) => state.isPrivacyMode);
  const isUser = message.role === "user";
  const isTool = message.role === "tool";
  const [expanded, setExpanded] = useState(false);

  if (isTool) {
    return (
      <div
        className="chat-tool-result"
        tabIndex={0}
        onContextMenu={(event) => {
          openMenu(event, [
            {
              label: t("context_menu.copy_message"),
              icon: Copy,
              disabled: isPrivacyMode || !message.content,
              action: () => {
                void copyText(message.content ?? "");
              },
            },
          ]);
        }}
      >
        {menu}
        <button
          className="chat-tool-toggle"
          onClick={() => {
            setExpanded(!expanded);
          }}
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
          <Wrench className="w-3.5 h-3.5" />
          <span>
            {t("chat.tool_call").replace(
              "{tool}",
              (message.tool_call_id
                ? TOOL_DISPLAY_NAMES[message.tool_call_id]
                : undefined) ||
                message.tool_call_id ||
                "data",
            )}
          </span>
        </button>
        {expanded && (
          <pre className="chat-tool-data">
            {(() => {
              try {
                return JSON.stringify(
                  JSON.parse(message.content || ""),
                  null,
                  2,
                );
              } catch {
                return message.content;
              }
            })()}
          </pre>
        )}
      </div>
    );
  }

  return (
    <>
      <div
        className={`chat-message ${isUser ? "chat-message-user" : "chat-message-assistant"}`}
        tabIndex={0}
        onContextMenu={(event) => {
          openMenu(event, [
            {
              label: t("context_menu.copy_message"),
              icon: Copy,
              disabled: isPrivacyMode || !message.content,
              action: () => {
                void copyText(message.content ?? "");
              },
            },
          ]);
        }}
      >
        {menu}
        <div
          className={`chat-avatar ${isUser ? "chat-avatar-user" : "chat-avatar-assistant"}`}
        >
          {isUser ? <User className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
        </div>
        <div
          className={`chat-bubble ${isUser ? "chat-bubble-user" : "chat-bubble-assistant"}`}
        >
          {toolCalls && toolCalls.length > 0 && (
            <div className="flex flex-wrap gap-1 mb-2">
              {toolCalls.map((tc, i) => (
                <ToolCallBadge key={i} toolName={tc} />
              ))}
            </div>
          )}
          {!isUser && message.thinking && (
            <ReasoningBlock thinking={message.thinking} />
          )}
          {message.content ? (
            <div className="chat-content">
              <MarkdownContent content={message.content} />
            </div>
          ) : null}
        </div>
      </div>
      {!isUser && metrics && (
        <div className="chat-metrics">{formatChatMetrics(metrics, t)}</div>
      )}
    </>
  );
}

interface Conversation {
  id: string;
  title?: string;
  created_at?: string;
}

interface OllamaModel {
  name: string;
  size?: number;
}

interface StreamingSegment {
  thinking: string;
  content: string;
  toolCalls?: string[];
}

export default function ChatView() {
  const { t } = useTranslation();
  const { openMenu, menu } = useContextMenu();
  const { showToast } = useToast();
  const [configured, setConfigured] = useState<boolean | null>(null); // null = loading
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvo, setActiveConvo] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [metricsByMessageId, setMetricsByMessageId] = useState<
    Record<number, ChatMetrics>
  >({});
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamingSegments, setStreamingSegments] = useState<
    StreamingSegment[]
  >([]);

  const [streamingStatus, setStreamingStatus] = useState("thinking");
  const [editingTitle, setEditingTitle] = useState<string | null>(null);
  const [editTitleValue, setEditTitleValue] = useState("");
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [currentModel, setCurrentModel] = useState("");
  const [llmUrl, setLlmUrl] = useState("");
  const [thinkEnabled, setThinkEnabled] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.CHAT_THINK) === "true";
    } catch {
      return false;
    }
  });
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Check if configured on mount and load models
  useEffect(() => {
    void rust.get_llm_settings().then((_s) => {
      const s = _s;
      const isConfigured = !!(s.model && s.model.length > 0);
      setConfigured(isConfigured);
      if (s.model) setCurrentModel(s.model);
      if (s.url) setLlmUrl(s.url);
      if (isConfigured) {
        rust
          .list_llm_models()
          .then((list) => {
            setModels(list);
          })
          .catch(() => {});
      }
    });
  }, []);

  // Load conversations
  useEffect(() => {
    if (configured) void loadConversations();
  }, [configured]);

  // Set up event listeners for streaming
  useEffect(() => {
    if (!configured) return;

    const unlisteners: UnlistenFn[] = [];
    // Each segment represents one model round: { thinking: string, content: string }
    let segments: StreamingSegment[] = [{ thinking: "", content: "" }];

    void listen<{ conversation_id: string; token: string }>(
      "llm-token",
      (event) => {
        if (activeConvo && event.payload.conversation_id === activeConvo.id) {
          const last = segments[segments.length - 1];
          if (!last) return;
          segments = [
            ...segments.slice(0, -1),
            {
              thinking: last.thinking,
              content: last.content + event.payload.token,
              ...(last.toolCalls ? { toolCalls: last.toolCalls } : {}),
            },
          ];
          setStreamingSegments([...segments]);
        }
      },
    ).then((u) => unlisteners.push(u));

    void listen<{ conversation_id: string; token: string }>(
      "llm-thinking",
      (event) => {
        if (activeConvo && event.payload.conversation_id === activeConvo.id) {
          const last = segments[segments.length - 1];
          if (!last) return;
          segments = [
            ...segments.slice(0, -1),
            {
              thinking: last.thinking + event.payload.token,
              content: last.content,
              ...(last.toolCalls ? { toolCalls: last.toolCalls } : {}),
            },
          ];
          setStreamingSegments([...segments]);
        }
      },
    ).then((u) => unlisteners.push(u));

    void listen<{ conversation_id: string; tool_name: string }>(
      "llm-tool-call",
      (event) => {
        if (activeConvo && event.payload.conversation_id === activeConvo.id) {
          const last = segments[segments.length - 1];
          if (!last) return;
          segments = [
            ...segments.slice(0, -1),
            {
              thinking: last.thinking,
              content: last.content,
              toolCalls: [...(last.toolCalls || []), event.payload.tool_name],
            },
          ];
          setStreamingSegments([...segments]);
        }
      },
    ).then((u) => unlisteners.push(u));

    void listen<{ conversation_id: string; status: string }>(
      "llm-status",
      (event) => {
        if (activeConvo && event.payload.conversation_id === activeConvo.id) {
          const status = event.payload.status;
          // A new reasoning round starts → push a fresh segment
          if (status === "thinking_tools") {
            segments = [
              ...segments,
              { thinking: "", content: "", toolCalls: [] },
            ];
            setStreamingSegments([...segments]);
          }
          setStreamingStatus(status);
        }
      },
    ).then((u) => unlisteners.push(u));

    const resetStreaming = () => {
      segments = [{ thinking: "", content: "", toolCalls: [] }];
      setStreaming(false);
      setStreamingSegments([]);

      setStreamingStatus("thinking");
    };

    void listen<{
      conversation_id: string;
      metrics?: {
        elapsed_ms: number;
        completion_tokens: number;
        tokens_per_second: number | null;
      };
    }>("llm-done", (event) => {
      if (activeConvo && event.payload.conversation_id === activeConvo.id) {
        resetStreaming();
        const rawMetrics = event.payload.metrics;
        void loadMessages(activeConvo.id).then((msgs) => {
          if (!rawMetrics) return;
          const lastAssistant = [...msgs]
            .reverse()
            .find((m) => m.role === "assistant" && m.id !== undefined);
          if (lastAssistant?.id === undefined) return;
          setMetricsByMessageId((prev) => ({
            ...prev,
            [lastAssistant.id as number]: {
              elapsedMs: rawMetrics.elapsed_ms,
              completionTokens: rawMetrics.completion_tokens,
              tokensPerSecond: rawMetrics.tokens_per_second,
            },
          }));
        });
        void loadConversations();
      }
    }).then((u) => unlisteners.push(u));

    void listen<{ conversation_id: string; error: string }>(
      "llm-error",
      (event) => {
        if (activeConvo && event.payload.conversation_id === activeConvo.id) {
          resetStreaming();
          // Add error as a local pseudo-message
          setMessages((prev) => [
            ...prev,
            {
              id: Date.now(),
              role: "assistant",
              content: `⚠️ ${event.payload.error}`,
              conversation_id: activeConvo.id,
              created_at: new Date().toISOString(),
            },
          ]);
        }
      },
    ).then((u) => unlisteners.push(u));

    return () => {
      unlisteners.forEach((u) => {
        u();
      });
    };
  }, [configured, activeConvo]);

  useEffect(() => {
    shouldAutoScrollRef.current = true;
  }, [activeConvo]);

  // Keep the view pinned only while the user is already at the bottom.
  useLayoutEffect(() => {
    if (shouldAutoScrollRef.current && messagesContainerRef.current) {
      messagesContainerRef.current.scrollTop =
        messagesContainerRef.current.scrollHeight;
    }
  }, [messages, streamingSegments]);

  async function loadConversations() {
    try {
      const list = (await rust.get_conversations()) as Conversation[];
      setConversations(list);
    } catch {
      // ignore
    }
  }

  async function loadMessages(conversationId: string): Promise<ChatMessage[]> {
    try {
      const msgs = (await rust.get_conversation_messages({
        conversationId: conversationId,
      })) as ChatMessage[];
      setMessages(msgs);
      return msgs;
    } catch {
      return [];
    }
  }

  async function handleSelectConversation(convo: Conversation) {
    setActiveConvo(convo);
    setMetricsByMessageId({});
    await loadMessages(convo.id);
  }

  async function handleNewConversation() {
    try {
      const convo = await rust.create_conversation({
        title: t("chat.new_conversation"),
      });
      await loadConversations();
      setActiveConvo(convo);
      setMessages([]);
      setMetricsByMessageId({});
      inputRef.current?.focus();
    } catch {
      // ignore
    }
  }

  async function handleDeleteConversation(convo: Conversation) {
    try {
      await rust.delete_conversation({ conversationId: convo.id });
      if (activeConvo?.id === convo.id) {
        setActiveConvo(null);
        setMessages([]);
      }
      await loadConversations();
    } catch (error) {
      handleAsyncError({
        context: "Failed to delete conversation",
        error,
        userMessage: t("error.operation_failed"),
        toast: (message) => {
          showToast(message, { type: "error" });
        },
      });
    }
  }

  function handleStartRename(convo: Conversation, e: React.MouseEvent) {
    e.stopPropagation();
    setEditingTitle(convo.id);
    setEditTitleValue(convo.title || "");
  }

  async function handleFinishRename(convoId: string) {
    if (editTitleValue.trim()) {
      try {
        await rust.rename_conversation({
          conversationId: convoId,
          title: editTitleValue.trim(),
        });
        await loadConversations();
        if (activeConvo?.id === convoId) {
          setActiveConvo((prev) =>
            prev
              ? {
                  ...prev,
                  title: editTitleValue.trim(),
                }
              : prev,
          );
        }
      } catch (error) {
        handleAsyncError({
          context: "Failed to rename conversation",
          error,
          userMessage: t("error.operation_failed"),
          toast: (message) => {
            showToast(message, { type: "error" });
          },
        });
      }
    }
    setEditingTitle(null);
  }

  const handleSend = useCallback(async () => {
    if (!input.trim() || streaming) return;

    const text = input.trim();
    setInput("");
    shouldAutoScrollRef.current = true;

    // Create conversation if none active
    let convo = activeConvo;
    if (!convo) {
      try {
        const title = text.length > 40 ? text.substring(0, 40) + "…" : text;
        convo = await rust.create_conversation({ title });
        setActiveConvo(convo);
        await loadConversations();
      } catch {
        return;
      }
    }

    // Optimistically add user message
    setMessages((prev) => [
      ...prev,
      {
        id: Date.now(),
        role: "user",
        content: text,
        conversation_id: convo.id,
        created_at: new Date().toISOString(),
      },
    ]);

    setStreaming(true);
    setStreamingSegments([{ thinking: "", content: "", toolCalls: [] }]);

    try {
      await rust.llm_chat({
        conversationId: convo.id,
        userMessage: text,
        think: thinkEnabled,
      });
    } catch (e) {
      setStreaming(false);
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now(),
          role: "assistant",
          content: `⚠️ ${String(e)}`,
          conversation_id: convo.id,
          created_at: new Date().toISOString(),
        },
      ]);
    }
  }, [input, streaming, activeConvo, thinkEnabled]);

  const handleStop = useCallback(async () => {
    if (!activeConvo) return;
    setStreaming(false);
    setStreamingSegments([]);
    setStreamingStatus("thinking");
    try {
      await rust.cancel_llm_chat({ conversationId: activeConvo.id });
    } catch {
      // ignore
    }
    void loadMessages(activeConvo.id);
  }, [activeConvo]);

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  }

  async function handleModelChange(model: string | number) {
    setCurrentModel(String(model));
    try {
      await rust.set_llm_settings({ url: llmUrl, model: String(model) });
    } catch {
      // ignore
    }
  }

  function handleToggleThink() {
    setThinkEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEYS.CHAT_THINK, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  if (configured === null) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="w-6 h-6 animate-spin text-brand-500" />
      </div>
    );
  }

  if (!configured) {
    return (
      <ChatSetup
        onComplete={() => {
          setConfigured(true);
        }}
      />
    );
  }

  // Collect tool calls per assistant message for display
  const toolCallsMap: Record<number, string[]> = {};
  messages.forEach((msg) => {
    if (msg.role === "assistant" && msg.tool_calls) {
      try {
        const tcs = JSON.parse(msg.tool_calls) as Array<{
          function?: { name: string };
          name?: string;
        }>;
        if (msg.id !== undefined) {
          toolCallsMap[msg.id] = tcs.map(
            (tc) => tc.function?.name || tc.name || "",
          );
        }
      } catch {
        // ignore
      }
    }
  });

  return (
    <div className="chat-container">
      {menu}
      {/* Conversation sidebar */}
      <div className="chat-sidebar">
        <button
          className="chat-new-btn"
          onClick={() => {
            void handleNewConversation();
          }}
        >
          <Plus className="w-4 h-4" />
          <span>{t("chat.new_conversation")}</span>
        </button>

        <div className="chat-convo-list">
          {conversations.length === 0 ? (
            <p className="text-xs text-slate-400 dark:text-slate-500 text-center py-4">
              {t("chat.no_conversations")}
            </p>
          ) : (
            conversations.map((convo) => (
              <div
                key={convo.id}
                tabIndex={0}
                onContextMenu={(event) => {
                  if (editingTitle === convo.id) return;
                  openMenu(event, [
                    {
                      label: t("chat.rename_conversation"),
                      icon: Pencil,
                      action: () => {
                        setEditingTitle(convo.id);
                        setEditTitleValue(convo.title || "");
                      },
                    },
                    {
                      label: t("chat.delete_conversation"),
                      icon: Trash2,
                      destructive: true,
                      action: () => {
                        void handleDeleteConversation(convo);
                      },
                    },
                  ]);
                }}
                className={`chat-convo-item group ${
                  activeConvo?.id === convo.id ? "chat-convo-active" : ""
                }`}
                onClick={() => {
                  void handleSelectConversation(convo);
                }}
              >
                {editingTitle === convo.id ? (
                  <input
                    autoFocus
                    value={editTitleValue}
                    onChange={(e) => {
                      setEditTitleValue(e.target.value);
                    }}
                    onBlur={() => {
                      void handleFinishRename(convo.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleFinishRename(convo.id);
                      if (e.key === "Escape") setEditingTitle(null);
                    }}
                    className="chat-convo-rename-input"
                    onClick={(e) => {
                      e.stopPropagation();
                    }}
                  />
                ) : (
                  <>
                    <MessageSquare className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                    <span className="chat-convo-title">{convo.title}</span>
                    <div className="chat-convo-actions">
                      <button
                        onClick={(e) => {
                          handleStartRename(convo, e);
                        }}
                        title={t("chat.rename_conversation")}
                        aria-label={t("chat.rename_conversation")}
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteConversation(convo);
                        }}
                        title={t("chat.delete_conversation")}
                        aria-label={t("chat.delete_conversation")}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Main chat area */}
      <div className="chat-main">
        {!activeConvo && messages.length === 0 ? (
          <div className="chat-welcome">
            <div className="bg-brand-100 dark:bg-brand-900/30 p-5 rounded-2xl mb-4">
              <Bot className="w-12 h-12 text-brand-600 dark:text-brand-400" />
            </div>
            <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 mb-2">
              {t("nav.ai_assistant")}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md text-center">
              {t("chat.welcome")}
            </p>
          </div>
        ) : (
          <div
            ref={messagesContainerRef}
            className="chat-messages"
            onScroll={(e) => {
              const element = e.currentTarget;
              shouldAutoScrollRef.current =
                element.scrollHeight -
                  element.scrollTop -
                  element.clientHeight <=
                2;
            }}
          >
            {messages
              .filter(
                (m) =>
                  m.role === "user" ||
                  m.role === "assistant" ||
                  m.role === "tool",
              )
              .map((msg) => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  {...(msg.id !== undefined && toolCallsMap[msg.id]
                    ? { toolCalls: toolCallsMap[msg.id] }
                    : {})}
                  {...(msg.id !== undefined && metricsByMessageId[msg.id]
                    ? { metrics: metricsByMessageId[msg.id] }
                    : {})}
                />
              ))}

            {/* Streaming assistant message */}
            {streaming && (
              <div className="chat-message chat-message-assistant animate-fade-in">
                <div className="chat-avatar chat-avatar-assistant">
                  <Bot className="w-4 h-4" />
                </div>
                <div className="chat-bubble chat-bubble-assistant">
                  {streamingSegments.map((seg, i) => {
                    const isLast = i === streamingSegments.length - 1;
                    return (
                      <div
                        key={i}
                        className={`chat-segment${i > 0 ? " chat-segment-next" : ""}`}
                      >
                        {seg.thinking && (
                          <ReasoningBlock
                            thinking={seg.thinking}
                            defaultExpanded={isLast}
                          />
                        )}
                        {seg.content ? (
                          <div className="chat-content">
                            <MarkdownContent content={seg.content} />
                          </div>
                        ) : isLast ? (
                          <div className="chat-thinking-indicator">
                            <div className="chat-thinking-dots">
                              <span />
                              <span />
                              <span />
                            </div>
                            <span className="text-sm">
                              {t(`chat.${streamingStatus}`) ||
                                t("chat.thinking")}
                            </span>
                          </div>
                        ) : null}
                        {seg.toolCalls && seg.toolCalls.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-2">
                            {seg.toolCalls.map((tc, j) => (
                              <ToolCallBadge key={j} toolName={tc} />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Input area */}
        <div className="chat-input-area">
          {/* Input bar */}
          <div className="chat-input-bar">
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
              }}
              onKeyDown={handleKeyDown}
              placeholder={t("chat.input_placeholder")}
              className="chat-input"
              rows={1}
              disabled={streaming}
            />
            {streaming ? (
              <button
                onClick={() => {
                  void handleStop();
                }}
                className="chat-stop-btn"
                title={t("chat.stop")}
                aria-label={t("chat.stop")}
              >
                <Square className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                onClick={() => {
                  void handleSend();
                }}
                disabled={!input.trim()}
                className="chat-send-btn"
                aria-label={t("chat.send")}
              >
                <Send className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Toolbar */}
          <div className="chat-toolbar">
            {models.length > 0 && (
              <CustomSelect
                value={currentModel}
                onChange={(model) => {
                  void handleModelChange(model);
                }}
                options={models.map((m) => ({ value: m.name, label: m.name }))}
                placeholder={t("chat.model")}
                fullWidth={true}
                openUpward={true}
                className="chat-model-select"
              />
            )}
            <button
              onClick={handleToggleThink}
              disabled={streaming}
              className={`chat-think-toggle ${thinkEnabled ? "chat-think-active" : ""}`}
              title={t("chat.think_tooltip")}
            >
              <Brain className="w-3.5 h-3.5" />
              <span>{t("chat.think")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
