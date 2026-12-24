/**
 * Read the site the way a search engine does.
 *
 *   bun run check:site                         the public site
 *   bun run check:site http://127.0.0.1:3000   a build running here
 *
 * It opens every address in the sitemap as Googlebot and reports what would
 * keep it out of the results. Run it right after a deploy: a page the server
 * draws again behaves differently before the network has a copy of it.
 */
const PUBLIC_SITE = "https://kunai.kitsunekode.in";
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const AT_ONCE = 6;
const TRIES = 5;

type Answer = { readonly status: number; readonly headers: Headers; readonly body: string };

async function open(address: string): Promise<Answer> {
  for (let attempt = 1; ; attempt++) {
    try {
      const answer = await fetch(address, {
        redirect: "manual",
        headers: { "User-Agent": GOOGLEBOT },
        signal: AbortSignal.timeout(15_000),
      });
      return { status: answer.status, headers: answer.headers, body: await answer.text() };
    } catch (error) {
      // A dropped connection here says nothing about the page.
      if (attempt === TRIES) throw new Error(`${address} did not answer`, { cause: error });
      await Bun.sleep(500 * attempt);
    }
  }
}

const first = (text: string, pattern: RegExp) => text.match(pattern)?.[1] ?? "";

/** What a search engine takes from a page. A parser, so text inside a script is never a heading. */
function readPage(html: string) {
  const page = { canonical: "", robots: "", title: "", description: "" };
  const headings: number[] = [];
  new HTMLRewriter()
    .on('link[rel="canonical"]', {
      element: (link) => void (page.canonical = link.getAttribute("href") ?? ""),
    })
    .on('meta[name="robots"]', {
      element: (meta) => void (page.robots = meta.getAttribute("content") ?? ""),
    })
    .on('meta[name="description"]', {
      element: (meta) => void (page.description = meta.getAttribute("content") ?? ""),
    })
    .on("head title", { text: (part) => void (page.title += part.text) })
    .on("h1, h2, h3, h4, h5, h6", {
      element: (heading) => void headings.push(Number(heading.tagName.slice(1))),
    })
    .transform(html);
  return { ...page, headings };
}

/** What is wrong with one page, in words. */
export function pageProblems(address: string, answer: Answer): string[] {
  if (answer.status !== 200) return [`answers ${answer.status}`];
  const problems: string[] = [];
  const { canonical, robots, title, description, headings } = readPage(answer.body);
  if (canonical !== address) problems.push(`canonical is ${canonical || "missing"}`);
  if (`${robots} ${answer.headers.get("x-robots-tag") ?? ""}`.includes("noindex")) {
    problems.push("is listed but says noindex");
  }
  if (!title) problems.push("has no title");
  if (!description) problems.push("has no description");
  if (headings.filter((level) => level === 1).length !== 1) problems.push("needs one h1");
  if (headings.some((level, index) => index > 0 && level > (headings[index - 1] ?? 6) + 1)) {
    problems.push("skips a heading level");
  }
  return problems;
}

async function main(): Promise<void> {
  const site = (process.argv[2] ?? PUBLIC_SITE).replace(/\/$/, "");
  const sitemap = await open(`${site}/sitemap.xml`);
  const entries = [...sitemap.body.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((match) => ({
    address: first(match[1] ?? "", /<loc>([^<]+)<\/loc>/),
    changed: first(match[1] ?? "", /<lastmod>([^<]+)<\/lastmod>/),
  }));
  const problems: string[] = [];
  const titles = new Map<string, string>();
  const linked = new Set<string>();
  const queue = [...entries];
  const listed = new URL(entries[0]?.address ?? site).origin;

  async function readOn(): Promise<void> {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const { pathname } = new URL(entry.address);
      const answer = await open(`${site}${pathname}`);
      const found = pageProblems(entry.address, answer);
      if (!entry.changed) found.push("has no date in the sitemap");
      const title = first(answer.body, /<title>([^<]*)<\/title>/);
      const twin = titles.get(title);
      if (title && twin) found.push(`has the same title as ${twin}`);
      titles.set(title, pathname);
      for (const [, href = ""] of answer.body.matchAll(/<a\b[^>]*href="(\/[^"#?]*)/g)) {
        linked.add(href);
      }
      problems.push(...found.map((problem) => `${pathname} ${problem}`));
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, readOn));

  const pages = new Set(entries.map((entry) => new URL(entry.address).pathname));
  for (const page of pages) {
    if (page !== "/" && !linked.has(page)) problems.push(`${page} is not linked from any page`);
  }
  await Promise.all(
    [...linked]
      .filter((href) => !pages.has(href))
      .map(async (href) => {
        const { status } = await open(`${site}${href}`);
        if (status >= 400) problems.push(`${href} is linked and answers ${status}`);
      }),
  );
  const { status } = await open(`${site}/docs/no-such-page`);
  if (status !== 404) problems.push(`a page that does not exist answers ${status}, not 404`);

  console.log(`${entries.length} addresses listed for ${listed}, read from ${site}`);
  console.log(problems.toSorted().join("\n") || "Nothing wrong.");
  process.exitCode = problems.length > 0 ? 1 : 0;
}

if (import.meta.main) await main();
