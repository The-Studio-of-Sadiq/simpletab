import * as React from "@theia/core/shared/react";

/** The SimpleTab mark (docs/brand/logo-mark.svg) as an inline, decorative SVG. */
export const BrandMark: React.FC<{ className?: string }> = ({ className }) => {
  const id = React.useId().replace(/:/g, "");
  return (
    <svg className={className} viewBox="-8 -8 176 192" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${id}-b`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2F8CFB" />
          <stop offset="1" stopColor="#2580F8" />
        </linearGradient>
        <linearGradient id={`${id}-v`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4C44C4" />
          <stop offset="1" stopColor="#7155E3" />
        </linearGradient>
        <linearGradient id={`${id}-w`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5548CD" />
          <stop offset="1" stopColor="#684DDC" />
        </linearGradient>
      </defs>
      <g>
        <path d="M1.5 61 Q1.5 54 7.6 50.7 L86.4 7.8 Q92.5 4.5 98.8 7.6 L153 34.8 Q157.5 37 153.2 39.5 L133.9 51 Q130.5 53 126.5 53 L112.5 53 Q106.5 53 101.2 55.8 L5.9 106.6 Q1.5 109 1.5 104 Z" fill={`url(#${id}-b)`} />
        <path d="M55.2 99.3 Q52.5 98 55.1 96.6 L107 68.3 Q114 64.5 121.2 68 L151.2 82.5 Q157.5 85.5 157.5 92.5 L157.5 116 Q157.5 123 151.5 126.6 L137.6 134.9 Q132.5 138 127.1 135.3 Z" fill={`url(#${id}-v)`} />
        <path d="M4.9 139.3 Q0.5 137 5.1 135 L43.2 118.7 Q50.5 115.5 57.7 119 L108.5 143.8 Q113 146 108.7 148.5 L73.5 169 Q67.5 172.5 61.3 169.2 Z" fill={`url(#${id}-w)`} />
      </g>
    </svg>
  );
};
