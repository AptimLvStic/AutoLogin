import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./App.css";

// 安装器是原生风格的窗口：不要网页右键菜单，也不要拖选文字。
document.addEventListener("contextmenu", (event) => event.preventDefault());


ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
