import React from "react";
import ReactDOM from "react-dom/client";
import "./i18n/i18n";
import App from "./App";
import { GlobalTextContextMenu } from "./components/ui/ContextMenu";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
    <GlobalTextContextMenu />
  </React.StrictMode>,
);
