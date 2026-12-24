/** A paper lantern on a cord. The stylesheet lights it from `data-light` on its parent. */
export function Lantern({ children }: { readonly children?: React.ReactNode }) {
  return (
    <span className="lantern">
      <svg viewBox="0 0 100 128" aria-hidden="true">
        <path className="cord" d="M50 0v14M44 112v13M50 112v16M56 112v13" />
        <ellipse className="paper" cx="50" cy="61" rx="46" ry="43" />
        <path
          className="ribs"
          d="M14 34q36 11 72 0M5 52q45 13 90 0M5 70q45 13 90 0M14 88q36 11 72 0"
        />
        <path className="wood" d="M34 13h32v8H34zM34 101h32v8H34z" />
      </svg>
      {children}
    </span>
  );
}
