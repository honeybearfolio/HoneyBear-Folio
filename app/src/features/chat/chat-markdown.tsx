import { useState } from "react";
import { open } from "@tauri-apps/plugin-shell";
import { useTranslation } from "react-i18next";
import ReactMarkdown, {
  type Components,
  type ExtraProps,
} from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Element } from "hast";
import { Copy, Check } from "lucide-react";
import { copyText } from "../../components/ui/ContextMenu";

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

export function MarkdownContent({ content }: { content: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
      {content}
    </ReactMarkdown>
  );
}
