/**
 * Informational notices show for a few seconds each time their screen is opened, then go away.
 * The clock is kept per notice text, outside the component, so a notice that unmounts and comes back while
 * its screen stays open (a list refreshing, a loading state) keeps its first deadline instead of starting over.
 * Leaving the screen forgets the deadline, so the notice shows again on the next visit.
 */
export const NOTICE_MS = 5000;

const deadlines = new Map<string, number>();

/** Plain text of a notice's children, used as its identity. */
export function noticeText(children: unknown): string {
  if (children == null || typeof children === 'boolean') return '';
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(noticeText).join('');
  if (typeof children === 'object' && 'props' in (children as object)) {
    return noticeText((children as { props?: { children?: unknown } }).props?.children);
  }
  return '';
}

/** Milliseconds this notice still has on screen; starts its clock on first sight. */
export function noticeStart(key: string, now: number, ms = NOTICE_MS): number {
  let deadline = deadlines.get(key);
  if (deadline === undefined) {
    deadline = now + ms;
    deadlines.set(key, deadline);
  }
  return Math.max(0, deadline - now);
}

/** Whether a notice seen earlier on the open screen has already run out. */
export function noticeExpired(key: string, now: number): boolean {
  const deadline = deadlines.get(key);
  return deadline !== undefined && deadline <= now;
}

/** The screen was left: show this notice again on the next visit. */
export function noticeForget(key: string): void {
  deadlines.delete(key);
}
