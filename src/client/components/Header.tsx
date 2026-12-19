export function Header({ onHome }: { onHome?: () => void }) {
  return <header className="topbar">
    <span className="menu-mark" aria-hidden="true"><i /><i /><i /></span>
    <button className="brand brand-centered" onClick={onHome}>解忧小屋<span>先说说心事</span></button>
    <span className="mini-program-mark" aria-hidden="true"><b>•••</b><i /></span>
  </header>;
}
