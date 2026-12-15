import { CodeHighlighted, ShikiProvider } from "@cloudflare/kumo/code";
import type { ComponentProps, ReactNode } from "react";

// Only the languages the docs use are registered, so Shiki keeps its
// grammar payload small. Until Shiki arrives (and in the prerendered HTML)
// CodeHighlighted shows the code as plain text, so nothing shifts.
export function CodeProvider({
  copyLabel,
  copiedLabel,
  children,
}: {
  copyLabel: string;
  copiedLabel: string;
  children: ReactNode;
}) {
  return (
    <ShikiProvider
      engine="javascript"
      languages={["html", "javascript", "json"]}
      labels={{ copy: copyLabel, copied: copiedLabel }}
    >
      {children}
    </ShikiProvider>
  );
}

type CodeProps = Omit<ComponentProps<typeof CodeHighlighted>, "lang"> & {
  lang?: "html" | "javascript" | "json";
};

export function Code({ lang = "javascript", ...props }: CodeProps) {
  return <CodeHighlighted lang={lang} showCopyButton {...props} />;
}
