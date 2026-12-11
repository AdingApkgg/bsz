import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Text } from "@cloudflare/kumo/components/text";
import { cn } from "@cloudflare/kumo/utils";
import type { ComponentPropsWithoutRef, CSSProperties, ReactNode } from "react";

type SectionProps = ComponentPropsWithoutRef<"section"> & {
  /** Stagger offset in ms for the CSS entrance animation (see app.css). */
  delay?: number;
};

export function Section({ className, delay = 0, style, ...props }: SectionProps) {
  return (
    <section
      className={cn("section mb-6 scroll-mt-8", className)}
      style={{ "--section-delay": `${delay}ms`, ...style } as CSSProperties}
      {...props}
    />
  );
}

type DocCardProps = {
  id: string;
  title: string;
  /** One-line intro rendered right under the title. */
  hint?: string;
  delay?: number;
  children: ReactNode;
};

// The page is a stack of these: a titled Kumo card with optional intro text.
// Used for every documentation section so spacing stays uniform.
export function DocCard({ id, title, hint, delay = 0, children }: DocCardProps) {
  return (
    <Section id={id} delay={delay}>
      <LayerCard className="px-5 py-4">
        <Text variant="heading" size="lg" as="h2">
          {title}
        </Text>
        {hint ? (
          <Text variant="secondary" DANGEROUS_className="mt-1">
            {hint}
          </Text>
        ) : null}
        <div className="mt-4 flex flex-col gap-3">{children}</div>
      </LayerCard>
    </Section>
  );
}
