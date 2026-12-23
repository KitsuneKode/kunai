import { describe, expect, test } from "bun:test";

import { GET as fullText } from "../app/llms-full.txt/route";
import { guideText } from "../lib/guide-text";
import { releaseFeed } from "../lib/release-feed";
import { releaseNotesArtifacts } from "../lib/release-notes";
import { source } from "../lib/source";

describe("the release feed", () => {
  const [published] = releaseNotesArtifacts.filter(({ status }) => status === "published");
  if (!published) throw new Error("the site has no published release");

  test("lists released versions only", () => {
    const feed = releaseFeed([
      { ...published, tag: "v9.9.9", title: "Not out", status: "staged" },
      { ...published, tag: "v8.8.8", title: "Pulled back", status: "withdrawn" },
      published,
    ]);
    expect(feed.match(/<item>/g)).toHaveLength(1);
    expect(feed).toContain(`/releases/${published.tag}</link>`);
    expect(feed).not.toContain("Not out");
    expect(feed).not.toContain("Pulled back");
  });

  test("a title with markup cannot break the file", () => {
    const feed = releaseFeed([{ ...published, title: `Films & <anime> "now"` }]);
    expect(feed).toContain("<title>Films &amp; &lt;anime&gt; &quot;now&quot;</title>");
  });
});

describe("the guides as one file", () => {
  test("holds every guide, with no page tags left in the prose", async () => {
    const text = await (await fullText()).text();
    for (const page of source.getPages()) expect(text).toContain(`# ${page.data.title}\n`);
    const prose = text.replace(/^```[\s\S]*?^```$/gm, "");
    expect(prose.match(/<\/?[A-Z]\w*[ >/]/g) ?? []).toEqual([]);
    expect(text).toContain("--anime");
  });

  test("leaves code blocks alone and keeps a callout's title", () => {
    const text = guideText(
      '---\ntitle: One\n---\n\n<Callout title="Mind this">\n  Words\n</Callout>\n\n```tsx\n<Box />\n```\n',
    );
    expect(text).toBe("**Mind this**\n  Words\n\n```tsx\n<Box />\n```");
  });
});
