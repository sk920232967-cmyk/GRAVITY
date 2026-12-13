import React from "react";
import { GravityLogo } from "./GravityLogo";

interface LoadingScreenProps {
  visible: boolean;
}

export const LoadingScreen: React.FC<LoadingScreenProps> = ({ visible }) => {
  return (
    <div
      className={`loading-screen ${visible ? "" : "fade-out"}`}
      role="status"
      aria-label="Loading GRAVITY"
    >
      <div className="loading-orb neu-raised">
        <GravityLogo size={40} />
      </div>
      <div className="loading-wordmark">GRAVITY</div>
      <div className="loading-bar neu-inset">
        <div className="loading-bar-fill" />
      </div>
    </div>
  );
};
