import { Link } from "react-router-dom";
import "./SiteFooter.css";

const SiteFooter = () => (
  <footer className="site-links">
    <div className="site-links-inner">
      <p className="site-links-brand">Critiqify</p>
      <nav className="site-links-nav" aria-label="Footer">
        <Link to="/#overview">Overview</Link>
        <Link to="/#how-to">How to use</Link>
        <Link to="/#feedback">Critique &amp; Coach Chat</Link>
        <Link to="/practice">Start practicing</Link>
        <Link to="/privacy">Privacy</Link>
      </nav>
      <p className="site-links-legal">© 2026 Critiqify</p>
    </div>
  </footer>
);

export default SiteFooter;
