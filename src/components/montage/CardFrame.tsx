import type { HTMLAttributes, Ref } from "react";
import type { CardSpec } from "./cards";
import { paletteStyle } from "./palette";

type Props = {
  card: CardSpec;
  /** 1-based position among the cards being shown. */
  number: number;
  total: number;
  label: string | null;
  /** "export" drops the intro's "Tap to start", which means nothing in a video. */
  mode?: "live" | "export";
  ref?: Ref<HTMLDivElement>;
} & HTMLAttributes<HTMLDivElement>;

/** One card and its footer: the montage shows these, and the export stage captures them. */
export function CardFrame({ card, number, total, label, mode = "live", ref, style, ...rest }: Props) {
  const brand = label ? `Cahoots · ${label}` : "Cahoots";
  return (
    <div ref={ref} className="card" data-palette={card.palette} style={{ ...paletteStyle(card.palette), ...style }} {...rest}>
      <div className="card-body">{card.body}</div>
      <footer className="card-foot">
        <span>{mode === "live" && number === 1 ? "Tap to start" : brand}</span>
        <span>
          {String(number).padStart(2, "0")}/{String(total).padStart(2, "0")}
        </span>
      </footer>
    </div>
  );
}
