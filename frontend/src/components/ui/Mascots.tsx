import type { SVGProps } from 'react';

export function NimbusBrandMark({
  className = 'h-9 w-9',
  ...props
}: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <rect x="8" y="8" width="50" height="50" rx="14" fill="#1D1628" />
      <rect
        x="4"
        y="4"
        width="50"
        height="50"
        rx="14"
        fill="#6C3CE9"
        stroke="#1D1628"
        strokeWidth="3.5"
      />
      <circle cx="44" cy="14" r="6.5" fill="#F5B700" stroke="#1D1628" strokeWidth="2.5" />
      <path
        d="M17.5 41.5V19.5h6.5l11 14.5V19.5h6v22h-6.2l-11.3-14.8v14.8h-6Z"
        fill="#FAF8F2"
        stroke="#1D1628"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Two funny, determined 2D cartoon students (Team Solaris A vs Team Cobalt B)
 * pulling a knotted rope with sweat drops and expressive eyes.
 */
export function TugOfWarMascot({
  className = 'w-full h-auto',
  ...props
}: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 420 220"
      fill="none"
      role="img"
      aria-label="Cartoon students playing Tug of War — Team Solaris (A) vs Team Cobalt (B)"
      className={className}
      {...props}
    >
      {/* Warm Backdrop Shapes */}
      <rect x="0" y="0" width="420" height="220" rx="20" fill="#FFF0D6" />
      <circle cx="88" cy="108" r="68" fill="#FFE0DC" />
      <circle cx="332" cy="108" r="68" fill="#DCEBFF" />
      {/* Turf Ground Line */}
      <path d="M22 184 H398" stroke="#1D1628" strokeWidth="3.5" strokeLinecap="round" />
      {/* Center Chalk Line */}
      <path d="M210 164 V196" stroke="#1D1628" strokeWidth="3" strokeDasharray="5 5" strokeLinecap="round" />
      <circle cx="210" cy="184" r="5" fill="#F5B700" stroke="#1D1628" strokeWidth="2.5" />

      {/* Braided Rope */}
      <path
        d="M52 132 Q130 140 210 132 Q290 124 368 132"
        stroke="#1D1628"
        strokeWidth="11"
        strokeLinecap="round"
      />
      <path
        d="M52 132 Q130 140 210 132 Q290 124 368 132"
        stroke="#F5B700"
        strokeWidth="6"
        strokeLinecap="round"
      />
      {/* Rope Texture Diagonal Marks */}
      <path
        d="M115 129 L121 136 M145 130 L151 137 M175 130 L181 137 M238 128 L244 135 M268 127 L274 134 M298 127 L304 134"
        stroke="#1D1628"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      {/* Center Knot & Red/Marigold Pennant */}
      <rect x="202" y="121" width="16" height="22" rx="5" fill="#6C3CE9" stroke="#1D1628" strokeWidth="3" />
      <path d="M210 143 L201 163 L210 158 L219 163 Z" fill="#E64946" stroke="#1D1628" strokeWidth="2.5" strokeLinejoin="round" />

      {/* LEFT CHARACTER: TEAM SOLARIS (Headband, leaning back hard) */}
      <g transform="translate(38, 36)">
        {/* Sweat Drops */}
        <path d="M18 22 C13 28 15 35 19 35 C23 35 25 28 18 22 Z" fill="#5BC0FF" stroke="#1D1628" strokeWidth="2" />
        <path d="M6 40 C1 45 3 51 7 51 C11 51 13 45 6 40 Z" fill="#5BC0FF" stroke="#1D1628" strokeWidth="2" />
        {/* Legs braced forward */}
        <path d="M52 114 L34 146 H48" stroke="#1D1628" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M52 114 L34 146 H48" stroke="#2D243C" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M66 114 L84 146 H98" stroke="#1D1628" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M66 114 L84 146 H98" stroke="#2D243C" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        {/* Sneakers */}
        <rect x="30" y="139" width="22" height="10" rx="5" fill="#E64946" stroke="#1D1628" strokeWidth="2.8" />
        <rect x="79" y="139" width="24" height="10" rx="5" fill="#E64946" stroke="#1D1628" strokeWidth="2.8" />
        {/* Hoodie Torso tilted left */}
        <path
          d="M36 68 C34 58 46 54 60 56 C74 58 78 68 74 114 L42 114 Z"
          fill="#E64946"
          stroke="#1D1628"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
        {/* Team Badge A */}
        <circle cx="57" cy="86" r="10" fill="#FAF8F2" stroke="#1D1628" strokeWidth="2.5" />
        <text x="57" y="90" textAnchor="middle" fontSize="11" fontWeight="900" fill="#1D1628" fontFamily="Outfit, sans-serif">
          A
        </text>
        {/* Head */}
        <circle cx="52" cy="36" r="22" fill="#F9C79F" stroke="#1D1628" strokeWidth="3.5" />
        {/* Spiky Hair */}
        <path
          d="M30 28 C28 14 42 8 54 12 C62 8 74 14 73 28"
          fill="#1D1628"
          stroke="#1D1628"
          strokeWidth="3"
          strokeLinejoin="round"
        />
        {/* Red Headband + Flying Tails */}
        <rect x="30" y="24" width="44" height="9" rx="4" fill="#E64946" stroke="#1D1628" strokeWidth="2.8" />
        <path d="M30 26 L16 20 L20 29 L13 33 L29 31 Z" fill="#E64946" stroke="#1D1628" strokeWidth="2.5" strokeLinejoin="round" />
        {/* Determined Squint Eyes & Gritted Mouth */}
        <path d="M44 37 L52 40 L44 43" stroke="#1D1628" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M64 37 L57 40 L64 43" stroke="#1D1628" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="46" y="47" width="16" height="6" rx="3" fill="#FFFFFF" stroke="#1D1628" strokeWidth="2.2" />
        {/* Arms gripping rope */}
        <path d="M62 72 L96 96" stroke="#E64946" strokeWidth="11" strokeLinecap="round" />
        <path d="M62 72 L96 96" stroke="#1D1628" strokeWidth="3.5" strokeLinecap="round" />
        <circle cx="96" cy="96" r="7" fill="#F9C79F" stroke="#1D1628" strokeWidth="3" />
        <circle cx="80" cy="96" r="7" fill="#F9C79F" stroke="#1D1628" strokeWidth="3" />
      </g>

      {/* RIGHT CHARACTER: TEAM COBALT (Backwards Cap, leaning right) */}
      <g transform="translate(268, 36)">
        {/* Sweat Drops */}
        <path d="M98 20 C103 26 101 33 97 33 C93 33 91 26 98 20 Z" fill="#5BC0FF" stroke="#1D1628" strokeWidth="2" />
        <path d="M110 38 C115 43 113 49 109 49 C105 49 103 43 110 38 Z" fill="#5BC0FF" stroke="#1D1628" strokeWidth="2" />
        {/* Legs braced */}
        <path d="M48 114 L30 146 H16" stroke="#1D1628" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M48 114 L30 146 H16" stroke="#2D243C" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M62 114 L80 146 H94" stroke="#1D1628" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M62 114 L80 146 H94" stroke="#2D243C" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        {/* Sneakers */}
        <rect x="11" y="139" width="24" height="10" rx="5" fill="#2575FC" stroke="#1D1628" strokeWidth="2.8" />
        <rect x="72" y="139" width="22" height="10" rx="5" fill="#2575FC" stroke="#1D1628" strokeWidth="2.8" />
        {/* Hoodie Torso */}
        <path
          d="M40 68 C38 58 52 54 66 56 C78 58 80 68 74 114 L40 114 Z"
          fill="#2575FC"
          stroke="#1D1628"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
        {/* Team Badge B */}
        <circle cx="58" cy="86" r="10" fill="#FAF8F2" stroke="#1D1628" strokeWidth="2.5" />
        <text x="58" y="90" textAnchor="middle" fontSize="11" fontWeight="900" fill="#1D1628" fontFamily="Outfit, sans-serif">
          B
        </text>
        {/* Head */}
        <circle cx="62" cy="36" r="22" fill="#E8A97C" stroke="#1D1628" strokeWidth="3.5" />
        {/* Backwards Blue Cap */}
        <path d="M40 28 C40 13 84 13 84 28 Z" fill="#2575FC" stroke="#1D1628" strokeWidth="3.2" />
        <path d="M78 24 L98 22 L97 29 L78 29 Z" fill="#1FA971" stroke="#1D1628" strokeWidth="2.8" strokeLinejoin="round" />
        {/* Expressive Eyes & Effort Smile */}
        <circle cx="51" cy="39" r="3.2" fill="#1D1628" />
        <circle cx="66" cy="39" r="3.2" fill="#1D1628" />
        <path d="M47 33 L55 36 M69 33 L62 36" stroke="#1D1628" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M51 48 Q58 53 66 47" stroke="#1D1628" strokeWidth="2.8" strokeLinecap="round" fill="none" />
        {/* Arms gripping rope */}
        <path d="M50 72 L16 96" stroke="#2575FC" strokeWidth="11" strokeLinecap="round" />
        <path d="M50 72 L16 96" stroke="#1D1628" strokeWidth="3.5" strokeLinecap="round" />
        <circle cx="16" cy="96" r="7" fill="#E8A97C" stroke="#1D1628" strokeWidth="3" />
        <circle cx="32" cy="96" r="7" fill="#E8A97C" stroke="#1D1628" strokeWidth="3" />
      </g>
    </svg>
  );
}

