import "./App.css";
import { useEffect } from "react";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  useLocation,
  Link,
  Navigate,
} from "react-router-dom";
import LandingPage from "./pages/LandingPage";
import RecordPage from "./pages/RecordPage";
import Navbar from "./Navbar";
import Logs from "./pages/Videos";
import PrivacyPage from "./pages/PrivacyPage";
import SiteFooter from "./pages/SiteFooter";
import PracticeAttemptProvider from "./practice/PracticeAttemptProvider.jsx";

const titles = {
  "/": "Critiqify",
  "/practice": "Practice · Critiqify",
  "/record": "Practice · Critiqify",
  "/logs": "Logs · Critiqify",
  "/privacy": "Privacy · Critiqify",
};

const LegacyRecordRedirect = () => {
  const { search } = useLocation();
  return <Navigate to={{ pathname: "/practice", search }} replace />;
};

const DocumentTitle = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    document.title = titles[pathname] ?? "Page not found · Critiqify";
  }, [pathname]);

  return null;
};

const ScrollManager = () => {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    if (hash) return;
    window.scrollTo(0, 0);
  }, [pathname, hash]);

  return null;
};

const PageFooter = () => {
  const { pathname } = useLocation();
  if (pathname === "/" || pathname === "/privacy") return <SiteFooter />;
  return <footer className="site-footer" aria-hidden="true" />;
};

const NotFound = () => {
  return (
    <div className="page-message">
      <h1>Page not found</h1>
      <p>That link does not match a page in Critiqify.</p>
      <Link to="/" className="button">
        Back home
      </Link>
    </div>
  );
};

const App = () => {
  return (
    <PracticeAttemptProvider>
      <Router>
        <DocumentTitle />
        <ScrollManager />
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <Navbar />
        <main id="main">
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/practice" element={<RecordPage />} />
            <Route path="/record" element={<LegacyRecordRedirect />} />
            <Route path="/logs" element={<Logs />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
        <PageFooter />
      </Router>
    </PracticeAttemptProvider>
  );
};

export default App;
