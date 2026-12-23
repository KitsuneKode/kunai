import { BrowseShell } from "./browse-shell";
import type { BrowseShellProps } from "./browse-shell-props";
import { takePaletteTitleLaunch } from "./palette-title-launch";
import { mountRootContent } from "./root-content-state";
import type { BrowseShellResult } from "./types";

/** Everything Browse takes, except the ways out of it: this resolves with those. */
export function openBrowseShell<T>(
  props: Omit<BrowseShellProps<T>, "onResolve" | "onSubmit" | "onCancel">,
): Promise<BrowseShellResult<T>> {
  const { mode, initialQuery } = props;
  // A title picked from another surface (picker, loading) parks its launch
  // here; the next browse mount resolves it instead of rendering.
  const stagedLaunch = takePaletteTitleLaunch();
  if (stagedLaunch) {
    return Promise.resolve({ type: "launch-playback", launch: stagedLaunch });
  }
  const queryDraft = props.queryDraft ?? { value: initialQuery ?? "", mode };
  if (queryDraft.mode !== mode) {
    queryDraft.value = initialQuery ?? "";
    queryDraft.mode = mode;
  }
  const session = mountRootContent<BrowseShellResult<T>>({
    kind: "browse",
    renderContent: (finish) => (
      <BrowseShell
        {...props}
        queryDraft={queryDraft}
        onResolve={(action, value, carry) =>
          finish({
            type: "action",
            action,
            ...(value !== undefined ? { value } : null),
            ...(carry ? { carry } : null),
          })
        }
        onSubmit={(value, at) => finish({ type: "selected", value, ...(at && { at }) })}
        onCancel={() => finish({ type: "cancelled" })}
      />
    ),
    fallbackValue: { type: "cancelled" },
    // A picker a detached overlay workflow mounts over browse resolves the
    // mount as displaced, so SearchPhase remounts instead of reporting a
    // cancel the user never made.
    displacedValue: { type: "cancelled", displaced: true },
  });

  return session.result;
}
