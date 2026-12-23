import type { ReactElement, ReactNode, SVGProps } from "react";

/** One simple drawing per card, in the card's own colors (--bg, --fg and --accent from paletteStyle). */
const line: SVGProps<SVGSVGElement> = {
  fill: "none",
  stroke: "var(--fg)",
  strokeWidth: 3.2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
};

/**
 * Story drawings sit top right and give up height when the copy is long. Default xMid centering would
 * slide the shrunk drawing left, away from the corner; xMaxYMin keeps it pinned there.
 */
const STORY = "xMaxYMin meet";

function Svg({ box, children, className, align }: { box: string; children: ReactNode; className?: string; align?: string }) {
  return (
    <svg viewBox={box} preserveAspectRatio={align} aria-hidden="true" className={className ? `art ${className}` : "art"} {...line}>
      {children}
    </svg>
  );
}

const Parcel = ({ closed }: { closed?: boolean }) => (
  <Svg box="30 34 142 100" className="art-wide">
    <path d="M58 62 L100 44 L142 62 L100 80 Z" fill="#FFF3D6" stroke="var(--fg)" />
    <path d="M58 62 V110 L100 128 V80 Z" fill="#FFC833" stroke="var(--fg)" />
    <path d="M142 62 V110 L100 128 V80 Z" fill="#F29A1F" stroke="var(--fg)" />
    <path d="M79 53 L121 71 V90 L128 87 V68 L86 50 Z" fill="var(--fg)" stroke="none" />
    {closed ? <path d="M67 90 L86 98 M67 99 L79 104" /> : <path d="M34 74 H50 M30 88 H50 M36 102 H50" />}
  </Svg>
);

const Calendar = () => (
  <Svg box="0 0 120 120">
    <rect x="10" y="18" width="100" height="94" rx="9" fill="var(--fg)" stroke="none" />
    <path d="M10 44 V27 a9 9 0 0 1 9 -9 H101 a9 9 0 0 1 9 9 V44 Z" fill="var(--accent)" stroke="none" />
    <path d="M36 10 V27 M84 10 V27" stroke="var(--fg)" strokeWidth={7} />
    <path d="M27 60 H93 M27 78 H93 M27 96 H93" stroke="var(--bg)" strokeWidth={9} strokeDasharray="0.1 16.4" />
    <circle cx="76" cy="78" r="13" fill="var(--accent)" stroke="var(--bg)" strokeWidth={4} />
  </Svg>
);

const Moon = () => (
  <Svg box="0 0 120 120">
    <path d="M78 10 A52 52 0 1 0 112 84 A42 42 0 1 1 78 10 Z" fill="var(--accent)" stroke="none" />
    <circle cx="36" cy="62" r="7" fill="var(--bg)" fillOpacity={0.16} stroke="none" />
    <circle cx="52" cy="92" r="5" fill="var(--bg)" fillOpacity={0.16} stroke="none" />
    <path d="M92 32 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3 Z M76 58 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2 Z" fill="var(--fg)" stroke="none" />
  </Svg>
);

const Stopwatch = () => (
  <Svg box="0 0 120 120">
    <path d="M60 8 V22 M47 7 H73 M94 24 L101 31" strokeWidth={8} />
    <circle cx="60" cy="68" r="47" fill="var(--fg)" stroke="none" />
    <path d="M60 68 V30 A38 38 0 1 1 27 87 Z" fill="var(--accent)" stroke="none" />
    <path d="M60 68 V36 M60 68 L38 81" stroke="var(--bg)" strokeWidth={6} />
    <circle cx="60" cy="68" r="6" fill="var(--bg)" stroke="none" />
  </Svg>
);

const Wrench = () => (
  <Svg box="0 0 120 120">
    <path d="M78 16 a22 22 0 0 0 -20 30 L20 84 a10 10 0 0 0 14 14 L72 60 a22 22 0 0 0 30 -20 l-14 6 -10 -10 6 -14 z" fill="var(--accent)" stroke="none" />
  </Svg>
);

