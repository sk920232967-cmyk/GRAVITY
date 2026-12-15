import React from "react";
import { Download, Menu, MessageSquarePlus, Moon, PanelLeft, Sun } from "lucide-react";
import type { HealthInfo, ThemeMode } from "../types";
import { GravityLogo } from "./GravityLogo";

interface NavbarProps {
  sidebarOpen: boolean;
  theme: ThemeMode;
  health: HealthInfo | null;
  onToggleSidebar: () => void;
  onToggleTheme: () => void;
  onNewChat: () => void;
  showInstall?: boolean;
  onInstallApp?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  sidebarOpen,
  theme,
  health: _health,
  onToggleSidebar,
  onToggleTheme,
  onNewChat,
  showInstall = false,
  onInstallApp,
}) => {
  return (
    <header className="navbar">
      <div className="navbar-left">
        <button
          type="button"
          className="neu-btn neu-icon-btn"
          onClick={onToggleSidebar}
          aria-label={sidebarOpen ? "Collapse sidebar" : "Open sidebar"}
          title={sidebarOpen ? "Collapse sidebar" : "Open sidebar"}
        >
          {sidebarOpen ? <PanelLeft size={18} /> : <Menu size={18} />}
        </button>

        <div className="brand-lockup">
          <div
            className="brand-icon-box neu-raised-sm"
            style={{ width: 34, height: 34, borderRadius: 11 }}
          >
            <GravityLogo size={18} />
          </div>
          <span className="brand-name">GRAVITY</span>
        </div>
      </div>

      <div className="navbar-right">
        {showInstall && onInstallApp && (
          <button
            type="button"
            className="neu-btn neu-icon-btn"
            onClick={onInstallApp}
            aria-label="Install GRAVITY App"
            title="Install GRAVITY App"
            data-testid="navbar-install-btn"
          >
            <Download size={18} />
          </button>
        )}

        <button
          type="button"
          className="neu-btn neu-icon-btn"
          onClick={onNewChat}
          aria-label="Start New Chat"
          title="New Chat"
        >
          <MessageSquarePlus size={18} />
        </button>

        <button
          type="button"
          className="neu-btn theme-toggle-btn"
          onClick={onToggleTheme}
          aria-label={
            theme === "dark" ? "Switch to White Theme" : "Switch to Black Theme"
          }
          data-testid="theme-toggle"
        >
          {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          <span>{theme === "dark" ? "White" : "Black"}</span>
        </button>
      </div>
    </header>
  );
};
