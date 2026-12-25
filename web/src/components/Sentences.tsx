// A text made of several standard sentences: each one is its own element, so the
// app can translate them one by one.
export function Sentences({ text }: { text: string }) {
  const parts = text.replace(/([.!?])\s+(?=[A-Z\u00C0-\u00DD0-9])/g, '$1\n').split('\n');
  return <>{parts.map((p, i) => <span key={i}>{i ? ' ' : ''}<span>{p}</span></span>)}</>;
}
