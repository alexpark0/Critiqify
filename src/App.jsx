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
import PracticeAttemptProvider from "./practice/PracticeAttemptProvider.jsx";

const titles = {
  "/": "Critiqify",
  "/practice": "Practice · Critiqify",
  "/record": "Practice · Critiqify",
  "/logs": "Logs · Critiqify",
  // /privacy redirects home. Keep this so the title doesn't flash as missing.
  "/privacy": "Critiqify",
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
            <Route
              path="/privacy"
              element={
                <Navigate to={{ pathname: "/", hash: "#privacy" }} replace />
              }
            />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
        <footer className="site-footer" aria-hidden="true" />
      </Router>
    </PracticeAttemptProvider>
  );
};

export default App;
