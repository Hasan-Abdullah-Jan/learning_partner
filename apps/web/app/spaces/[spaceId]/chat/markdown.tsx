"use client";

import "katex/dist/katex.min.css";
import { memo, useEffect, useId, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

/**
 * Companion text (FR-CHAT-03): GitHub-flavoured Markdown, LaTeX maths and Mermaid diagrams.
 * Raw HTML in model output is never rendered.
 */
export const Markdown = memo(function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  return (
    <div className="prose-companion">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: "ignore" }]]}
        components={streaming ? STREAMING_COMPONENTS : COMPONENTS}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});

const COMPONENTS: Components = {
  pre: ({ node, children }) => {
    const first = node?.children[0];
    const classes = first && first.type === "element" ? first.properties.className : undefined;
    const isDiagram = Array.isArray(classes) && classes.includes("language-mermaid");
    return isDiagram ? <div>{children}</div> : <pre>{children}</pre>;
  },
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline">
      {children}
    </a>
  ),
  code: ({ className, children }) => {
    const language = /language-(\w+)/.exec(className ?? "")?.[1];
    const code = String(children ?? "").replace(/\n$/, "");
    if (language === "mermaid") return <Mermaid code={code} />;
    return <code className={className}>{children}</code>;
  },
};

// While a reply streams, a diagram is still incomplete: show its source until the reply ends.
const STREAMING_COMPONENTS: Components = {
  ...COMPONENTS,
  pre: ({ children }) => <pre>{children}</pre>,
  code: ({ className, children }) => <code className={className}>{children}</code>,
};

let mermaidReady: Promise<typeof import("mermaid").default> | null = null;

function Mermaid({ code }: { code: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    mermaidReady ??= import("mermaid").then(({ default: mermaid }) => {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "neutral",
      });
      return mermaid;
    });
    mermaidReady
      .then((mermaid) => mermaid.render(`mermaid-${id}`, code))
      .then(({ svg }) => !cancelled && setSvg(svg))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [code, id]);

  if (svg && !failed) {
    // Mermaid's strict security level sanitises the SVG it produces.
    return (
      <span
        role="img"
        aria-label="Diagram"
        className="my-2 block overflow-x-auto"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    );
  }
  return (
    <>
      {failed && (
        <span className="mb-1 block text-xs text-muted-foreground">
          This diagram couldn&apos;t be drawn; here is its source.
        </span>
      )}
      <pre>
        <code className="language-mermaid">{code}</code>
      </pre>
    </>
  );
}
