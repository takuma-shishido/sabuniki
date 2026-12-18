/** ロゴ：ニキの顔（サングラスと笑った口）だけを線で。 */
export function Mark() {
  return <img className="mark" src="/niki-face.png" alt="" width={112} height={112} />;
}

/** ニキの全身。ログイン、読み込み中、日記がないときに出す。 */
export function Niki() {
  return <img className="niki" src="/niki.webp" alt="" width={720} height={490} />;
}

/** お題の右上の切手と消印。切手の絵柄はニキの顔。 */
export function Stamp() {
  return (
    <svg className="stamp" aria-hidden="true" viewBox="0 0 126 90">
      <g
        transform="rotate(8 86 43)"
        fill="none"
        strokeLinejoin="round"
        strokeLinecap="round"
        stroke="currentColor"
      >
        <rect
          x="56"
          y="8"
          width="59"
          height="70"
          strokeWidth="3.4"
          strokeDasharray="1 4.5"
          fill="var(--paper)"
        />
        <rect x="61" y="13" width="49" height="60" strokeWidth="2" />
        <image href="/niki-face.png" x="64" y="18" width="43" height="43" />
        <path d="M66 67q10-3 19 0t20-1" strokeWidth="1.6" />
      </g>
      <g stroke="currentColor" strokeWidth="1.9" fill="none" strokeLinecap="round">
        <circle cx="39" cy="52" r="26" />
        <circle cx="39" cy="52" r="21.5" strokeDasharray="5 3" />
        <path d="M3 45q8-4 18 0t20 0 20 0 16 0M3 53q8-4 18 0t20 0 20 0 16 0M3 61q8-4 18 0t20 0 20 0 16 0" />
      </g>
    </svg>
  );
}

/** 届いた AI の手紙。白い封筒を黒のマーカーで描く。 */
export function Envelope() {
  return (
    <svg className="envelope-art" aria-hidden="true" viewBox="0 0 340 210" fill="none">
      <g
        transform="rotate(-6 169 105)"
        strokeLinejoin="round"
        strokeLinecap="round"
        stroke="var(--envelope-line)"
      >
        <rect
          x="49"
          y="33"
          width="243"
          height="149"
          rx="4"
          fill="var(--envelope-side)"
          strokeWidth="3.2"
        />
        <path
          d="m50 179 107-81q13-11 26 0l108 81q0 3-4 3H54q-4 0-4-3Z"
          fill="var(--envelope-bottom)"
          strokeWidth="2.6"
        />
        <path
          d="M50 37q0-4 5-4h231q5 0 5 4l-107 83q-13 9-26 0Z"
          fill="var(--envelope-flap)"
          strokeWidth="3.2"
        />
        <path d="m62 40 100 75q8 7 17 0l100-75" strokeWidth="1.6" strokeDasharray="2 6" />
        <g transform="translate(170 120) rotate(-13)">
          <path
            d="M-22-3c-1-4 3-7 4-9 1-6 5-7 10-7 4-1 5-5 12-3 4 2 7 0 11 4 3 2 3 7 6 10 4 4 1 9 1 13 1 4-2 7-5 10-1 5-7 4-11 6-5 3-7 1-11 1-4 0-6-4-10-5-4-2-3-4-5-8-4-5-1-8-2-12Z"
            fill="var(--wax)"
            stroke="var(--wax-edge)"
            strokeWidth="2"
          />
          <circle r="15" stroke="var(--wax-light)" strokeWidth="1.8" strokeDasharray="4 3" />
          <g stroke="var(--wax-leaf)" strokeWidth="2">
            <path d="M0 9v-18m0 15Q-8 5-9-2q7 0 9 8Zm0-5Q8 0 8-7q-6 1-8 8Z" />
          </g>
        </g>
      </g>
      <g stroke="var(--orbit)" strokeLinecap="round" strokeWidth="3">
        <path d="M299 42l12-8m-8 17 19-1M290 30l4-13M23 145l11-5m-17-5 16-2" />
      </g>
    </svg>
  );
}
