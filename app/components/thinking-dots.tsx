const DOT_DELAYS_MS = [0, 150, 300];

/** Three dots that bob in a wave while a reply is on its way. Screen readers hear "thinking". */
export default function ThinkingDots() {
  return (
    <span>
      <span className="sr-only">thinking</span>
      <span aria-hidden="true">
        {DOT_DELAYS_MS.map((delay) => (
          <span key={delay} className="inline-block animate-wave" style={{ animationDelay: `${delay}ms` }}>
            .
          </span>
        ))}
      </span>
    </span>
  );
}
