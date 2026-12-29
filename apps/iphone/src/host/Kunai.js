// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: pink; icon-glyph: play-circle;

// Kunai for iPhone, run by the free app Scriptable.
// The page beside this script is Kunai itself. This script fetches for it, keeps its files,
// and brings a newer page when there is one.

const HOME = "https://raw.githubusercontent.com/KitsuneKode/kunai/iphone-page/";
/** The public half of the key that signs every Kunai release. */
const KEY = "FRQ+w7ZnVG+h5M1CV2pUBn+WokxqtZ8eQZVfMY/7J4I=";
const files = FileManager.local();
const folder = files.joinPath(files.documentsDirectory(), "kunai");
const at = (name) => files.joinPath(folder, name);
const KEPT = new Set([
  "settings.json",
  "saved-filters.json",
  "hidden-titles.json",
  "library.sqlite",
  "cache.sqlite",
  "next.json",
]);

/** The page answers at once. This is for one the phone has already thrown away. */
const CLOSING_MS = 4_000;

if (!files.fileExists(folder)) files.createDirectory(folder, true);

/** Writes the new copy beside the old one first; Scriptable's move refuses to overwrite. */
function replace(manager, path, data) {
  const next = `${path}.new`;
  manager.write(next, data);
  if (manager.fileExists(path)) manager.remove(path);
  manager.move(next, path);
}

function keep(name, data) {
  if (!KEPT.has(name)) return replace(files, at(name), data);
  // A crash can leave .new as the only complete copy. Never write into
  // either recovery path. Verify the staged bytes before rotating files.
  const path = at(name);
  const next = path + ".new";
  const staged = path + ".writing";
  files.write(staged, data);
  if (files.read(staged)?.toBase64String() !== data.toBase64String())
    throw new Error("The phone could not save the whole file.");
  if (files.fileExists(next)) {
    if (!files.fileExists(path)) files.move(next, path);
    else files.remove(next);
  }
  files.move(staged, next);
  if (files.fileExists(path)) files.remove(path);
  files.move(next, path);
}

function kept(name) {
  const place = [at(name), at(`${name}.new`)].find((path) => files.fileExists(path));
  if (!place) return null;
  const data = files.read(place);
  if (!data) throw new Error("The phone could not read a saved file.");
  return data;
}

async function download(name) {
  const request = new Request(HOME + name);
  const data = await request.load();
  if (request.response.statusCode !== 200)
    throw new Error(`${name} answered ${request.response.statusCode}`);
  return data;
}

const bytes = (data) => Uint8Array.from(data.getBytes());

/** Reads the note beside a newer Kunai: which files belong to it. Only Kunai's own key signs one. */
function opened(note, { signedWith }) {
  const end = note.indexOf("\n");
  const says = note.slice(end + 1);
  const [key, signature] = [KEY, note.slice(0, end)].map((part) =>
    bytes(Data.fromBase64String(part)),
  );
  const parts =
    /^kunai-iphone 1\nnumber (\d+)\npage\.html ([0-9a-f]{64})\nKunai\.js ([0-9a-f]{64})\n$/.exec(
      says,
    );
  if (!parts || !signedWith(key, signature, bytes(Data.fromString(says))))
    throw new Error("This copy of Kunai is not signed by Kunai, so it was not used.");
  return { number: Number(parts[1]), pageHash: parts[2], scriptHash: parts[3] };
}

/** Fetches the page, and this script, when there is a newer one. The next start uses them. */
async function update() {
  const check = signatures();
  const { number, pageHash, scriptHash } = opened(
    (await download("kunai.signed")).toRawString(),
    check,
  );
  const savedNumber = kept("number.txt");
  const have =
    (files.fileExists(at("page.html")) || files.fileExists(at("page.html.new"))) && savedNumber
      ? Number(savedNumber.toRawString())
      : 0;
  if (number <= have) return;
  const [page, script] = [await download("page.html"), await download("Kunai.js")];
  if (check.digest(bytes(page)) !== pageHash || check.digest(bytes(script)) !== scriptHash)
    throw new Error("Kunai did not arrive whole. Open it again in a few minutes.");
  keep("page.html", page);
  const own = files.isFileStoredIniCloud(module.filename) ? FileManager.iCloud() : files;
  replace(own, module.filename, script);
  keep("number.txt", Data.fromString(String(number)));
}

/** Text that stays readable on any poster. */
function onPoster(text, strength) {
  text.textColor = new Color("#ffffff", strength);
  text.shadowColor = Color.black();
  text.shadowRadius = 6;
}

