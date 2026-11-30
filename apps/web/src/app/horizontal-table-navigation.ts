import type {
  KeyboardEvent,
  MouseEvent,
} from "react";

const INTERACTIVE_SELECTOR = [
  "input",
  "textarea",
  "select",
  "button",
  "a",
  "[contenteditable]:not([contenteditable='false'])",
  "[role='textbox']",
  "[role='combobox']",
  "[role='slider']",
  "[role='spinbutton']",
  "[role='button']",
  "[role='link']",
  "[role='menuitem']",
  "[role='listbox']",
].join(",");

function isInteractiveTarget(
  target: EventTarget | null,
): boolean {
  return (
    target instanceof Element &&
    (
      target.closest(INTERACTIVE_SELECTOR) !== null ||
      (
        target instanceof HTMLElement &&
        target.isContentEditable
      )
    )
  );
}

export function handleHorizontalTableKeyDown(
  event: KeyboardEvent<HTMLDivElement>,
): void {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.nativeEvent.isComposing
  ) {
    return;
  }

  if (
    event.key !== "ArrowLeft" &&
    event.key !== "ArrowRight"
  ) {
    return;
  }

  if (isInteractiveTarget(event.target)) {
    return;
  }

  const container = event.currentTarget;

  if (
    container.scrollWidth <=
    container.clientWidth + 1
  ) {
    return;
  }

  const direction =
    event.key === "ArrowLeft" ? -1 : 1;

  const distance = event.repeat ? 64 : 120;

  event.preventDefault();
  event.stopPropagation();

  container.scrollLeft += direction * distance;
}

export function focusHorizontalTable(
  event: MouseEvent<HTMLDivElement>,
): void {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    isInteractiveTarget(event.target)
  ) {
    return;
  }

  const container = event.currentTarget;

  if (
    container.scrollWidth >
    container.clientWidth + 1
  ) {
    container.focus({ preventScroll: true });
  }
}