import { Link } from "react-router-dom";
import "./SiteFooter.css";

const SiteFooter = () => (
  <footer className="site-links">
    <div className="site-links-inner">
      <div className="site-links-brand-block">
        <p className="site-links-brand">Critiqify</p>
        <p className="site-links-legal">© 2026 Critiqify</p>
      </div>
      <div className="site-links-columns">
        <nav className="site-links-nav" aria-label="Footer navigation">
          <p className="site-links-heading">Navigation</p>
          <Link to="/#overview">Overview</Link>
          <Link to="/#how-to">How to use</Link>
          <Link to="/#feedback">Critique &amp; Coach Chat</Link>
          <Link to="/practice">Start practicing</Link>
        </nav>
        <nav className="site-links-nav" aria-label="Legal">
          <p className="site-links-heading">Legal</p>
          <Link to="/privacy">Privacy</Link>
        </nav>
      </div>
    </div>
  </footer>
);

export default SiteFooter;
