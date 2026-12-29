# Kunai on a phone

Get back to a film in one tap. Follow [Apple’s tab](https://developer.apple.com/design/human-interface-guidelines/tab-bars) and [sheet](https://developer.apple.com/design/human-interface-guidelines/sheets) guidance, [Fluent spacing](https://fluent2.microsoft.design/layout) and Kunai’s Sumi Sakura palette. Kanna identifies Home and pairing. Artwork always belongs to the title.

- **Space** uses 4, 8, 12, 16, 20, 24 and 32 points, usually 8. Gutters start at 16 and clear both cutouts. Safe insets, proportions, glyph geometry, hairlines and focus rings are independent of spacing.
- **Type** uses the system face at 12 for tab labels, 14 for facts and cards, 16 for body and fields, 20 for rows, 24 for brand, 28 for pages and 32–48 for the lead. All scale with text size. Wrap controls and allow zoom.
- **Color** comes from the shared palette. Measured WCAG ratios on surfaceActive are 13.86 for text, 7.67 for muted facts, 7.18 for accent focus and actions, 8.42 for ok checks and 7.38 for dangerText errors. Type words and their progress use orchid for anime, teal for series and gold for films, at least 6.25. Text on rose is background ink at 9.20. Always pair hue with words or an icon.
- **Targets** start at 44 square, actions and fields at 48 high, settings rows at 56, tab bar at 60 plus safe area. Corners are 8 for art, 12 for controls, 16 for the feature, 24 for sheets and round for icon buttons.
- **Layers** run from page to sticky search to tabs to a modal stack. A title opens above its row, episodes above a title, player above its origin, options above playback. Only the top receives focus. Close, Escape, Back, leading-edge swipe and pulling the handle dismiss one level and return focus. Revisit a tab to resume, reselect to return to its start. Center sheets on wide screens. Keep video and controls inside landscape insets.
- **Motion** gives immediate press feedback, 160 ms control transitions, 240 ms entrances. Loading pulses last 1.4 s. Reduced motion removes animation. Screen readers get labeled tabs, dialogs, switches and time values.

| Screen              | Loading                                           | Empty                                    | Failure and offline recovery                                                            |
| ------------------- | ------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------- |
| Pair and Home       | Connect state, reserved poster slots or last Home | Find a title or open personal media      | Correct the code or retry, keep cached rows                                             |
| Search              | Keep the keyboard and prior results               | Categories, saved filters or edit query  | Retry the catalog after reconnecting                                                    |
| Title and episodes  | Keep title and image slots                        | Hide absent facts, explain empty seasons | Retry the failed part or close                                                          |
| My list and history | Grid placeholders                                 | Find something                           | Retry the library, keep failed removals                                                 |
| Settings            | Announce load                                     | Show current defaults                    | Roll back a failed change and explain                                                   |
| Sources and player  | Show the current step and Cancel                  | Only offer available tracks and actions  | Retry playback, correct a link or choose another local file. Keep diagnostics secondary |
