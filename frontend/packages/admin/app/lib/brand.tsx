// Brand marks shared by the shell and the welcome page.

/** Same diamond as the backend's landing page favicon. */
export const FAVICON =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%233b82f6'><path d='M3 12l9-9 9 9-9 9-9-9zm9-6.5L5.5 12 12 18.5 18.5 12 12 5.5z'/></svg>";

export const GITHUB_URL = "https://github.com/AdingApkgg/bsz";

/** Outline version of the logo, colored by `currentColor`. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      className={className}
      aria-hidden
    >
      <path d="M3 12l9-9 9 9-9 9-9-9z" />
      <path d="M12 5.5L5.5 12 12 18.5 18.5 12 12 5.5z" />
    </svg>
  );
}
