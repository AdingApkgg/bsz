import { Breadcrumbs } from "@cloudflare/kumo/components/breadcrumbs";
import { cn } from "@cloudflare/kumo/utils";
import { Fragment, type ReactNode } from "react";

export type Crumb = { label: string; to?: string };

/**
 * Page header modelled on Kumo's Page Header block: a breadcrumb strip, then
 * the page title, an optional description and page-level actions.
 */
export function PageHeader({
  title,
  description,
  crumbs,
  actions,
  className,
}: {
  title: string;
  description?: ReactNode;
  crumbs: Crumb[];
  actions?: ReactNode;
  className?: string;
}) {
  const navLabel = crumbs.map((crumb) => crumb.label).join(" / ");

  return (
    <header className={cn("flex flex-col gap-2", className)}>
      <nav aria-label={navLabel} className="border-b border-kumo-line">
        <Breadcrumbs aria-label={navLabel}>
          {crumbs.map((crumb, index) => {
            const isCurrent = index === crumbs.length - 1 || !crumb.to;
            return (
              <Fragment key={`${crumb.to ?? ""}-${crumb.label}`}>
                {index > 0 && <Breadcrumbs.Separator />}
                {isCurrent ? (
                  <Breadcrumbs.Current>{crumb.label}</Breadcrumbs.Current>
                ) : (
                  <Breadcrumbs.Link href={crumb.to ?? ""}>{crumb.label}</Breadcrumbs.Link>
                )}
              </Fragment>
            );
          })}
        </Breadcrumbs>
      </nav>

      <div className="flex flex-wrap items-start justify-between gap-3 py-1 pl-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold text-kumo-default">{title}</h1>
          {description && <div className="max-w-prose text-base text-kumo-subtle">{description}</div>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
