import { useState, type ReactElement, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import type { Message } from "../../types/chat";
import { formatTime } from "../../lib/time";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Orb } from "../ui/Orb";
import { TIACore } from "../core/TIACore";
import { IconButton } from "../ui/IconButton";

interface SourceLink {
  title: string;
  url: string;
  domain: string;
}

function validHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** Extract only the final backend-generated, validated markdown Sources list. */
function splitSources(content: string): { answer: string; sources: SourceLink[] } {
  const sourceBlock = /(?:^|\n{2,})\*\*Sources:\*\*\s*\n((?:- .*\n?)+)\s*$/m.exec(content);
  if (!sourceBlock || sourceBlock.index === undefined) return { answer: content, sources: [] };

  const sources = sourceBlock[1].split("\n").flatMap((line) => {
    const match = /^- \[((?:\\.|[^\]])+)]\(<(https?:\/\/[^>\s]+)>\)$/.exec(line.trim());
    if (!match) return [];
    const parsed = validHttpUrl(match[2]);
    if (!parsed) return [];
    const title = match[1].replaceAll("\\[", "[").replaceAll("\\]", "]").replaceAll("\\\\", "\\");
    return [{ title, url: parsed.href, domain: parsed.hostname }];
  });

  if (sources.length === 0) return { answer: content, sources: [] };
  return { answer: content.slice(0, sourceBlock.index).trimEnd(), sources };
}

function nodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (node && typeof node === "object" && "props" in node) {
    return nodeText((node as ReactElement<{ children?: ReactNode }>).props.children);
  }
  return "";
}

function CopyButton({ value, label, compact = false }: { value: string; label: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setFailed(false);
      window.setTimeout(() => setCopied(false), 1600);
    } catch (error: unknown) {
      console.warn("TIA: could not copy chat content to the clipboard.", error);
      setFailed(true);
      setCopied(false);
      window.setTimeout(() => setFailed(false), 2400);
    }
  }

  return (
    <span className="inline-flex items-center gap-1">
      <IconButton
        onClick={() => void copy()}
        label={copied ? `${label} copied` : failed ? `Could not copy ${label.toLowerCase()}` : label}
        title={copied ? "Copied" : failed ? "Copy failed" : label}
        variant="subtle"
        className={compact ? "h-7 w-7 rounded-md" : "h-8 w-8 rounded-md"}
        icon={copied ? <Check size={compact ? 13 : 14} aria-hidden="true" /> : <Copy size={compact ? 13 : 14} aria-hidden="true" />}
      />
      {!compact && <span aria-live="polite" className="sr-only">{copied ? `${label} copied` : failed ? `Could not copy ${label.toLowerCase()}` : ""}</span>}
    </span>
  );
}

