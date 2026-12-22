import { describe, expect, test } from "bun:test";

import {
  parseDashTemplate,
  rewriteDashManifest,
  substituteDashTemplate,
  UnsupportedDashManifestError,
} from "@/infra/player/dash-gateway-manifest";

const DASH_NS = "urn:mpeg:dash:schema:mpd:2011";
const rewrite = (url: string) => `http://127.0.0.1:8080/seg?u=${encodeURIComponent(url)}`;

function mpd(body: string, ns = DASH_NS): string {
  const xmlns = ns ? ` xmlns="${ns}"` : "";
  return `<?xml version="1.0" encoding="UTF-8"?><MPD${xmlns}>${body}</MPD>`;
}

describe("rewriteDashManifest", () => {
  test("rewrites BaseURL, Location, and SegmentTemplate URLs against manifestUrl and xml:base", () => {
    const xml = mpd(
      `<Location>refresh.mpd</Location>
       <Period xml:base="https://cdn.example/video/">
         <BaseURL>sub/</BaseURL>
         <AdaptationSet>
           <SegmentTemplate initialization="init.mp4" media="seg-$Number$.m4s" />
           <Representation id="1" />
         </AdaptationSet>
       </Period>`,
    );

    const out = rewriteDashManifest({
      text: xml,
      manifestUrl: "https://origin.example/live/master.mpd",
      rewriteUrl: rewrite,
    });

    expect(out).toContain(rewrite("https://origin.example/live/refresh.mpd"));
    expect(out).toContain(rewrite("https://cdn.example/video/sub/"));
    expect(out).toContain(`initialization="${rewrite("https://cdn.example/video/sub/init.mp4")}"`);
    expect(out).toContain(`media="${rewrite("https://cdn.example/video/sub/seg-$Number$.m4s")}"`);
    expect(out).not.toContain("xml:base=");
  });

  test("flattens inherited SegmentTemplate onto Representation with overrides replacing children", () => {
    const xml = mpd(
      `<Period>
         <SegmentTemplate timescale="1000" initialization="base-init.mp4" media="base-$Number$.m4s">
           <SegmentTimeline><S d="2000" /></SegmentTimeline>
         </SegmentTemplate>
         <AdaptationSet>
           <SegmentTemplate media="override-$Number$.m4s">
             <SegmentTimeline><S d="4000" /></SegmentTimeline>
           </SegmentTemplate>
           <Representation id="v1" />
         </AdaptationSet>
       </Period>`,
    );

    const out = rewriteDashManifest({
      text: xml,
      manifestUrl: "https://cdn.example/master.mpd",
      rewriteUrl: rewrite,
    });

    expect(out).toContain(rewrite("https://cdn.example/base-init.mp4"));
    expect(out).toContain(rewrite("https://cdn.example/override-$Number$.m4s"));
    expect(out).not.toContain("base-$Number$.m4s");
    expect(out).toContain('d="4000"');
    expect(out).not.toContain('d="2000"');
  });

  test("rewrites SegmentURL and Initialization sourceURL attributes", () => {
    const xml = mpd(
      `<Period>
         <AdaptationSet>
           <Representation id="a1">
             <SegmentList>
               <Initialization sourceURL="init.seg" />
               <SegmentURL media="chunk-1.seg" index="chunk-1.idx" />
             </SegmentList>
           </Representation>
         </AdaptationSet>
       </Period>`,
    );

    const out = rewriteDashManifest({
      text: xml,
      manifestUrl: "https://cdn.example/a/manifest.mpd",
      rewriteUrl: rewrite,
    });

    expect(out).toContain(`sourceURL="${rewrite("https://cdn.example/a/init.seg")}"`);
    expect(out).toContain(`media="${rewrite("https://cdn.example/a/chunk-1.seg")}"`);
    expect(out).toContain(`index="${rewrite("https://cdn.example/a/chunk-1.idx")}"`);
  });

  test("rejects DOCTYPE and ENTITY declarations", () => {
    for (const prefix of [
      "<!DOCTYPE foo [<!ELEMENT foo ANY>]>",
      '<! entity x "y">',
      '<!ENTITY xxe SYSTEM "file:///etc/passwd">',
    ]) {
      expect(() =>
        rewriteDashManifest({
          text: `${prefix}${mpd("<Period />")}`,
          manifestUrl: "https://cdn.example/m.mpd",
          rewriteUrl: rewrite,
        }),
      ).toThrow(UnsupportedDashManifestError);
    }
  });

  test("rejects non-MPD roots, wrong namespaces, and malformed XML", () => {
    const badInputs = [
      "<Playlist />",
      mpd("<Period />", "https://wrong.example/ns"),
      "<MPD><Period></MPD>",
    ];
    for (const text of badInputs) {
      expect(() =>
        rewriteDashManifest({
          text,
          manifestUrl: "https://cdn.example/m.mpd",
          rewriteUrl: rewrite,
        }),
      ).toThrow(UnsupportedDashManifestError);
    }
  });

  test("rejects ContentProtection, UTCTiming, PatchLocation, and xlink href attributes", () => {
    const forbidden = [
      mpd("<ContentProtection schemeIdUri='urn:uuid:1234' />"),
      mpd(
        "<UTCTiming schemeIdUri='urn:mpeg:dash:utc:http-xsdate:2014' value='https://t.example' />",
      ),
      mpd("<PatchLocation>patch.mpp</PatchLocation>"),
      mpd(
        '<Period xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="https://evil.example/p.xml" />',
      ),
      // Inside a Period SegmentTemplate that gets flattened/detached by addressing pass
      mpd("<Period><SegmentTemplate><ContentProtection /></SegmentTemplate></Period>"),
    ];
    for (const text of forbidden) {
      expect(() =>
        rewriteDashManifest({
          text,
          manifestUrl: "https://cdn.example/m.mpd",
          rewriteUrl: rewrite,
        }),
      ).toThrow(UnsupportedDashManifestError);
    }
  });

  test("rejects ambiguous multiple BaseURL or multiple sibling segment elements", () => {
    expect(() =>
      rewriteDashManifest({
        text: mpd("<BaseURL>https://a.example/</BaseURL><BaseURL>https://b.example/</BaseURL>"),
        manifestUrl: "https://cdn.example/m.mpd",
        rewriteUrl: rewrite,
      }),
    ).toThrow(UnsupportedDashManifestError);

    expect(() =>
      rewriteDashManifest({
        text: mpd("<Period><SegmentTemplate media='a-$Number$.m4s' /><SegmentList /></Period>"),
        manifestUrl: "https://cdn.example/m.mpd",
        rewriteUrl: rewrite,
      }),
    ).toThrow(UnsupportedDashManifestError);
  });

  test("rejects unresolvable relative URLs without manifestUrl", () => {
    expect(() =>
      rewriteDashManifest({
        text: mpd("<BaseURL>relative/path/</BaseURL>"),
        rewriteUrl: rewrite,
      }),
    ).toThrow(UnsupportedDashManifestError);
  });
});

