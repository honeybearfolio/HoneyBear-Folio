import { useState, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  Bot,
  User,
  Wrench,
  ChevronDown,
  ChevronRight,
  Lightbulb,
  Copy,
} from "lucide-react";
import { copyText, useContextMenu } from "../../components/ui/ContextMenu";
import { usePrivacyStore } from "../../stores/privacy";
import { MarkdownContent } from "./chat-markdown";
import { ChatChart } from "./chat-chart";
import type { ChatChartSpec } from "./chat-chart-utils";
import { TOOL_DISPLAY_NAMES } from "./chat-tools";

interface ReasoningBlockProps {
  thinking?: string;
  defaultExpanded?: boolean;
}

export function ReasoningBlock({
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

export function ToolCallBadge({ toolName }: ToolCallBadgeProps) {
  const { t } = useTranslation();
  const displayName = TOOL_DISPLAY_NAMES[toolName] || toolName;
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-brand-50 dark:bg-brand-900/20 text-brand-700 dark:text-brand-300 rounded-full text-xs font-medium">
      <Wrench className="w-3 h-3" />
      {t("chat.tool_call").replace("{tool}", displayName)}
    </span>
  );
}

export interface ChatMessage {
  id?: number;
  role: string;
  content?: string;
  tool_call_id?: string;
  thinking?: string;
  conversation_id?: string;
  created_at?: string;
  tool_calls?: string;
}

export interface ChatMetrics {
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
  charts?: ChatChartSpec[];
  metrics?: ChatMetrics;
}

export function MessageBubble({
  message,
  toolCalls,
  charts,
  metrics,
}: MessageBubbleProps) {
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
          {charts?.map((chart, index) => (
            <ChatChart
              key={index}
              chart={chart}
              fallbackTitle={t("chat.generated_chart")}
            />
          ))}
        </div>
      </div>
      {!isUser && metrics && (
        <div className="chat-metrics">{formatChatMetrics(metrics, t)}</div>
      )}
    </>
  );
}
