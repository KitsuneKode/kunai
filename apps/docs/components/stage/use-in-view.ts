"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

/** True while the element is on screen; with `once`, stays true after the first time. */
export function useInView<T extends Element>(
  options: { readonly once?: boolean; readonly margin?: string; readonly threshold?: number } = {},
): readonly [RefObject<T | null>, boolean] {
  const { once = false, margin = "0px", threshold = 0 } = options;
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        const visible = entry?.isIntersecting ?? false;
        setInView(visible);
        if (visible && once) observer.disconnect();
      },
      { rootMargin: margin, threshold },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [once, margin, threshold]);

  return [ref, inView];
}
