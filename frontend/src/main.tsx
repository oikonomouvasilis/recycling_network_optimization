// Entry point: the Mantine theme and the case state around the application.
import { MantineProvider } from "@mantine/core";
import "@mantine/core/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./app.css";
import { CaseProvider } from "./state";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MantineProvider defaultColorScheme="light">
      <CaseProvider>
        <App />
      </CaseProvider>
    </MantineProvider>
  </StrictMode>,
);