const Rocket = () => (
  <Svg box="0 0 120 120" align={STORY}>
    <g transform="rotate(32 60 60)">
      <path d="M48 90 L60 122 L72 90 Z" fill="var(--accent)" stroke="none" />
      <path d="M42 60 L22 90 L46 86 Z M78 60 L98 90 L74 86 Z" fill="var(--accent)" stroke="none" />
      <path d="M60 0 C84 20 90 54 78 90 H42 C30 54 36 20 60 0 Z" fill="var(--fg)" stroke="none" />
      <circle cx="60" cy="44" r="12" fill="var(--bg)" stroke="var(--accent)" strokeWidth={5} />
    </g>
  </Svg>
);

const Beetle = () => (
  <Svg box="0 0 120 120" align={STORY}>
    <g transform="rotate(18 60 62)">
      <path d="M50 22 L38 6 M70 22 L82 6 M34 56 L12 44 M32 74 H8 M36 92 L16 108 M86 56 L108 44 M88 74 H112 M84 92 L104 108" stroke="var(--fg)" strokeWidth={6} />
      <circle cx="60" cy="30" r="16" fill="var(--fg)" stroke="none" />
      <ellipse cx="60" cy="74" rx="32" ry="38" fill="var(--accent)" stroke="none" />
      <path d="M60 38 V112" stroke="var(--bg)" strokeWidth={5} />
      <circle cx="45" cy="64" r="6" fill="var(--bg)" stroke="none" />
      <circle cx="75" cy="64" r="6" fill="var(--bg)" stroke="none" />
      <circle cx="47" cy="88" r="5" fill="var(--bg)" stroke="none" />
      <circle cx="73" cy="88" r="5" fill="var(--bg)" stroke="none" />
    </g>
  </Svg>
);

const Star = () => (
  <Svg box="0 0 120 120" align={STORY}>
    <circle cx="60" cy="60" r="58" fill="var(--accent)" stroke="none" />
    <path d="M60 18 L72 46 L102 48 L79 68 L86 98 L60 82 L34 98 L41 68 L18 48 L48 46 Z" fill="var(--bg)" stroke="none" />
  </Svg>
);

const Fork = () => (
  <Svg box="0 0 120 120" align={STORY}>
    <path d="M56 118 V76 C56 54 40 48 26 34" strokeWidth={13} strokeOpacity={0.3} />
    <path d="M56 118 V76 C56 50 84 54 92 28" stroke="var(--accent)" strokeWidth={13} strokeLinecap="butt" />
    <path d="M70 30 L97 2 L114 38 Z" fill="var(--accent)" stroke="none" />
    <path d="M12 20 L30 38 M30 20 L12 38" strokeWidth={8} />
  </Svg>
);

const WrenchMoon = () => (
  <Svg box="0 0 120 120" align={STORY}>
    <path d="M78 4 A54 54 0 1 0 116 82 A44 44 0 1 1 78 4 Z" fill="var(--accent)" stroke="none" />
    <path d="M94 24 a18 18 0 0 0 -16 24 L52 74 a8 8 0 0 0 11 11 L89 59 a18 18 0 0 0 24 -16 l-11 5 -8 -8 5 -11 z" fill="var(--fg)" stroke="var(--bg)" strokeWidth={4} />
  </Svg>
);

const ART: Record<string, () => ReactElement> = {
  intro: () => <Parcel />,
  outro: () => <Parcel closed />,
  "busiest-day": Calendar,
  "latest-night": Moon,
  "longest-session": Stopwatch,
  tools: Wrench,
  "story-biggest_launch": Rocket,
  "story-hardest_bug": Beetle,
  "story-proudest_moment": Star,
  "story-change_of_plan": Fork,
  "story-late_night_fix": WrenchMoon,
};

export const ART_IDS = Object.keys(ART) as readonly string[];

export function CardArt({ id }: { id: string }) {
  const Draw = ART[id];
  return Draw ? <Draw /> : null;
}
