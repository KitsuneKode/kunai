import { listThemes } from "@kunai/design";

/** The five colours that tell one theme from another at a glance. */
export function themeChips(name: string): readonly string[] | undefined {
  const theme = listThemes().find((candidate) => candidate.name === name);
  if (!theme) return undefined;
  const { accent, typeAnime, typeSeries, typeMovie, ok, text } = theme.palette;
  // Where two of them are the same colour, green makes up the fifth.
  const colours = new Set([accent, typeAnime, typeSeries, typeMovie]);
  if (colours.size < 4) colours.add(ok);
  return [...colours, text];
}