/**
 * Cheerful cartoon student celebrating next to a tilted playful A/B/C/D quiz card
 * with a ticking sunny marigold stopwatch.
 */
export function LiveQuizMascot({
  className = 'w-full h-auto',
  ...props
}: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 420 220"
      fill="none"
      role="img"
      aria-label="Cartoon student celebrating next to an interactive A B C D quiz card and stopwatch"
      className={className}
      {...props}
    >
      {/* Soft Lavender Backdrop */}
      <rect x="0" y="0" width="420" height="220" rx="20" fill="#EDE6FF" />
      <circle cx="315" cy="112" r="74" fill="#E0D3FF" />
      <circle cx="105" cy="126" r="58" fill="#FFF0D6" />

      {/* Confetti Stars */}
      <path d="M44 44 L48 52 L56 54 L49 59 L50 67 L44 63 L37 67 L39 59 L32 54 L40 52 Z" fill="#F5B700" stroke="#1D1628" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="166" cy="36" r="6" fill="#1FA971" stroke="#1D1628" strokeWidth="2.2" />
      <rect x="374" y="42" width="12" height="12" rx="3" transform="rotate(18 374 42)" fill="#E64946" stroke="#1D1628" strokeWidth="2.2" />

      {/* Tilted Playful Quiz Card */}
      <g transform="translate(186, 36) rotate(-3)">
        <rect x="6" y="6" width="186" height="142" rx="18" fill="#1D1628" />
        <rect x="0" y="0" width="186" height="142" rx="18" fill="#FFFFFF" stroke="#1D1628" strokeWidth="3.5" />
        <rect x="14" y="14" width="110" height="12" rx="6" fill="#1D1628" />
        <rect x="14" y="32" width="76" height="8" rx="4" fill="#DFD8C8" />

        {/* Option A */}
        <rect x="14" y="52" width="74" height="32" rx="9" fill="#FAF8F2" stroke="#1D1628" strokeWidth="2.5" />
        <circle cx="30" cy="68" r="9" fill="#EDE6FF" stroke="#1D1628" strokeWidth="2" />
        <text x="30" y="72" textAnchor="middle" fontSize="10" fontWeight="800" fill="#1D1628" fontFamily="JetBrains Mono, monospace">A</text>
        <rect x="44" y="65" width="34" height="6" rx="3" fill="#544C63" />

        {/* Option B (Selected Correct!) */}
        <rect x="98" y="52" width="74" height="32" rx="9" fill="#DDF7EB" stroke="#1D1628" strokeWidth="2.8" />
        <circle cx="114" cy="68" r="9" fill="#1FA971" stroke="#1D1628" strokeWidth="2" />
        <text x="114" y="72" textAnchor="middle" fontSize="10" fontWeight="800" fill="#FFFFFF" fontFamily="JetBrains Mono, monospace">B</text>
        <rect x="128" y="65" width="34" height="6" rx="3" fill="#1D1628" />

        {/* Option C */}
        <rect x="14" y="94" width="74" height="32" rx="9" fill="#FAF8F2" stroke="#1D1628" strokeWidth="2.5" />
        <circle cx="30" cy="110" r="9" fill="#FFF0D6" stroke="#1D1628" strokeWidth="2" />
        <text x="30" y="114" textAnchor="middle" fontSize="10" fontWeight="800" fill="#1D1628" fontFamily="JetBrains Mono, monospace">C</text>
        <rect x="44" y="107" width="34" height="6" rx="3" fill="#544C63" />

        {/* Option D */}
        <rect x="98" y="94" width="74" height="32" rx="9" fill="#FAF8F2" stroke="#1D1628" strokeWidth="2.5" />
        <circle cx="114" cy="110" r="9" fill="#EDE6FF" stroke="#1D1628" strokeWidth="2" />
        <text x="114" y="114" textAnchor="middle" fontSize="10" fontWeight="800" fill="#1D1628" fontFamily="JetBrains Mono, monospace">D</text>
        <rect x="128" y="107" width="34" height="6" rx="3" fill="#544C63" />
      </g>

      {/* Ticking Sunny Stopwatch (Bottom Right) */}
      <g transform="translate(332, 126) rotate(8)">
        <rect x="18" y="-8" width="16" height="9" rx="3" fill="#1D1628" />
        <circle cx="28" cy="24" r="24" fill="#1D1628" />
        <circle cx="25" cy="21" r="24" fill="#F5B700" stroke="#1D1628" strokeWidth="3.2" />
        <circle cx="25" cy="21" r="17" fill="#FAF8F2" stroke="#1D1628" strokeWidth="2.4" />
        <path d="M25 21 V11 M25 21 L32 25" stroke="#1D1628" strokeWidth="3" strokeLinecap="round" />
        <circle cx="25" cy="21" r="2.8" fill="#E64946" />
      </g>

      {/* Cheering Student Mascot (Left) */}
      <g transform="translate(46, 52)">
        {/* Torso Violet Hoodie */}
        <path
          d="M36 74 C34 62 46 58 60 58 C74 58 84 64 82 74 L86 128 H32 Z"
          fill="#6C3CE9"
          stroke="#1D1628"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
        {/* Raised Cheering Arms */}
        <path d="M36 72 L12 42" stroke="#6C3CE9" strokeWidth="12" strokeLinecap="round" />
        <path d="M36 72 L12 42" stroke="#1D1628" strokeWidth="3.5" strokeLinecap="round" />
        <circle cx="11" cy="39" r="7.5" fill="#F9C79F" stroke="#1D1628" strokeWidth="3" />

        <path d="M82 72 L106 44" stroke="#6C3CE9" strokeWidth="12" strokeLinecap="round" />
        <path d="M82 72 L106 44" stroke="#1D1628" strokeWidth="3.5" strokeLinecap="round" />
        <circle cx="107" cy="41" r="7.5" fill="#F9C79F" stroke="#1D1628" strokeWidth="3" />

        {/* Lightning Bolt on Hoodie */}
        <path d="M62 76 L51 94 H60 L56 110 L70 90 H61 Z" fill="#F5B700" stroke="#1D1628" strokeWidth="2.2" strokeLinejoin="round" />

        {/* Head */}
        <circle cx="59" cy="36" r="23" fill="#F9C79F" stroke="#1D1628" strokeWidth="3.5" />
        {/* Hair + Glasses */}
        <path
          d="M36 30 C35 12 52 7 65 11 C76 13 83 22 81 31 C74 22 44 21 36 30 Z"
          fill="#1D1628"
        />
        <rect x="42" y="29" width="14" height="11" rx="4" fill="#FFFFFF" stroke="#1D1628" strokeWidth="2.6" />
        <rect x="61" y="29" width="14" height="11" rx="4" fill="#FFFFFF" stroke="#1D1628" strokeWidth="2.6" />
        <path d="M56 34 H61" stroke="#1D1628" strokeWidth="2.5" />
        <circle cx="49" cy="34.5" r="2.6" fill="#1D1628" />
        <circle cx="68" cy="34.5" r="2.6" fill="#1D1628" />
        {/* Big Cheerful Smile */}
        <path d="M49 46 Q59 56 69 46 Z" fill="#FFFFFF" stroke="#1D1628" strokeWidth="2.6" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

/**
 * Both cartoon mascots standing side-by-side waving / playfully arguing over the rope.
 */
export function WaitingRoomMascot({
  className = 'w-full max-w-[320px] h-auto',
  ...props
}: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 340 150"
      fill="none"
      role="img"
      aria-label="NIMBUS Red and Blue student mascots waiting together with a rope"
      className={className}
      {...props}
    >
      <rect x="4" y="4" width="332" height="142" rx="22" fill="#FAF8F2" stroke="#1D1628" strokeWidth="3" />
      <circle cx="105" cy="78" r="46" fill="#FFE0DC" />
      <circle cx="235" cy="78" r="46" fill="#DCEBFF" />

      {/* Speech Bubble */}
      <rect x="132" y="14" width="76" height="26" rx="13" fill="#F5B700" stroke="#1D1628" strokeWidth="2.5" />
      <text x="170" y="31" textAnchor="middle" fontSize="11" fontWeight="900" fill="#1D1628" fontFamily="Outfit, sans-serif">
        READY?!
      </text>

      {/* Left Mascot (Red Headband Waving) */}
      <g transform="translate(66, 38)">
        <path d="M18 52 C16 44 26 42 36 42 C46 42 54 46 52 52 L54 88 H16 Z" fill="#E64946" stroke="#1D1628" strokeWidth="3" strokeLinejoin="round" />
        <path d="M16 54 L2 36" stroke="#E64946" strokeWidth="9" strokeLinecap="round" />
        <path d="M16 54 L2 36" stroke="#1D1628" strokeWidth="3" strokeLinecap="round" />
        <circle cx="2" cy="34" r="6" fill="#F9C79F" stroke="#1D1628" strokeWidth="2.5" />
        <circle cx="35" cy="24" r="18" fill="#F9C79F" stroke="#1D1628" strokeWidth="3" />
        <path d="M17 19 C17 8 53 8 53 19" fill="#1D1628" />
        <rect x="17" y="16" width="36" height="7" rx="3.5" fill="#E64946" stroke="#1D1628" strokeWidth="2.2" />
        <circle cx="29" cy="26" r="2.4" fill="#1D1628" />
        <circle cx="41" cy="26" r="2.4" fill="#1D1628" />
        <path d="M29 33 Q35 38 41 33" stroke="#1D1628" strokeWidth="2.4" strokeLinecap="round" />
      </g>

      {/* Right Mascot (Blue Cap Holding Rope) */}
      <g transform="translate(198, 38)">
        <path d="M18 52 C16 44 26 42 36 42 C46 42 54 46 52 52 L54 88 H16 Z" fill="#2575FC" stroke="#1D1628" strokeWidth="3" strokeLinejoin="round" />
        <path d="M52 54 L68 38" stroke="#2575FC" strokeWidth="9" strokeLinecap="round" />
        <path d="M52 54 L68 38" stroke="#1D1628" strokeWidth="3" strokeLinecap="round" />
        <circle cx="69" cy="36" r="6" fill="#E8A97C" stroke="#1D1628" strokeWidth="2.5" />
        <circle cx="35" cy="24" r="18" fill="#E8A97C" stroke="#1D1628" strokeWidth="3" />
        <path d="M17 18 C17 6 53 6 53 18 Z" fill="#2575FC" stroke="#1D1628" strokeWidth="2.6" />
        <path d="M48 15 L63 14 L62 19 L48 19 Z" fill="#1FA971" stroke="#1D1628" strokeWidth="2.2" />
        <circle cx="29" cy="26" r="2.4" fill="#1D1628" />
        <circle cx="41" cy="26" r="2.4" fill="#1D1628" />
        <path d="M29 33 Q35 38 41 33" stroke="#1D1628" strokeWidth="2.4" strokeLinecap="round" />
      </g>

      {/* Playful Coiled Rope Between Them */}
      <path
        d="M118 98 Q170 116 218 98"
        stroke="#1D1628"
        strokeWidth="9"
        strokeLinecap="round"
      />
      <path
        d="M118 98 Q170 116 218 98"
        stroke="#F5B700"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <rect x="163" y="99" width="12" height="16" rx="4" fill="#6C3CE9" stroke="#1D1628" strokeWidth="2.5" />
    </svg>
  );
}
