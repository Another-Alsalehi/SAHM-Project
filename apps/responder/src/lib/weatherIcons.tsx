import type { ReactNode, SVGProps } from "react";

/** Shared props for the outlook weather glyphs we draw ourselves (not third-party artwork). */
export type WeatherIconProps = SVGProps<SVGSVGElement> & { size?: number };

function base(props: WeatherIconProps, paths: ReactNode) {
  const { size = 24, className, ...rest } = props;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
      {...rest}
    >
      {paths}
    </svg>
  );
}

/** Clear sky — simple sun disc with rays. */
export function IconClear(props: WeatherIconProps) {
  return base(
    props,
    <>
      <circle cx="12" cy="12" r="3.5" />
      <path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M5.6 18.4l1.6-1.6M16.8 7.2l1.6-1.6" />
    </>,
  );
}

/** Partly cloudy — small sun peeking behind a cloud. */
export function IconPartly(props: WeatherIconProps) {
  return base(
    props,
    <>
      <circle cx="8" cy="8" r="2.5" />
      <path d="M8 3.5v1.2M3.5 8H4.7M4.8 4.8l.9.9" />
      <path d="M8.5 16.5h8.2a3.3 3.3 0 0 0 .2-6.6 4.4 4.4 0 0 0-8.3 1.4 2.8 2.8 0 0 0-.1 5.2z" />
    </>,
  );
}

/** Overcast — single cloud outline. */
export function IconCloudy(props: WeatherIconProps) {
  return base(props, <path d="M7.5 17.5h9.5a3.5 3.5 0 0 0 .2-7 4.8 4.8 0 0 0-9.1 1.5A3 3 0 0 0 7.5 17.5z" />);
}

/** Fog — cloud with three soft horizontal bands. */
export function IconFog(props: WeatherIconProps) {
  return base(
    props,
    <>
      <path d="M7 12.5h9.5a3.2 3.2 0 0 0 .2-6.4 4.4 4.4 0 0 0-8.4 1.3A2.8 2.8 0 0 0 7 12.5z" />
      <path d="M5 16h14M6.5 19h11" />
    </>,
  );
}

/** Rain — cloud with three falling drops. */
export function IconRain(props: WeatherIconProps) {
  return base(
    props,
    <>
      <path d="M7 12h9.5a3.2 3.2 0 0 0 .2-6.4 4.4 4.4 0 0 0-8.4 1.3A2.8 2.8 0 0 0 7 12z" />
      <path d="M9 15.5v3M12 14.5v4M15 15.5v3" />
    </>,
  );
}

/** Snow — cloud with three soft flakes (dots + short crosses). */
export function IconSnow(props: WeatherIconProps) {
  return base(
    props,
    <>
      <path d="M7 12h9.5a3.2 3.2 0 0 0 .2-6.4 4.4 4.4 0 0 0-8.4 1.3A2.8 2.8 0 0 0 7 12z" />
      <path d="M9 15.2v2.6M7.7 16.5h2.6M12 14.5v3.2M10.6 16.1h2.8M15 15.2v2.6M13.7 16.5h2.6" />
    </>,
  );
}

/** Storm — cloud with a lightning bolt. */
export function IconStorm(props: WeatherIconProps) {
  return base(
    props,
    <>
      <path d="M7 11.5h9.5a3.2 3.2 0 0 0 .2-6.4 4.4 4.4 0 0 0-8.4 1.3A2.8 2.8 0 0 0 7 11.5z" />
      <path d="M13 12.5 10.5 17h2.2L11 21.5" />
    </>,
  );
}

/** Unknown / missing code — plain cloud. */
export function IconUnknown(props: WeatherIconProps) {
  return IconCloudy(props);
}
