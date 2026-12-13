import { useCallback, useLayoutEffect, type RefObject } from "react";

/**
 * Grows a `<textarea>` with its content, up to a pixel limit.
 *
 * The friend, Open Chat and Square composers all used `rows={1}` with no
 * measurement, so a long draft scrolled inside a one-line box instead of
 * expanding. Sharing one hook keeps the three composers behaving the same way.
 */
export function useAutoGrow(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  maxHeight = 132
) {
  const resize = useCallback(() => {
    const node = ref.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, maxHeight)}px`;
  }, [ref, maxHeight]);

  // Text can arrive from a draft, a quote, or a paste, so measure on every change.
  useLayoutEffect(resize, [resize, value]);

  return resize;
}
