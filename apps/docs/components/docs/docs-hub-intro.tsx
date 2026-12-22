import { stagePicture } from "@/components/stage/art";

type DocsHubIntroProps = {
  readonly lead: string;
  readonly art?: "snow" | "cedar" | "orbit" | "lantern";
};

/** The picture at the top of a docs section, with one line on it. */
export function DocsHubIntro({ lead, art = "lantern" }: DocsHubIntroProps) {
  return (
    <div className="kunai-docs-hub-intro not-prose">
      <img src={stagePicture(art, "wide")} alt="" fetchPriority="high" />
      <p>{lead}</p>
    </div>
  );
}
