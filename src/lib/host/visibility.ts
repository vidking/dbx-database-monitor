/**
 * DBX keeps plugin iframes mounted and merely hides them, so the page has to
 * find out by itself. If the webview reports nothing, the surface counts as
 * visible and polling continues.
 */
export function watchVisibility(element: Element, onChange: (visible: boolean) => void): () => void {
  let intersecting = true;
  const report = () => onChange(intersecting && document.visibilityState !== "hidden");
  const observer =
    typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver((entries) => {
          intersecting = entries.at(-1)?.isIntersecting ?? true;
          report();
        });
  observer?.observe(element);
  document.addEventListener("visibilitychange", report);
  return () => {
    observer?.disconnect();
    document.removeEventListener("visibilitychange", report);
  };
}
