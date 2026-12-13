import React from "react";

interface GravityLogoProps {
  size?: number;
}

export const GravityLogo: React.FC<GravityLogoProps> = ({ size = 22 }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <circle
        cx="32"
        cy="32"
        r="22"
        stroke="currentColor"
        strokeWidth="4.2"
        strokeDasharray="96 34"
        strokeLinecap="round"
      />
      <circle
        cx="32"
        cy="32"
        r="12.5"
        stroke="currentColor"
        strokeWidth="3"
        strokeOpacity="0.55"
        strokeDasharray="48 22"
        strokeLinecap="round"
      />
      <circle cx="32" cy="32" r="5" fill="currentColor" />
    </svg>
  );
};
