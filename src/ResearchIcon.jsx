const paths = {
  library: "M3 4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v13H5a2 2 0 1 0 0 4h15M3 19V5m14 12v4M9 3v9l2.5-2 2.5 2V3M21 6v12",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5",
  history: "M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2",
  librarian: "M3 13v-2a9 9 0 1 1 18 0v4a5 5 0 0 1-5 5h-4m-9-9h4v6H5a2 2 0 0 1-2-2Zm18 0h-4v6h3",
  check: "m5 12 4 4L19 6",
  review: "M5 3h14v18H5zM9 8h6m-6 6 2 2 4-5",
  copy: "M8 8h12v13H8zM4 16H3V3h12v1",
  download: "M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5",
  print: "M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1",
  link: "M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
  study: "M3 5c3-1 6-.8 9 1.5C15 4.2 18 4 21 5v14c-3-1-6-.8-9 1.5C9 18.2 6 18 3 19zM12 6.5v14M6 9l3 .5m-3 3 3 .5",
  market: "M4 10v11h16V10M2 10l2.5-7h15L22 10a3.4 3.4 0 0 1-6.6 0 3.5 3.5 0 0 1-6.8 0A3.4 3.4 0 0 1 2 10ZM10 21v-5h4v5",
  chart: "M3 3v18h18M8 16v-5m5 5V5m5 11V8",
  globe: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c-5 4-5 16 0 20 5-4 5-16 0-20Z",
  database: "M3 6a9 3.5 0 1 0 18 0 9 3.5 0 1 0-18 0Zm0 0v12a9 3.5 0 0 0 18 0V6M3 12a9 3.5 0 0 0 18 0",
  cards: "M3 4h8v16H3zM15 4h6v16h-6zM3 11h8M15 11h6",
  eye: "M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  image: "M3 4h18v16H3zM3 17l5-5 3 3 5-6 5 6M10 9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0",
  paper: "M5 3h10l4 4v14H5zM14 3v6h5M9 13h6m-6 4h4",
  chat: "M8 18l-5 3 1-6a9 8 0 1 1 4 3ZM8 10h8m-8 4h4",
  external: "M14 4h6v6m0-6L9 15M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  previous: "m15 6-6 6 6 6",
  next: "m9 6 6 6-6 6",
  close: "m6 6 12 12M6 18 18 6",
  settings: "M3 7h10m4 0h4M3 17h4m4 0h10M17 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM11 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
};

export default function ResearchIcon({ name }) {
  return <svg className="research-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
