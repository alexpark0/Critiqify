import "./Navbar.css";
import { NavLink } from "react-router-dom";

const linkClass = ({ isActive }) =>
  isActive ? "nav-link is-active" : "nav-link";

const Navbar = () => {
  return (
    <nav className="navbar" aria-label="Primary">
      <div className="navbar-left">
        <NavLink to="/" end className="navbar-brand">
          <img className="navbar-mark" src="/logo.svg" alt="" />
          <span className="navbar-word">Critiqify</span>
        </NavLink>
      </div>
      <div className="navbar-right">
        <NavLink to="/practice" className={linkClass}>
          Practice
        </NavLink>
        <NavLink to="/logs" className={linkClass}>
          Logs
        </NavLink>
      </div>
    </nav>
  );
};

export default Navbar;
