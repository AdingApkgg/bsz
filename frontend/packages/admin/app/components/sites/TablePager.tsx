import { Button } from "@cloudflare/kumo/components/button";
import type { ReactNode } from "react";
import { useT } from "~/lib/i18n";

type Props = {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  /** Summary shown on the left, e.g. "6 sites". */
  children: ReactNode;
};

/**
 * Footer under a table. Pages are computed on the client, so this only reports
 * the page the user asked for.
 */
export function TablePager({ page, totalPages, onPageChange, children }: Props) {
  const t = useT();

  return (
    <div className="flex items-center justify-between gap-3 border-t border-kumo-line px-4 py-2 text-xs text-kumo-subtle">
      <span className="tabular">{children}</span>
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          {t("common.prev")}
        </Button>
        <span className="tabular">
          {page} / {totalPages}
        </span>
        <Button
          variant="ghost"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          {t("common.next")}
        </Button>
      </div>
    </div>
  );
}
