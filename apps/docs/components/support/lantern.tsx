/** The unlit lantern on the support page. Reaching for the button lights it. */
export function Lantern() {
  return (
    <svg className="stage-lantern" viewBox="0 0 320 420" aria-hidden="true">
      <defs>
        <linearGradient id="paper" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffb75c" />
          <stop offset=".55" stopColor="#ffe9b0" />
          <stop offset="1" stopColor="#ff9443" />
        </linearGradient>
        <linearGradient id="side" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e8823a" />
          <stop offset=".55" stopColor="#ffc66e" />
          <stop offset="1" stopColor="#d9622c" />
        </linearGradient>
        <radialGradient id="glow">
          <stop offset="0" stopColor="#ffb45c" stopOpacity=".75" />
          <stop offset=".4" stopColor="#ff8a3c" stopOpacity=".28" />
          <stop offset="1" stopColor="#ff8a3c" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="water" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffb45c" stopOpacity=".8" />
          <stop offset="1" stopColor="#ff7a3c" stopOpacity="0" />
        </linearGradient>
      </defs>
      <circle className="lit" cx="160" cy="180" r="300" fill="url(#glow)" />
      <g className="lit" fill="url(#water)">
        <path d="M62 312h196l-12 12H76zM84 334h150l-14 10H98zM70 354h180l-20 9H92zM106 374h112l-14 8h-84zM122 394h76l-12 6h-52z" />
      </g>
      <path d="M36 286l98 30 150-26-96-24z" fill="#1b1230" />
      <path d="M36 286l98 30v12l-98-30zM134 316l150-26v12l-150 26z" fill="#120b22" />
      <g fill="#393258">
        <path d="M58 108l80 22v176l-80-24z" />
        <path d="M138 130l124-22v172l-124 26z" fill="#4a4270" />
        <path d="M58 108l118-18 86 18-124 22z" fill="#221b3d" />
      </g>
      <g className="lit">
        <path d="M58 108l80 22v176l-80-24z" fill="url(#side)" />
        <path d="M138 130l124-22v172l-124 26z" fill="url(#paper)" />
        <path d="M58 108l118-18 86 18-124 22z" fill="#fff0c4" />
      </g>
      <g fill="none" stroke="#1b1230" strokeWidth="6" strokeLinejoin="round">
        <path d="M58 108l80 22v176l-80-24zM138 130l124-22v172l-124 26zM58 108l118-18 86 18" />
        <path d="M98 119v175M200 119v174M58 194l80 22 124-24" strokeWidth="2.5" />
      </g>
    </svg>
  );
}
