/**
 * Keeps the scroll position of every scrolled ancestor while a panel rebuilds its content.
 * Panels clear and re-create their DOM on each change; without this the browser clamps the
 * side panel's scrollTop to 0 the moment the content is cleared, and the user is thrown back
 * to the top after every dropdown choice.
 */
export function keepScroll<T>(el: HTMLElement | null | undefined, rebuild: () => T): T {
  const saved: [HTMLElement, number][] = [];
  for (let p: HTMLElement | null = el ?? null; p; p = p.parentElement ?? null) {
    if (typeof p.scrollTop === "number" && p.scrollTop > 0) saved.push([p, p.scrollTop]);
  }
  const out = rebuild();
  for (const [box, top] of saved) box.scrollTop = top;
  return out;
}
