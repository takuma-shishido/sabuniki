export function Mark() {
  return (
    <svg className="mark" aria-hidden="true" viewBox="0 0 32 32">
      <g transform="rotate(-9 16 16)">
        <rect width="30" height="22" x="1" y="5" rx="4" fill="currentColor" />
        <path
          d="M3 8l13 10L29 8M3 25l9-10m8 0 9 10"
          fill="none"
          stroke="#fffaf6"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <circle cx="16" cy="17" r="3.8" fill="#ffcd93" stroke="currentColor" strokeWidth="1.5" />
      </g>
    </svg>
  );
}

export function Stamp() {
  return (
    <svg className="stamp" aria-hidden="true" viewBox="0 0 126 90">
      <g
        transform="rotate(8 86 43)"
        fill="none"
        strokeLinejoin="round"
        strokeLinecap="round"
        strokeWidth="1.35"
        stroke="currentColor"
      >
        <rect
          x="56"
          y="8"
          width="59"
          height="70"
          strokeWidth="3"
          strokeDasharray="1 4"
          fill="var(--envelope-side,#f9decd)"
        />
        <rect x="61" y="13" width="49" height="60" fill="var(--envelope-flap,#fff8ee)" />
        <g className="sun">
          <circle cx="85.5" cy="35" r="9" fill="#f7c48e" />
          <path d="M85.5 18v4m0 26v3M69 35h4m25 0h4M74 23.5l3 3m17 17 3 3m0-23-3 3m-17 17-3 3" />
        </g>
        <g className="moon">
          <circle cx="85" cy="38" r="18" stroke="none" fill="var(--envelope-side)" />
          <path d="M90 23a14 14 0 1 0 9 22 15 15 0 0 1-9-22Z" fill="currentColor" stroke="none" />
          <path d="M98 29v8m-4-4h8M73 23v4m-2-2h4" />
          <circle cx="72" cy="45" r="1" fill="currentColor" />
          <circle cx="101" cy="22" r=".75" fill="currentColor" />
        </g>
        <path d="M65 60q12-12 24-4t18-1M68 65q15-8 25-3t13 0" />
      </g>
      <g stroke="var(--orbit,#865746)" strokeWidth="1.45" opacity=".88" fill="none">
        <circle cx="39" cy="52" r="26" />
        <circle cx="39" cy="52" r="22" />
        <path d="M3 45q8-4 18 0t20 0 20 0 16 0M3 53q8-4 18 0t20 0 20 0 16 0M3 61q8-4 18 0t20 0 20 0 16 0" />
      </g>
    </svg>
  );
}

export function Envelope() {
  return (
    <svg className="sealed-art" aria-hidden="true" viewBox="0 0 340 210" fill="none">
      <g transform="rotate(-6 169 105)" strokeLinejoin="round" strokeLinecap="round">
        <rect
          x="49"
          y="33"
          width="243"
          height="149"
          rx="4"
          fill="var(--envelope-side,#eee3d7)"
          stroke="var(--envelope-line,#b89983)"
          strokeWidth="1.3"
        />
        <path
          d="m50 179 107-81q13-11 26 0l108 81q0 3-4 3H54q-4 0-4-3Z"
          fill="var(--envelope-bottom,#f8eee3)"
          stroke="var(--envelope-fold,#c6ab94)"
          strokeWidth="1.3"
        />
        <path
          d="M50 37q0-4 5-4h231q5 0 5 4l-107 83q-13 9-26 0Z"
          fill="var(--envelope-flap,#fffaf1)"
          stroke="var(--envelope-line,#b39580)"
          strokeWidth="1.35"
        />
        <path
          d="m59 38 103 78q8 7 17 0l103-78"
          stroke="var(--envelope-fold,#dbc4af)"
          strokeDasharray="3 4"
        />
        <g transform="translate(170 120) rotate(-13)">
          <path
            d="M-22-3c-1-4 3-7 4-9 1-6 5-7 10-7 4-1 5-5 12-3 4 2 7 0 11 4 3 2 3 7 6 10 4 4 1 9 1 13 1 4-2 7-5 10-1 5-7 4-11 6-5 3-7 1-11 1-4 0-6-4-10-5-4-2-3-4-5-8-4-5-1-8-2-12Z"
            fill="var(--wax,#be7e62)"
            stroke="var(--wax-edge,#ab7259)"
          />
          <circle r="16" stroke="var(--wax-light,#e3af90)" strokeWidth="1.6" />
          <g stroke="var(--wax-leaf,#f6d1b0)" strokeWidth="1.45">
            <path d="M0 9v-18m0 15Q-8 5-9-2q7 0 9 8Zm0-5Q8 0 8-7q-6 1-8 8Z" />
          </g>
        </g>
      </g>
      <g stroke="var(--orbit,#be9c83)" strokeLinecap="round" strokeWidth="1.8">
        <path d="M299 42l12-8m-8 17 19-1M290 30l4-13M23 145l11-5m-17-5 16-2" />
      </g>
    </svg>
  );
}