describe("parseDashTemplate and substituteDashTemplate", () => {
  test("parses supported variables, deduplicates repeats, and ignores escaped $$", () => {
    const template = parseDashTemplate(
      "https://cdn.example/$$cost/$RepresentationID$/$Number%04d$-$Number%04d$.m4s?bw=$Bandwidth$&t=$Time$",
    );
    expect(template.variables).toEqual([
      { token: "$RepresentationID$", numeric: false },
      { token: "$Number%04d$", numeric: true },
      { token: "$Bandwidth$", numeric: true },
      { token: "$Time$", numeric: true },
    ]);

    expect(substituteDashTemplate(template, ["v1_hd", "0007", "2500000", "9000"])).toBe(
      "https://cdn.example/$cost/v1_hd/0007-0007.m4s?bw=2500000&t=9000",
    );
  });

  test("rejects unknown tokens, invalid format widths, and variables in origin", () => {
    const invalid = [
      "https://cdn.example/$Unknown$.m4s",
      "https://cdn.example/$RepresentationID%04d$.m4s",
      "https://cdn.example/$Number%033d$.m4s",
      "https://$RepresentationID$.example/seg.m4s",
    ];
    for (const url of invalid) {
      expect(() => parseDashTemplate(url)).toThrow(UnsupportedDashManifestError);
    }
  });

  test("returns undefined when substitution values are missing or fail validation", () => {
    const template = parseDashTemplate("https://cdn.example/$RepresentationID$/$Number$.m4s");
    expect(substituteDashTemplate(template, ["v1"])).toBeUndefined();
    expect(substituteDashTemplate(template, ["v1", "12", "extra"])).toBeUndefined();
    expect(substituteDashTemplate(template, ["../escape", "12"])).toBeUndefined();
    expect(substituteDashTemplate(template, ["v1", "not-a-number"])).toBeUndefined();
    expect(substituteDashTemplate(template, ["", "12"])).toBeUndefined();
  });
});
