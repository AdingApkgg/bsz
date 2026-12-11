import { Pagination } from "@cloudflare/kumo/components/pagination";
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
    <Pagination
      page={page}
      setPage={onPageChange}
      perPage={1}
      totalCount={Math.max(1, totalPages)}
      className="border-t border-kumo-line px-4 py-2 text-xs text-kumo-subtle"
      labels={{
        navigation: t("pager.nav"),
        firstPage: t("pager.first"),
        previousPage: t("common.prev"),
        nextPage: t("common.next"),
        lastPage: t("pager.last"),
        pageNumber: t("pager.page"),
      }}
    >
      <Pagination.Info className="tabular">{() => children}</Pagination.Info>
      <Pagination.Controls />
    </Pagination>
  );
}