const markdownComponents: Components = {
  a({ href, children }) {
    if (!href) return <span>{children}</span>;
    const safeHref = defaultUrlTransform(href);
    const isExternal = /^https?:/i.test(safeHref) || safeHref.startsWith("//");
    return (
      <a
        href={safeHref}
        target={isExternal ? "_blank" : undefined}
        rel={isExternal ? "noopener noreferrer" : undefined}
        className="text-accent-text underline decoration-accent/40 underline-offset-2 transition-colors hover:text-ink hover:decoration-accent"
      >
        {children}
      </a>
    );
  },
  h1: ({ children }) => <h1 className="mb-3 mt-7 text-xl font-semibold tracking-tight text-ink first:mt-0">{children}</h1>,
  h2: ({ children }) => <h2 className="mb-2 mt-6 text-lg font-semibold tracking-tight text-ink first:mt-0">{children}</h2>,
  h3: ({ children }) => <h3 className="mb-2 mt-5 text-base font-semibold text-ink first:mt-0">{children}</h3>,
  h4: ({ children }) => <h4 className="mb-1 mt-4 text-sm font-semibold text-ink first:mt-0">{children}</h4>,
  h5: ({ children }) => <h5 className="mb-1 mt-3 text-sm font-semibold text-ink first:mt-0">{children}</h5>,
  h6: ({ children }) => <h6 className="mb-1 mt-3 text-sm font-semibold text-muted first:mt-0">{children}</h6>,
  p: ({ children }) => <p className="my-3 leading-7 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-3 list-disc space-y-1.5 pl-6 leading-7 marker:text-accent/70">{children}</ul>,
  ol: ({ children }) => <ol className="my-3 list-decimal space-y-1.5 pl-6 leading-7 marker:font-medium marker:text-accent-text">{children}</ol>,
  li: ({ children }) => <li className="ps-1">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-4 border-l-2 border-accent/55 pl-4 text-muted [&_p]:my-2">{children}</blockquote>
  ),
  code({ className, children }) {
    if (className) return <code className={`${className} font-mono text-[0.92em] text-accent-text`}>{children}</code>;
    return <code className="rounded-md border border-hairline/80 bg-raised/80 px-1.5 py-0.5 font-mono text-[0.88em] text-accent-text">{children}</code>;
  },
  pre({ children }) {
    const codeElement = children as ReactElement<{ className?: string; children?: ReactNode }>;
    const className = codeElement?.props?.className ?? "";
    const language = /language-([\w+-]+)/.exec(className)?.[1];
    const value = nodeText(codeElement?.props?.children);
    return (
      <section className="my-4 max-w-full overflow-hidden rounded-xl border border-hairline bg-deep" aria-label={language ? `${language} code block` : "Code block"}>
        <header className="flex h-9 items-center justify-between border-b border-hairline/80 bg-raised/45 px-3">
          <span className="text-[10px] font-medium tracking-wide text-faint">{language ?? "Code"}</span>
          <CopyButton value={value} label="Copy code" compact />
        </header>
        <pre className="max-w-full overflow-x-auto px-4 py-3 text-xs leading-6 text-ink [tab-size:2]">
          <code className="font-mono">{codeElement?.props?.children}</code>
        </pre>
      </section>
    );
  },
  table({ children, node, ...props }) {
    void node;
    return (
      <div className="my-4 max-w-full overflow-x-auto rounded-lg border border-hairline">
        <table {...props} className="w-full border-collapse text-left text-xs [&_td]:border-t [&_td]:border-hairline [&_td]:px-3 [&_td]:py-2 [&_th]:border-b [&_th]:border-hairline [&_th]:bg-raised/70 [&_th]:px-3 [&_th]:py-2 [&_th]:font-semibold [&_tr:hover]:bg-raised/20">
          {children}
        </table>
      </div>
    );
  },
  hr: () => <hr className="my-6 border-hairline" />,
};

interface MessageBubbleProps {
  message: Message;
}

/** Document-style assistant response and compact user message surface. */
export function MessageBubble({ message }: MessageBubbleProps) {
  const isUser = message.role === "user";
  const isStreamingAssistant = !isUser && message.completed === false;
  const { answer, sources } = isUser ? { answer: message.content, sources: [] } : splitSources(message.content);

  return (
    <article className={`group/message flex w-full gap-3 ${isUser ? "justify-end" : "justify-start"} ${isStreamingAssistant ? "animate-[tia-message-enter_180ms_ease-out]" : ""}`}>
      {!isUser && (isStreamingAssistant
        ? <TIACore state="thinking" size={28} className="mt-1" decorative />
        : <Orb size={28} className="mt-1" />)}
      <div className={`min-w-0 ${isUser ? "max-w-[min(82%,42rem)]" : "w-full max-w-3xl"}`}>
        {isUser ? (
          <div className="rounded-2xl rounded-br-md border border-accent/20 bg-raised/75 px-4 py-3 shadow-surface/30">
            <p className="whitespace-pre-wrap break-words text-sm leading-6 text-ink">{answer}</p>
            <p className="mt-2 text-right text-[10px] text-faint">{formatTime(message.createdAt)}</p>
          </div>
        ) : (
          <>
            <div className="min-w-0 break-words text-sm leading-7 text-ink [&_pre_code]:whitespace-pre">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={markdownComponents}
                skipHtml
                urlTransform={(url) => defaultUrlTransform(url) || undefined}
              >
                {answer}
              </ReactMarkdown>
            </div>
            {sources.length > 0 && (
              <section className="mt-5 border-t border-hairline/80 pt-3" aria-label="Sources">
                <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-muted">Sources</h3>
                <ul className="flex flex-wrap gap-2">
                  {sources.map((source) => (
                    <li key={source.url}>
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={source.url}
                        className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-hairline bg-raised/40 px-2.5 py-1.5 text-xs text-muted transition-colors hover:border-accent/35 hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                      >
                        <span className="max-w-56 truncate">{source.title || source.domain}</span>
                        <span className="shrink-0 text-[10px] text-faint">{source.domain}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <footer className="mt-2 flex items-center justify-between gap-3">
              <p className="text-[10px] text-faint">{formatTime(message.createdAt)}</p>
              {!isStreamingAssistant && <CopyButton value={message.content} label="Copy response" />}
            </footer>
          </>
        )}
      </div>
    </article>
  );
}
