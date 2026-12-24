"use client";

import { useState, type PointerEvent } from "react";

export type ChartDay = {
  readonly day: string;
  readonly value: number;
  /** Said after the value when this day is the one being read. */
  readonly detail?: string;
  /** The version that came out on this day. */
  readonly release?: string;
};

const RANGES = [30, 90] as const;

const dayName = (day: string, month: "short" | "long") =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month,
    day: "numeric",
    timeZone: "UTC",
  });

/**
 * One bar for each day, and one line above them that says the day you point at.
 *
 * A see-through range input lies over the bars, so a finger and the arrow keys
 * work the way they do on any slider, and a mouse only has to point. The bars are
 * plain elements: no chart library, and they are there before any script has run.
 */
export function DayChart({
  days,
  top,
  unit,
  label,
}: {
  readonly days: readonly ChartDay[];
  /** The top of the scale. A day above it is cut off, and says its number. */
  readonly top: number;
  readonly unit: { readonly one: string; readonly many: string };
  readonly label: string;
}) {
  const [range, setRange] = useState<number>(90);
  const shown = days.slice(-range);
  const last = shown.length - 1;
  const [picked, setPicked] = useState<number | null>(null);
  const at = Math.min(picked ?? last, last);
  const day = shown[at];
  if (!day) return null;

  const point = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse") return;
    const box = event.currentTarget.getBoundingClientRect();
    const place = Math.floor(((event.clientX - box.left) / box.width) * shown.length);
    setPicked(Math.max(0, Math.min(last, place)));
  };
  const count = `${day.value.toLocaleString("en-US")} ${day.value === 1 ? unit.one : unit.many}`;
  const more = [day.detail, day.release ? `${day.release} came out` : null].filter(Boolean);

  return (
    <div className="days">
      <div className="days__top">
        <p className="days__read">
          <strong>{count}</strong>
          <span>
            {dayName(day.day, "long")}
            {more.length > 0 ? `. ${more.join(". ")}` : ""}
          </span>
        </p>
        {days.length > RANGES[0] ? (
          <fieldset className="days__range" aria-label="How many days to show">
            {RANGES.map((size) => (
              <button
                key={size}
                type="button"
                aria-pressed={range === size}
                onClick={() => {
                  setRange(size);
                  setPicked(null);
                }}
              >
                {Math.min(size, days.length)} days
              </button>
            ))}
          </fieldset>
        ) : null}
      </div>
      <div
        className="days__bars"
        onPointerMove={point}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setPicked(null);
        }}
      >
        <span className="days__scale" aria-hidden="true">
          {top}
        </span>
        {shown.map((entry, index) => (
          <span
            key={entry.day}
            className="days__day"
            data-on={index === at ? "" : undefined}
            data-release={entry.release}
          >
            <span
              className="days__bar"
              data-cut={entry.value > top ? entry.value : undefined}
              style={{ height: `${(Math.min(entry.value, top) / top) * 100}%` }}
            />
          </span>
        ))}
        <input
          type="range"
          min={0}
          max={last}
          value={at}
          aria-label={label}
          aria-valuetext={`${dayName(day.day, "long")}, ${count}`}
          onChange={(event) => setPicked(event.currentTarget.valueAsNumber)}
        />
      </div>
      <div className="days__ends" aria-hidden="true">
        <span>{dayName(shown[0]?.day ?? day.day, "short")}</span>
        <span>{dayName(shown[last]?.day ?? day.day, "short")}</span>
      </div>
    </div>
  );
}
