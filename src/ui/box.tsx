import { useLayoutEffect, useMemo, useRef } from "react";
import { fitShape, tooWide } from "./shape.ts";
import { COLUMN, LINE, type Placed } from "./drawing.ts";

/** A box of text on the page, with or without a drawn outline that the text stays inside. */
export function Box(p: {
  item: Placed;
  top: number;
  editable: boolean;
  selected: boolean;
  focus: boolean;
  onText: (text: string) => void;
  onGrow: (to: { x?: number; w?: number; h: number }) => void;
  /** Holds what is being looked for; `now` is the one shown. */
  found: "" | "some" | "now";
  onEmpty: () => void;
  onUndo: (redo: boolean) => void;
}) {
  const text = useRef<HTMLDivElement>(null);
  const { x, w, h, pts } = p.item;
  const words = p.item.text ?? "";
  const fit = useMemo(() => (pts ? fitShape(pts, w, h, LINE) : null), [pts, w, h]);

  useLayoutEffect(() => {
    const el = text.current!;
    // The element holds what is being typed; it is only written to when the words changed some other way (undo).
    if (el.innerText.replace(/\n$/, "") !== words.replace(/\n$/, "")) el.textContent = words;
  }, [words]);

  useLayoutEffect(() => {
    if (!p.focus) return;
    text.current!.focus();
  }, [p.focus]);

  const wide = useMemo(() => fit !== null && tooWide(words, fit.spans), [fit, words]);

  // Too many words for the outline: it grows, keeping its shape, until they fit. At the width of the page it only gets taller.
  useLayoutEffect(() => {
    const el = text.current!;
    if (!fit) {
      if (Math.abs(el.offsetHeight - h) > 1) p.onGrow({ h: el.offsetHeight });
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    const bottom = words.trim() ? range.getBoundingClientRect().bottom - el.parentElement!.getBoundingClientRect().top : 0;
    if (h >= 4000 || !(bottom > fit.bottom + 2 || (wide && w < COLUMN))) return;
    const by = 1 + Math.min(0.15, LINE / h);
    const to = Math.max(w, Math.min(COLUMN, w * by));
    p.onGrow({ x: Math.max(Math.min(x, 0), x - (to - w) / 2), w: to, h: to > w ? h * by : h + LINE });
  });

  return (
    <div className={`box${p.selected ? " selected" : ""}${p.found ? ` found ${p.found}` : ""}`} data-item={p.item.id} style={{ left: p.item.x, top: p.top, width: w, height: pts ? h : undefined }}>
      {pts ? (
        <svg className="outline" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>
          <polygon points={pts.map((q) => q.join(",")).join(" ")} vectorEffect="non-scaling-stroke" />
        </svg>
      ) : null}
      {fit ? (
        <>
          <i style={{ float: "left", width: fit.split, height: fit.height, shapeOutside: fit.left }} />
          <i style={{ float: "right", width: fit.rightWidth, height: fit.height, shapeOutside: fit.right }} />
        </>
      ) : null}
      <div
        ref={text}
        className="box-text"
        // Whole words, unless one is wider than the outline ever gets.
        style={fit ? { overflowWrap: wide ? "anywhere" : "normal" } : undefined}
        contentEditable={p.editable ? "plaintext-only" : false}
        suppressContentEditableWarning
        spellCheck
        onInput={(e) => p.onText(e.currentTarget.innerText.replace(/\n$/, ""))}
        onKeyDown={(e) => {
          if (e.metaKey && e.key.toLowerCase() === "z") {
            e.preventDefault();
            p.onUndo(e.shiftKey);
          } else if (e.key === "Tab") {
            e.preventDefault();
            document.execCommand("insertText", false, "  ");
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        onBlur={(e) => {
          if (!pts && !e.currentTarget.innerText.trim()) p.onEmpty();
        }}
      />
      {p.selected ? <span className="grip" data-grip /> : null}
    </div>
  );
}
