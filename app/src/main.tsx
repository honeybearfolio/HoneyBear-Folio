import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/fonts.css";
import "./i18n/i18n";
import App from "./App";
import { GlobalTextContextMenu } from "./components/ui/ContextMenu";
import { GlobalTooltips } from "./components/ui/GlobalTooltips";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
    <GlobalTooltips />
    <GlobalTextContextMenu />
  </React.StrictMode>,
);
