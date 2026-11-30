import type { ReactNode } from 'react';

const shapes:Record<string,ReactNode>={
  lasso:<><path d="M9 17c-4-1-7-5-5-9s9-6 14-3 5 8 1 10-8 3-11 1c-3-2-1-5 1-4 3 1 1 7 5 8l3-1"/></>,
  spray:<>{[[6,14],[10,7],[12,12],[15,16],[17,6],[20,11],[7,20],[3,9]].map(([x,y],i)=><circle key={i} cx={x} cy={y} r={i%3===0?1.75:1.1} fill="currentColor" stroke="none"/>)}</>,
  connect:<><path d="m5 17 6-11 8 9"/><circle cx="5" cy="17" r="2"/><circle cx="11" cy="6" r="2"/><circle cx="19" cy="15" r="2"/></>,
  smooth:<><path d="M2 9c5-8 8 8 13 0 2-3 4-3 7-2M2 16c5-8 8 8 13 0 2-3 4-3 7-2"/></>,
  erase:<><path d="m3 14 10-10a2 2 0 0 1 3 0l4 4a2 2 0 0 1 0 3l-9 9H8zM7 10l8 7M11 20h10"/></>,
  pan:<path d="M7 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7c0 4-2 7-6 7h-1c-2 0-4-1-5-3l-4-6c-1-2 1-3 3-1l2 2"/>,
  undo:<path d="M8 5 3 10l5 5M4 10h10a6 6 0 0 1 0 12" transform="translate(0 -2)"/>,
  redo:<path d="m16 5 5 5-5 5m4-5H10a6 6 0 0 0 0 12" transform="translate(0 -2)"/>,
  cube:<><path d="m3 7 9-5 9 5v10l-9 5-9-5z"/><path d="m3 7 9 5 9-5m-9 5v10"/></>,
  paper:<><rect x="4" y="4" width="16" height="16" rx="1"/><path d="m4 15 5-5 4 3 4-5 3 3"/></>,
  printer:<><path d="M6 8V3h12v5M6 16H3V9h18v7h-3"/><path d="M6 13h12v8H6zM17 10h1"/></>,
  chevron:<path d="m7 10 5 5 5-5"/>,
  fit:<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>,
  reset:<><path d="M4 11a8 8 0 1 1 2 7M4 5v6h6"/></>,
  settings:<><path d="M3 7h6m5 0h7M3 17h11m5 0h2"/><circle cx="11.5" cy="7" r="2.5"/><circle cx="16.5" cy="17" r="2.5"/></>,
  save:<><path d="M4 3h13l3 3v15H4z"/><path d="M7 3v6h9V3M8 21v-8h9v8"/></>,
  file:<><path d="M5 2h9l5 5v15H5zM14 2v6h5"/></>,
  open:<><path d="M3 17V5h7l2 3h8v3M3 20l3-9h16l-3 9z"/></>,
  check:<path d="m4 12 5 5L20 6"/>,
  info:<><circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-11v1"/></>,
  close:<path d="m5 5 14 14M19 5 5 19"/>,
  depth:<><path d="m3 8 9-5 9 5-9 5zM3 13l9 5 9-5M3 17l9 5 9-5"/></>,
  axis:<><path d="M5 18 18 5M5 18V7m0 11h12"/></>,
};
export function Icon({name,size=17}:{name:string;size?:number}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shapes[name]}</svg>;
}
