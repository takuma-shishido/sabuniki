const paths = {
  sidebar:
    "M4 4h16a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 20 20H4a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 4 4Zm5 0v16",
  mailOpen:
    "m2.5 9.4 8.3-6.1a2.1 2.1 0 0 1 2.4 0l8.3 6.1v9.1a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2Zm0 .1 8.3 5.3a2.3 2.3 0 0 0 2.4 0l8.3-5.3m-18 10 6.7-4.8m10.3 4.8-6.7-4.8",
  arrowUp: "M12 20V4m-7 7 7-7 7 7",
  arrowDown: "M12 4v16m-7-7 7 7 7-7",
  talk: "M4 4h16c1 0 2 1 2 2v9a2 2 0 0 1-2 2H10l-6 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 5h10m-10 4h6",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  next: "m9 5 7 7-7 7",
  down: "m5 9 7 7 7-7",
  check: "m4 13 5 5L20 6",
  book: "M3 5q5-2 9 1 4-3 9-1v15q-5-2-9 1-4-3-9-1ZM12 6v15",
  pen: "m4 16-1 5 5-1L21 7l-4-4ZM14 6l4 4M4 16l4 4",
  inbox: "M4 5h16q1 0 1 1v12q0 1-1 1H4q-1 0-1-1V6q0-1 1-1ZM3 6l9 7 9-7",
  refresh: "M3 4v6h6m12 10v-6h-6M4 10a8.4 8.4 0 0 1 15-3m1 7a8.4 8.4 0 0 1-15 3",
  info: "M21 12a9 9 0 1 0-18 0 9 9 0 0 0 18 0ZM12 11v5m0-9v.2",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19",
  moon: "M20.7 14a9 9 0 0 1-10.6-11A9.2 9.2 0 1 0 20.7 14Z",
  key: "M20 9a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Zm-7.6 3.2L3 21.6V23h3.2v-2.2h2.2v-2.2h2.2l2.4-2.4M16.5 7.5v.1",
  logout: "M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5m5-12 4 4-4 4m4-4H9",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      className="ico"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
