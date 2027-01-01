export type SearchStartupRoute =
  | "trending"
  | "recommendation"
  | "calendar"
  // The calendar opened on its Anime or Series tab, as the browse commands do.
  | "anime-calendar"
  | "series-calendar"
  | "random"
  | "surprise"
  | "history";

/** Startup routes that open the calendar, on the tab the name says. */
export type CalendarStartupRoute = Extract<
  SearchStartupRoute,
  "calendar" | "anime-calendar" | "series-calendar"
>;

export function isCalendarStartupRoute(
  route: SearchStartupRoute | undefined,
): route is CalendarStartupRoute {
  return route === "calendar" || route === "anime-calendar" || route === "series-calendar";
}

export function shouldDeferBrowseIdleContext({
  query,
  resultCount,
  initialRoute,
}: {
  readonly query: string;
  readonly resultCount: number;
  readonly initialRoute?: SearchStartupRoute;
}): boolean {
  return query.trim().length === 0 && resultCount === 0 && initialRoute === undefined;
}
