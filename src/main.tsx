import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/design/base.css";
import "./index.css";
import "./styles/design/theme.css";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