/** What to go on with, for the Home Screen and the Lock Screen. A tap opens Kunai. */
async function widget() {
  const last = kept("next.json");
  const next = last
    ? JSON.parse(last.toRawString())
    : { title: "Kunai", detail: "Open it to find something to watch" };
  const card = new ListWidget();
  card.url = URLScheme.forRunningScript();
  const small = (config.widgetFamily ?? "").startsWith("accessory");
  if (!small) {
    card.backgroundColor = new Color("#0b0b0a");
    const poster = next.poster
      ? await new Request(next.poster).loadImage().catch(() => null)
      : null;
    if (poster) card.backgroundImage = poster;
    card.addSpacer();
  }
  const title = card.addText(next.title);
  title.font = Font.semiboldSystemFont(small ? 13 : 16);
  title.lineLimit = 2;
  if (!small) onPoster(title, 1);
  if (next.detail) {
    const detail = card.addText(next.detail);
    detail.font = Font.systemFont(small ? 12 : 13);
    if (!small) onPoster(detail, 0.85);
  }
  Script.setWidget(card);
}

const view = new WebView();
const page = { open: true, done: () => {} };

const say = (code) => view.evaluateJavaScript(`${code}; 0`);
const text = (value) => JSON.stringify(String(value ?? ""));

async function fetchFor(id, { url, method, headers, body, follow }) {
  const request = new Request(url);
  request.method = method;
  request.headers = headers;
  request.timeoutInterval = 30;
  if (body) request.body = Data.fromBase64String(body);
  if (!follow) request.onRedirect = () => null;
  const data = await request.load();
  const { statusCode, headers: said, url: last } = request.response;
  // Cookies are not among the headers Scriptable gives.
  const cookies = (request.response.cookies ?? []).map(({ name, value }) => `${name}=${value}`);
  const all = cookies.length > 0 ? { ...said, "set-cookie": cookies.join(", ") } : said;
  await say(
    `kunai.reply(${id}, ${statusCode}, "${data?.toBase64String() ?? ""}", ${JSON.stringify(all ?? {})}, ${text(last ?? url)})`,
  );
}

async function answer(question) {
  const { id, fetch, read, write, data, open, exportFile, pickFile, closed, here } =
    JSON.parse(question);
  // The page only wanted to know that this script still runs.
  if (here) return;
  if (closed) return page.done();
  try {
    if (fetch) return await fetchFor(id, fetch);
    if (exportFile) {
      const safeName = String(exportFile.filename ?? "kunai-library.json").replace(
        /[^a-zA-Z0-9._-]/g,
        "-",
      );
      const path = files.joinPath(files.temporaryDirectory(), safeName);
      files.writeString(path, String(exportFile.content ?? ""));
      await ShareSheet.present([path]);
      return await say(`kunai.reply(${id}, 200, "", {}, "")`);
    }
    if (pickFile) {
      const picked = await DocumentPicker.open(["public.json", "public.plain-text"]).catch(
        () => null,
      );
      const chosen = Array.isArray(picked) ? picked[0] : picked;
      if (!chosen) return await say(`kunai.reply(${id}, 204, "", {}, "")`);
      const contents = files.readString(chosen);
      return await say(
        `kunai.reply(${id}, 200, "${Data.fromString(contents).toBase64String()}", {}, "")`,
      );
    }
    if (open) {
      // Only trailers. A page must not get to open any other app.
      if (
        !/^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/|youtu\.be\/|(?:www\.)?dailymotion\.com\/|dai\.ly\/|(?:www\.)?vimeo\.com\/)/.test(
          open,
        )
      )
        throw new Error("That trailer link is not from a supported site.");
      Safari.open(open);
      return await say(`kunai.reply(${id}, 200, "", {}, "")`);
    }
    const name = read ?? write;
    if (!KEPT.has(name)) throw new Error("not one of Kunai's files");
    if (read) {
      const found = kept(name);
      return await say(
        `kunai.reply(${id}, ${found ? 200 : 404}, "${found?.toBase64String() ?? ""}", {}, "")`,
      );
    }
    keep(name, Data.fromBase64String(data));
    await say(`kunai.reply(${id}, 200, "", {}, "")`);
  } catch (error) {
    if (page.open) await say(`kunai.fail(${id}, ${text(error)})`).catch(() => {});
  }
}

const pause = (time) => new Promise((done) => Timer.schedule(time, false, done));

async function listen() {
  while (page.open) {
    // A slow phone says the page is loaded before Kunai in it has started.
    const question = await view
      .evaluateJavaScript(
        "window.kunai ? kunai.next(completion) : setTimeout(completion, 100)",
        true,
      )
      .catch(() => pause(200));
    if (question) void answer(question);
  }
}

async function run() {
  if (!files.fileExists(at("page.html")) && !files.fileExists(at("page.html.new"))) await update();
  await view.loadHTML(kept("page.html").toRawString(), "https://kunai.invalid/");
  void listen();
  await view.present(true);
  // What was playing, and the place in it, still have to be written down.
  const closed = new Promise((done) => {
    page.done = done;
    Timer.schedule(CLOSING_MS, false, done);
  });
  await Promise.race([
    closed,
    say("kunai.close()").then(
      () => closed,
      () => {},
    ),
  ]);
  page.open = false;
  // Ready for the next start, without making this one wait.
  await update().catch(() => {});
}

await(config.runsInWidget ? widget() : run());
Script.complete();
