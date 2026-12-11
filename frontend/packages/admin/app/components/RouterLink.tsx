// Bridges Kumo's links (Sidebar.MenuButton href, Link, …) to client-side
// routing: <LinkProvider component={RouterLink}> at the app root.

import type { LinkComponentProps } from "@cloudflare/kumo/utils";
import { forwardRef } from "react";
import { Link } from "react-router";

export const RouterLink = forwardRef<HTMLAnchorElement, LinkComponentProps>(function RouterLink(
  { href, to, ...rest },
  ref,
) {
  return <Link ref={ref} to={to ?? href ?? ""} {...rest} />;
});
